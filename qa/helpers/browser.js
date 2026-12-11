'use strict';

/**
 * @file A simulated browser for the loader of encrypted pages. The window has a
 * location, a history, a localStorage, a clock, timers, a document with its
 * style sheet links, fetch and URL, all of
 * them spies that record what the loader does, and Node's Web Crypto API, atob,
 * btoa, Blob and TextDecoder, which are the same as the browser's. A small web
 * server answers fetch from a folder (a built site) or from a list of answers.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/**
 * The moment of the simulated clock when a test gives none: 6 December 2026, 12:57 UTC, in milliseconds.
 * @type {number}
 */
const NOW = Date.UTC(2026, 11, 6, 12, 57);

/**
 * Content types the simulated server sends, by file extension.
 * @type {Object<string, string>}
 */
const CONTENT_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/**
 * @typedef {Object} Answer
 * @property {(Buffer|string)} body - The body of the response.
 * @property {(string|null)} type - The Content-Type header, or null for none.
 * @property {number} status - The HTTP status.
 */

/**
 * @typedef {Object} BrowserOptions
 * @property {string} url - The address of the page, with its fragment.
 * @property {(Map<string, string>|null)} storage - The localStorage of the browser, shared by every page and tab of the site; null when storage is switched off.
 * @property {(url: string) => (Answer|null)} server - Answers a request for an address; null fails the request like a network error.
 * @property {number} [now] - The moment of the clock, in milliseconds since 1970; NOW when not given.
 * @property {Array<StyleSheetLink>} [styleSheets] - The style sheet links of the document after document.close; none when not given.
 */

/**
 * @typedef {Object} StyleSheetLink
 * @property {(Object|null)} sheet - The style sheet once loaded, null before.
 * @property {(type: string, listener: () => void) => void} addEventListener - Records a listener.
 * @property {Array<string>} listened - The types of the events listened to, in order.
 * @property {(type: string) => void} fire - Fire an event: call the listeners of that type.
 */

/**
 * @typedef {Object} Timer
 * @property {() => void} callback - The function to call when the timer runs out.
 * @property {number} delay - The delay, in milliseconds.
 */

/**
 * @typedef {Object} SimulatedBrowser
 * @property {Object} window - The window, as the loader receives it.
 * @property {Array<string>} documentCalls - `open`, `write` and `close`, in the order of the calls.
 * @property {Array<string>} written - The strings passed to document.write.
 * @property {Array<boolean>} hiddenChanges - The values given to document.documentElement.hidden, in order.
 * @property {Array<string>} timeline - `open`, `write`, `close`, `hidden true`, `hidden false` and `query <selector>`, in order.
 * @property {Array<Timer>} timers - The timers set with setTimeout, in order; the test runs them.
 * @property {Array<Array<*>>} replacedStates - The arguments of every call of history.replaceState.
 * @property {Array<string>} fetched - The addresses passed to fetch, in order.
 * @property {Array<{method: string, args: Array<*>}>} cryptoCalls - The calls of crypto.subtle, in order.
 * @property {Map<string, Blob>} blobs - The blobs given an address by URL.createObjectURL, by address.
 * @property {Map<string, string>} sessionStorage - The sessionStorage of this tab, which the loader must leave empty.
 * @property {Array<{type: string, listener: () => void}>} listeners - The event listeners of the window; document.open
 *   erases them, as the HTML standard says.
 * @property {number} reloads - How often location.reload was called.
 * @property {(hash: string) => void} changeFragment - Change the fragment of the address without loading the page, as
 *   a link to the same address with another fragment does, and fire `hashchange`.
 */

/**
 * A response as fetch resolves it.
 *
 * @param {Answer} answer - What the server answers.
 * @returns {Object} The response: `ok`, `status`, `headers.get()` and `arrayBuffer()`.
 */
function response(answer) {
  const body = Buffer.from(answer.body);

  /**
   * A header of the response; only Content-Type is set.
   *
   * @param {string} name - Header name, in any case.
   * @returns {(string|null)} The value, or null.
   */
  function get(name) {
    if (name.toLowerCase() === 'content-type') {
      return answer.type;
    }
    return null;
  }

  /**
   * The body as an ArrayBuffer.
   *
   * @returns {Promise<ArrayBuffer>} A copy of the body.
   */
  function arrayBuffer() {
    return Promise.resolve(body.buffer.slice(body.byteOffset, body.byteOffset + body.length));
  }

  return { ok: answer.status === 200, status: answer.status, headers: { get: get }, arrayBuffer: arrayBuffer };
}

/**
 * A simulated `<link rel="stylesheet">` element.
 *
 * @param {boolean} loaded - Whether its style sheet has loaded already.
 * @returns {StyleSheetLink} The link.
 */
function styleSheetLink(loaded) {
  /** @type {Array<{type: string, listener: () => void}>} */
  const listeners = [];
  const link = { sheet: null, addEventListener: addEventListener, listened: [], fire: fire };
  if (loaded) {
    link.sheet = {};
  }

  /**
   * Record a listener of an event.
   *
   * @param {string} type - `load` or `error`.
   * @param {() => void} listener - The listener.
   * @returns {void}
   */
  function addEventListener(type, listener) {
    link.listened.push(type);
    listeners.push({ type: type, listener: listener });
  }

  /**
   * Fire an event: call every listener of its type.
   *
   * @param {string} type - `load` or `error`.
   * @returns {void}
   */
  function fire(type) {
    for (const entry of listeners) {
      if (entry.type === type) {
        entry.listener();
      }
    }
  }

  return link;
}

/**
 * A server for the files of a folder, as a host serves a built site: the
 * content type follows the extension, a folder serves its index.html, and a
 * missing file is a 404 page. A request to another site fails.
 *
 * @param {string} root - The folder, for example the build directory.
 * @param {string} origin - The origin of the site, for example `https://example.com`.
 * @returns {(url: string) => (Answer|null)} The server.
 */
function serveDirectory(root, origin) {
  /**
   * Answer one request.
   *
   * @param {string} address - The requested address.
   * @returns {(Answer|null)} The answer, or null for another site.
   */
  function serve(address) {
    const url = new URL(address);
    if (url.origin !== origin) {
      return null;
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (url.pathname.endsWith('/')) {
      file = path.join(file, 'index.html');
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return { body: '<!DOCTYPE html><title>404</title>', type: 'text/html', status: 404 };
    }
    let type = null;
    if (path.extname(file) in CONTENT_TYPES) {
      type = CONTENT_TYPES[path.extname(file)];
    }
    return { body: fs.readFileSync(file), type: type, status: 200 };
  }

  return serve;
}

/**
 * A server with fixed answers; an address without an answer fails like a network error.
 *
 * @param {Object<string, Answer>} answers - Answer per address.
 * @returns {(url: string) => (Answer|null)} The server.
 */
function serveAnswers(answers) {
  /**
   * Answer one request.
   *
   * @param {string} address - The requested address.
   * @returns {(Answer|null)} The answer, or null.
   */
  function serve(address) {
    if (Object.prototype.hasOwnProperty.call(answers, address)) {
      return answers[address];
    }
    return null;
  }

  return serve;
}

/**
 * Create a simulated browser with one page open.
 *
 * @param {BrowserOptions} options - Address, storage and server.
 * @returns {SimulatedBrowser} The browser and its records.
 */
function createBrowser(options) {
  const address = new URL(options.url);
  const records = {
    window: null,
    documentCalls: [],
    written: [],
    hiddenChanges: [],
    timeline: [],
    timers: [],
    replacedStates: [],
    fetched: [],
    cryptoCalls: [],
    blobs: new Map(),
    sessionStorage: new Map(),
    listeners: [],
    reloads: 0,
    changeFragment: changeFragment,
  };

  /**
   * Record a call of crypto.subtle and pass it on to Node's Web Crypto API.
   *
   * @param {string} method - `digest`, `importKey` or `decrypt`.
   * @returns {(...parameters: Array<any>) => Promise<any>} The recording method.
   */
  function recordedCrypto(method) {
    /**
     * Call the method of Node's Web Crypto API with the same arguments.
     *
     * @returns {Promise<*>} What Node's Web Crypto API returns.
     */
    function call() {
      const args = Array.from(arguments);
      records.cryptoCalls.push({ method: method, args: args });
      // The Web Crypto API of Node from its crypto module, which Node 18 has too; globalThis.crypto came with Node 19.
      return crypto.webcrypto.subtle[method].apply(crypto.webcrypto.subtle, args);
    }
    return call;
  }

  /**
   * document.open: start a new document.
   *
   * @returns {void}
   */
  function open() {
    records.documentCalls.push('open');
    records.timeline.push('open');
    records.listeners = [];
  }

  /**
   * document.write: add HTML to the new document.
   *
   * @param {string} html - The HTML.
   * @returns {void}
   */
  function write(html) {
    records.documentCalls.push('write');
    records.timeline.push('write');
    records.written.push(html);
  }

  /**
   * document.close: finish the new document.
   *
   * @returns {void}
   */
  function close() {
    records.documentCalls.push('close');
    records.timeline.push('close');
  }

  /**
   * document.querySelectorAll: the style sheet links of the document, whatever the selector.
   *
   * @param {string} selector - The selector, recorded in the timeline.
   * @returns {Array<StyleSheetLink>} The links.
   */
  function querySelectorAll(selector) {
    records.timeline.push('query ' + selector);
    if (options.styleSheets === undefined) {
      return [];
    }
    return options.styleSheets;
  }

  /**
   * setTimeout: record the timer; the test runs it.
   *
   * @param {() => void} callback - The function to call.
   * @param {number} delay - The delay, in milliseconds.
   * @returns {number} The number of the timer.
   */
  function setTimeout(callback, delay) {
    records.timers.push({ callback: callback, delay: delay });
    return records.timers.length;
  }

  /**
   * Whether the root element of the document is hidden.
   *
   * @returns {boolean} The last value given, false at first.
   */
  function getHidden() {
    const changes = records.hiddenChanges;
    if (changes.length === 0) {
      return false;
    }
    return changes[changes.length - 1];
  }

  /**
   * Hide or show the root element of the document.
   *
   * @param {boolean} value - True to hide it.
   * @returns {void}
   */
  function setHidden(value) {
    records.hiddenChanges.push(value);
    records.timeline.push('hidden ' + String(value));
  }

  /**
   * history.replaceState: change the address in the address bar.
   *
   * @returns {void}
   */
  function replaceState() {
    records.replacedStates.push(Array.from(arguments));
  }

  /**
   * localStorage.getItem.
   *
   * @param {string} name - Name of the item.
   * @returns {(string|null)} The value, or null.
   */
  function getItem(name) {
    if (options.storage.has(name)) {
      return options.storage.get(name);
    }
    return null;
  }

  /**
   * localStorage.removeItem.
   *
   * @param {string} name - Name of the item.
   * @returns {void}
   */
  function removeItem(name) {
    options.storage.delete(name);
  }

  /**
   * Date.now: the moment of the simulated clock.
   *
   * @returns {number} Milliseconds since 1970.
   */
  function now() {
    if (options.now === undefined) {
      return NOW;
    }
    return options.now;
  }

  /**
   * localStorage.setItem.
   *
   * @param {string} name - Name of the item.
   * @param {string} value - The value.
   * @returns {void}
   */
  function setItem(name, value) {
    options.storage.set(name, String(value));
  }

  /**
   * sessionStorage.setItem of this tab, which the loader must not use.
   *
   * @param {string} name - Name of the item.
   * @param {string} value - The value.
   * @returns {void}
   */
  function setSessionItem(name, value) {
    records.sessionStorage.set(name, String(value));
  }

  /**
   * sessionStorage.getItem of this tab, which the loader must not use.
   *
   * @param {string} name - Name of the item.
   * @returns {(string|null)} The value, or null.
   */
  function getSessionItem(name) {
    if (records.sessionStorage.has(name)) {
      return records.sessionStorage.get(name);
    }
    return null;
  }

  /**
   * The localStorage of a browser in which storage is switched off: reading it throws.
   *
   * @returns {void}
   * @throws {Error} Always, as browsers throw a SecurityError.
   */
  function storageSwitchedOff() {
    throw new Error('SecurityError: storage is switched off');
  }

  /**
   * fetch: ask the server; a request without an answer fails.
   *
   * @param {string} url - The address.
   * @returns {Promise<Object>} The response.
   */
  function fetch(url) {
    records.fetched.push(url);
    const answer = options.server(url);
    if (answer === null) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    return Promise.resolve(response(answer));
  }

  /**
   * The URL constructor of the window.
   *
   * @param {string} url - An address, maybe relative.
   * @param {string} base - The address it is relative to.
   * @returns {URL} The parsed address.
   */
  function BrowserUrl(url, base) {
    return new URL(url, base);
  }

  /**
   * URL.createObjectURL: an address for a blob.
   *
   * @param {Blob} blob - The blob.
   * @returns {string} The address, `blob:<origin>/<number>`.
   */
  function createObjectURL(blob) {
    const blobAddress = 'blob:' + address.origin + '/' + String(records.blobs.size + 1);
    records.blobs.set(blobAddress, blob);
    return blobAddress;
  }

  /**
   * window.addEventListener: record a listener; the same listener of the same type is added once, as in a browser.
   *
   * @param {string} type - The type of the event.
   * @param {() => void} listener - The listener.
   * @returns {void}
   */
  function addEventListener(type, listener) {
    for (const entry of records.listeners) {
      if (entry.type === type && entry.listener === listener) {
        return;
      }
    }
    records.listeners.push({ type: type, listener: listener });
  }

  /**
   * location.reload: record the call; the test loads the page again when it needs to.
   *
   * @returns {void}
   */
  function reload() {
    records.reloads += 1;
  }

  /**
   * Change the fragment of the address without loading the page, and fire `hashchange` at the listeners of the window.
   *
   * @param {string} hash - The new fragment, with `#`, or an empty string.
   * @returns {void}
   */
  function changeFragment(hash) {
    const changed = new URL(browserWindow.location.href);
    changed.hash = hash;
    browserWindow.location.href = changed.href;
    browserWindow.location.hash = changed.hash;
    for (const entry of records.listeners.slice()) {
      if (entry.type === 'hashchange') {
        entry.listener();
      }
    }
  }

  BrowserUrl.createObjectURL = createObjectURL;
  const browserWindow = {
    location: {
      href: address.href,
      origin: address.origin,
      pathname: address.pathname,
      search: address.search,
      hash: address.hash,
      reload: reload,
    },
    addEventListener: addEventListener,
    history: { replaceState: replaceState },
    document: { open: open, write: write, close: close, querySelectorAll: querySelectorAll, documentElement: {} },
    setTimeout: setTimeout,
    fetch: fetch,
    crypto: {
      subtle: { digest: recordedCrypto('digest'), importKey: recordedCrypto('importKey'), decrypt: recordedCrypto('decrypt') },
    },
    atob: atob,
    btoa: btoa,
    Blob: Blob,
    TextDecoder: TextDecoder,
    URL: BrowserUrl,
    Date: { now: now },
    sessionStorage: { getItem: getSessionItem, setItem: setSessionItem },
  };
  Object.defineProperty(browserWindow.document.documentElement, 'hidden', { get: getHidden, set: setHidden });
  if (options.storage === null) {
    Object.defineProperty(browserWindow, 'localStorage', { get: storageSwitchedOff });
  } else {
    browserWindow.localStorage = { getItem: getItem, setItem: setItem, removeItem: removeItem };
  }
  records.window = browserWindow;
  return records;
}

/**
 * The script of an encrypted page, without the `<script>` tags.
 *
 * @param {string} page - The encrypted page.
 * @returns {string} The script.
 */
function scriptOf(page) {
  const start = page.indexOf('<script>\n') + '<script>\n'.length;
  return page.slice(start, page.indexOf('\n</script>', start));
}

/**
 * Run the script of an encrypted page in a context of its own, where only the
 * window exists: the loader must not use anything else.
 *
 * @param {string} page - The encrypted page.
 * @param {SimulatedBrowser} browser - The simulated browser.
 * @returns {Promise<void>} Resolves when the loader is done.
 */
function runPage(page, browser) {
  return vm.runInNewContext(scriptOf(page), { window: browser.window });
}

module.exports = {
  NOW: NOW,
  createBrowser: createBrowser,
  runPage: runPage,
  scriptOf: scriptOf,
  serveAnswers: serveAnswers,
  serveDirectory: serveDirectory,
  styleSheetLink: styleSheetLink,
};
