'use strict';

/**
 * @file The encrypted example site in the real browsers of the Mac, for
 * `node qa/qa.js --all`, without a package: Safari is driven by safaridriver,
 * which comes with macOS, over WebDriver (HTTP and JSON, spoken with the fetch
 * of Node); Google Chrome is driven over the DevTools protocol (spoken with the
 * WebSocket of Node 22).
 *
 * The site is the example site of the tests (qa/helpers/fixtures.js): the
 * structure of olivaenergy/technology, encrypted for Ivor Jüchtern and a
 * second recipient, served on 127.0.0.1. In each browser, in this order:
 *
 * 1. the invitation of Ivor Jüchtern shows the welcome page, "Ivor Jüchtern"
 *    intact; the key leaves the address bar and is kept with the moment;
 * 2. the button of the welcome page leads to home.html, whose image (a PNG)
 *    and logo (an SVG) are decrypted and shown;
 * 3. an article opens in a new tab, with the key kept by the first tab;
 * 4. a key kept 31 days ago is forgotten, and home.html shows the public page;
 *    a key kept 29 days ago still opens home.html, and the 29 days stay;
 * 5. a visitor without a key sees the public page, at the address of the
 *    site and at the address of an encrypted page;
 * 6. a link of the form before 1.12.0, `#key=`, still opens a page;
 * 7. the invitation opened in the tab that shows the public page already,
 *    which only changes the fragment, shows the welcome page at once; a link of
 *    the second recipient opened in the tab of the decrypted home.html loads it
 *    again with the new key; an anchor loads nothing.
 */

const assert = require('node:assert');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const generator = require('../../generator.js');
const fixtures = require('../helpers/fixtures.js');

/**
 * Google Chrome on the Mac.
 * @type {string}
 */
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/**
 * The content types of the files of the example site, by extension, as a static host sends them.
 * @type {Object<string, string>}
 */
const CONTENT_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/**
 * The name under which the loader keeps the key in the browser.
 * @type {string}
 */
const STORAGE_KEY = 'generator.js key';

/**
 * How long a page may take to show what is expected.
 * @type {number}
 */
const WAIT_MILLISECONDS = 15000;

/**
 * How long one command of a browser may take.
 * @type {number}
 */
const COMMAND_MILLISECONDS = 15000;

/**
 * @typedef {Object} Driver
 * @property {(url: string) => Promise<void>} open - Open an address in the current tab.
 * @property {(script: string) => Promise<any>} run - Run a script (one expression) in the page of the current tab, and
 *   give its value.
 * @property {(url: string) => Promise<void>} newTab - Open an address in a new tab, which becomes the current tab.
 * @property {() => Promise<void>} quit - Close the browser.
 */

/**
 * @typedef {Object} RealBrowser
 * @property {string} name - The name of the browser, for the report.
 * @property {() => Promise<Driver>} start - Starts the browser.
 */

/**
 * @typedef {Object} ImageState
 * @property {boolean} blob - Whether the image is shown from a blob URL: decrypted by the loader.
 * @property {boolean} complete - Whether the browser is done with the image.
 * @property {number} width - The width of the decoded image; 0 when the image cannot be decoded.
 */

/**
 * @typedef {Object} PageState
 * @property {boolean} secure - Whether the page is a secure context, which Web Crypto needs.
 * @property {boolean} ready - Whether the page is loaded.
 * @property {boolean} hidden - Whether the page is hidden (`hidden` is `true`), as while the loader decrypts it.
 * @property {string} path - The path of the address.
 * @property {string} hash - The fragment of the address.
 * @property {string} heading - The text of the first `h1`, or an empty string.
 * @property {string} text - The text of the body.
 * @property {boolean} publicPage - Whether the page is the public page.
 * @property {(string|null)} stored - The key kept by the loader, with its moment, or null.
 * @property {number} now - The moment of the clock of the browser.
 * @property {Array<ImageState>} images - The images of the page.
 */

/**
 * @typedef {Object} ExampleSite
 * @property {string} origin - The address of the site, such as `http://127.0.0.1:50123`.
 * @property {string} key - The key of Ivor Jüchtern in base64url.
 * @property {string} secondKey - The key of the second recipient in base64url.
 */

/**
 * Wait some milliseconds.
 *
 * @param {number} milliseconds - How long.
 * @returns {Promise<void>} Resolves after the wait.
 */
function pause(milliseconds) {
  return new Promise(
    /**
     * Resolve after the wait.
     *
     * @param {(value: void) => void} resolve - Called after the wait.
     * @returns {void}
     */
    function wait(resolve) {
      setTimeout(resolve, milliseconds);
    }
  );
}

/**
 * A static web server for a build directory on 127.0.0.1, with the content
 * types of a static host, and without caching, so that every visit reads the
 * page again.
 *
 * @param {string} directory - The build directory.
 * @returns {Promise<{server: http.Server, origin: string}>} The server, listening, and its address.
 */
function serveDirectory(directory) {
  /**
   * Answer a request with the file of the build directory, or 404.
   *
   * @param {http.IncomingMessage} request - The request.
   * @param {http.ServerResponse} response - The response.
   * @returns {void}
   */
  function answer(request, response) {
    let relative = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    if (relative.endsWith('/')) {
      relative += 'index.html';
    }
    const file = path.join(directory, relative);
    let type = 'application/octet-stream';
    if (Object.prototype.hasOwnProperty.call(CONTENT_TYPES, path.extname(file))) {
      type = CONTENT_TYPES[path.extname(file)];
    }
    fs.readFile(
      file,
      /**
       * Send the file, or 404 when there is none.
       *
       * @param {(Error|null)} error - Why the file cannot be read, or null.
       * @param {Buffer} data - The file.
       * @returns {void}
       */
      function send(error, data) {
        if (error !== null || !file.startsWith(directory + path.sep)) {
          response.writeHead(404, { 'Content-Type': 'text/plain' });
          response.end('Not found');
          return;
        }
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        response.end(data);
      }
    );
  }
  const server = http.createServer(answer);
  return new Promise(
    /**
     * Listen on a free port of 127.0.0.1.
     *
     * @param {(served: {server: http.Server, origin: string}) => void} resolve - Receives the server and its address.
     * @param {(error: Error) => void} reject - Receives the error when the server cannot listen.
     * @returns {void}
     */
    function listen(resolve, reject) {
      server.once('error', reject);
      server.listen(
        0,
        '127.0.0.1',
        /**
         * Give the server and its address.
         *
         * @returns {void}
         */
        function listening() {
          const address = /** @type {net.AddressInfo} */ (server.address());
          resolve({ server: server, origin: 'http://127.0.0.1:' + address.port });
        }
      );
    }
  );
}

/**
 * A free port of 127.0.0.1, for a WebDriver service.
 *
 * @returns {Promise<number>} The port.
 */
function freePort() {
  return new Promise(
    /**
     * Listen on port 0, read the port the system gave, and close again.
     *
     * @param {(port: number) => void} resolve - Receives the port.
     * @param {(error: Error) => void} reject - Receives the error when no port is free.
     * @returns {void}
     */
    function find(resolve, reject) {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(
        0,
        '127.0.0.1',
        /**
         * Close the probe and give its port.
         *
         * @returns {void}
         */
        function listening() {
          const port = /** @type {net.AddressInfo} */ (probe.address()).port;
          probe.close(
            /**
             * Give the port.
             *
             * @returns {void}
             */
            function closed() {
              resolve(port);
            }
          );
        }
      );
    }
  );
}

/**
 * Wait until a process has ended; after some milliseconds, end it.
 *
 * @param {childProcess.ChildProcess} child - The process.
 * @param {number} milliseconds - How long it may take to end by itself.
 * @returns {Promise<void>} Resolves when the process has ended.
 */
function ended(child, milliseconds) {
  return new Promise(
    /**
     * Resolve at the end of the process.
     *
     * @param {(value: void) => void} resolve - Called when the process has ended.
     * @returns {void}
     */
    function wait(resolve) {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(
        /**
         * End the process.
         *
         * @returns {void}
         */
        function stop() {
          child.kill('SIGKILL');
        },
        milliseconds
      );
      child.once(
        'exit',
        /**
         * Resolve.
         *
         * @returns {void}
         */
        function exited() {
          clearTimeout(timer);
          resolve();
        }
      );
    }
  );
}

// ---------------------------------------------------------------------------
// In the page
// ---------------------------------------------------------------------------

/**
 * What the page shows. Runs in the browser.
 *
 * @param {string} storageKey - The name under which the loader keeps the key.
 * @returns {PageState} The state of the page.
 */
function pageState(storageKey) {
  const images = [];
  for (const image of Array.from(document.images)) {
    images.push({ blob: image.src.indexOf('blob:') === 0, complete: image.complete, width: image.naturalWidth });
  }
  let heading = '';
  if (document.querySelector('h1') !== null) {
    heading = document.querySelector('h1').textContent;
  }
  let text = '';
  if (document.body !== null) {
    text = document.body.textContent;
  }
  return {
    secure: window.isSecureContext,
    ready: document.readyState === 'complete',
    hidden: document.documentElement.hidden === true,
    path: location.pathname,
    hash: location.hash,
    heading: heading,
    text: text,
    publicPage: document.querySelector('.welcome-notice-alone') !== null,
    stored: localStorage.getItem(storageKey),
    now: Date.now(),
    images: images,
  };
}

/**
 * Keep a key in the browser as the loader keeps it, with a moment some days
 * ago. Runs in the browser.
 *
 * @param {{storageKey: string, key: string, daysAgo: number}} kept - The name, the key and its age in days.
 * @returns {string} The value kept.
 */
function keepKey(kept) {
  const value = String(Date.now() - kept.daysAgo * 24 * 60 * 60 * 1000) + ' ' + kept.key;
  localStorage.setItem(kept.storageKey, value);
  return value;
}

/**
 * Forget everything the site kept in the browser, as for a new visitor. Runs
 * in the browser.
 *
 * @returns {number} The number of values kept: 0.
 */
function forgetEverything() {
  localStorage.clear();
  return localStorage.length;
}

/**
 * Press the button of the welcome page, once the script that presses it has
 * answered. Runs in the browser.
 *
 * @returns {string} Where the button leads.
 */
function pressContinue() {
  const button = /** @type {HTMLAnchorElement} */ (document.querySelector('a.article-back'));
  setTimeout(
    /**
     * Press the button.
     *
     * @returns {void}
     */
    function press() {
      button.click();
    },
    50
  );
  return button.getAttribute('href');
}

/**
 * Open the address of the page with another fragment in the same tab, as a
 * link from a mail app does when the tab shows that address already: the
 * browser only changes the fragment. Runs in the browser.
 *
 * @param {string} fragment - The new fragment, without `#`.
 * @returns {string} The path of the address.
 */
function openFragment(fragment) {
  location.href = location.origin + location.pathname + '#' + fragment;
  return location.pathname;
}

/**
 * Mark the window of the page, so that a later look tells whether the page
 * was loaded again: loading a page gives it a new window. Runs in the browser.
 *
 * @returns {boolean} True.
 */
function markWindow() {
  /** @type {any} */ (window).generatorCheck = true;
  return true;
}

/**
 * Whether the window still carries the mark of markWindow. Runs in the browser.
 *
 * @returns {boolean} True when the page was not loaded again.
 */
function windowMarked() {
  return /** @type {any} */ (window).generatorCheck === true;
}

/**
 * The script that runs a function of this file in the page.
 *
 * @param {Function} pageFunction - A function that runs in the browser.
 * @param {*} argument - Its argument, as JSON.
 * @returns {string} One expression.
 */
function pageScript(pageFunction, argument) {
  return '(' + pageFunction.toString() + ')(' + JSON.stringify(argument) + ')';
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

/**
 * A short description of what a page shows, for a message; without its text
 * and its key.
 *
 * @param {(PageState|null)} state - The state, or null when it could not be read.
 * @param {string} failure - Why the state could not be read the last time, or an empty string.
 * @returns {string} The description.
 */
function describeState(state, failure) {
  if (state === null) {
    return 'could not be read: ' + failure;
  }
  let description =
    'shows ' + state.path + state.hash + ', heading "' + state.heading + '", ready ' + state.ready + ', hidden ' +
    state.hidden + ', public page ' + state.publicPage + ', key kept ' + (state.stored !== null) + ', images ' +
    JSON.stringify(state.images);
  if (!state.secure) {
    description += '; the browser does not treat the address as a secure context, so Web Crypto is missing';
  }
  return description;
}

/**
 * Read the page again and again until it shows what is expected.
 *
 * @param {Driver} driver - The browser.
 * @param {(state: PageState) => boolean} shows - Whether the page shows what is expected.
 * @param {string} expected - What is expected, for the message when it does not come.
 * @returns {Promise<PageState>} The state that shows it.
 * @throws {Error} When the page does not show it in time.
 */
async function waitFor(driver, shows, expected) {
  const deadline = Date.now() + WAIT_MILLISECONDS;
  let state = null;
  let failure = '';
  while (Date.now() < deadline) {
    try {
      state = await driver.run(pageScript(pageState, STORAGE_KEY));
      if (shows(state)) {
        return state;
      }
    } catch (error) {
      // The page is between two documents: read it again.
      failure = error.message;
    }
    await pause(100);
  }
  throw new Error('expected ' + expected + ', but the page ' + describeState(state, failure));
}

/**
 * The widths of the images that the loader decrypted and the browser decoded.
 *
 * @param {PageState} state - The state of the page.
 * @returns {Array<number>} The widths, in the order of the images.
 */
function decryptedWidths(state) {
  const widths = [];
  for (const image of state.images) {
    if (image.blob && image.complete && image.width > 0) {
      widths.push(image.width);
    }
  }
  return widths;
}

/**
 * Whether the page is home.html, decrypted, with its image (the PNG, 8 pixels
 * wide) and its logo (the SVG, 40 pixels wide) shown.
 *
 * @param {PageState} state - The state of the page.
 * @returns {boolean} True when it is.
 */
function homeShown(state) {
  const widths = decryptedWidths(state);
  return state.path === '/home.html' && state.ready && !state.hidden && !state.publicPage && widths.includes(8) && widths.includes(40);
}

/**
 * Open an address in the current tab, from an empty page, so that the page
 * loads anew, also at the same address or at another fragment.
 *
 * @param {Driver} driver - The browser.
 * @param {string} url - The address.
 * @returns {Promise<void>} Resolves when the browser goes there.
 */
async function visit(driver, url) {
  await driver.open('about:blank');
  await driver.open(url);
}

/**
 * Wait for the public page at an address, and check a second later that it
 * stays: no key opens the page.
 *
 * @param {Driver} driver - The browser.
 * @param {string} pathname - The path of the address.
 * @returns {Promise<PageState>} The state of the page, a second later.
 */
async function publicPageStays(driver, pathname) {
  /**
   * Whether the page is the public page at the address.
   *
   * @param {PageState} state - The state of the page.
   * @returns {boolean} True when it is.
   */
  function publicShown(state) {
    return state.path === pathname && state.ready && !state.hidden && state.publicPage;
  }
  await waitFor(driver, publicShown, 'the public page at ' + pathname);
  await pause(1000);
  return waitFor(driver, publicShown, 'the public page at ' + pathname + ', a second later');
}

/**
 * The checks of the encrypted example site in one browser.
 *
 * @param {Driver} driver - The browser, started.
 * @param {ExampleSite} site - The site.
 * @returns {Promise<void>} Resolves when every check passes.
 * @throws {Error} At the first check that fails, with what the page showed.
 */
async function checkSite(driver, site) {
  /**
   * Whether the page is the welcome page of Ivor Jüchtern.
   *
   * @param {PageState} state - The state of the page.
   * @returns {boolean} True when it is.
   */
  function welcomeShown(state) {
    return state.heading === 'Welcome, Ivor!' && state.ready && !state.hidden;
  }

  // 1. The invitation of Ivor Jüchtern: the welcome page; the key leaves the address bar and is kept with the moment.
  await visit(driver, site.origin + '/#' + site.key);
  const welcome = await waitFor(driver, welcomeShown, 'the welcome page of Ivor Jüchtern');
  assert.ok(welcome.text.includes('If you are not Ivor Jüchtern w/ mail ij@ivorjuechtern.de'), 'the welcome page names Ivor Jüchtern, ü included');
  assert.strictEqual(welcome.hash, '', 'the key leaves the address bar');
  const kept = /^(\d+) ([\w-]+)$/.exec(welcome.stored);
  assert.notStrictEqual(kept, null, 'the key is kept with the moment the link was opened');
  assert.strictEqual(kept[2], site.key, 'the key kept is the key of the link');
  assert.ok(Math.abs(welcome.now - Number(kept[1])) < 60000, 'the moment kept is the moment the link was opened');

  // 2. The button of the welcome page leads to home.html, with its image and its logo.
  assert.strictEqual(await driver.run(pageScript(pressContinue, null)), 'home.html');
  await waitFor(driver, homeShown, 'home.html after the button of the welcome page, with its image and its logo');

  // 3. An article in a new tab, which finds the key kept by the first tab.
  await driver.newTab(site.origin + '/cat/a-first.html');
  await waitFor(
    driver,
    /**
     * Whether the page is the article First.
     *
     * @param {PageState} state - The state of the page.
     * @returns {boolean} True when it is.
     */
    function articleShown(state) {
      return state.path === '/cat/a-first.html' && state.heading === 'First "quoted"' && state.ready && !state.hidden;
    },
    'the article First in a new tab'
  );

  // 4. The 30 days: a key kept 31 days ago is forgotten; a key kept 29 days ago opens home.html, and its moment stays.
  await driver.run(pageScript(keepKey, { storageKey: STORAGE_KEY, key: site.key, daysAgo: 31 }));
  await visit(driver, site.origin + '/home.html');
  const forgotten = await publicPageStays(driver, '/home.html');
  assert.strictEqual(forgotten.stored, null, 'a key kept 31 days ago is removed');
  const value = await driver.run(pageScript(keepKey, { storageKey: STORAGE_KEY, key: site.key, daysAgo: 29 }));
  await visit(driver, site.origin + '/home.html');
  const still = await waitFor(driver, homeShown, 'home.html with a key kept 29 days ago');
  assert.strictEqual(still.stored, value, 'reading a page does not extend the 30 days');

  // 5. A visitor without a key: the public page, at the address of the site and at the address of an encrypted page.
  assert.strictEqual(await driver.run(pageScript(forgetEverything, null)), 0);
  await visit(driver, site.origin + '/');
  assert.strictEqual((await publicPageStays(driver, '/')).stored, null, 'nothing is kept for a visitor without a key');
  await visit(driver, site.origin + '/cat/a-first.html');
  await publicPageStays(driver, '/cat/a-first.html');

  // 6. A link sent before 1.12.0, with `#key=`, still opens the page, and the key leaves the address bar.
  await visit(driver, site.origin + '/home.html#key=' + site.key);
  const old = await waitFor(driver, homeShown, 'home.html with a link of the old form #key=');
  assert.strictEqual(old.hash, '', 'the key of the old form leaves the address bar');

  // 7. A link opened in the tab that shows its address already: only the fragment changes, and the page loads again.
  assert.strictEqual(await driver.run(pageScript(forgetEverything, null)), 0);
  await visit(driver, site.origin + '/');
  await publicPageStays(driver, '/');
  assert.strictEqual(await driver.run(pageScript(openFragment, site.key)), '/');
  const invited = await waitFor(driver, welcomeShown, 'the welcome page at once, after the invitation in the tab of the public page');
  assert.strictEqual(invited.hash, '', 'the key of the invitation in an open tab leaves the address bar');
  assert.strictEqual(/^\d+ ([\w-]+)$/.exec(invited.stored)[1], site.key, 'the key of the invitation in an open tab is kept');
  await visit(driver, site.origin + '/home.html');
  await waitFor(driver, homeShown, 'home.html with the key of Ivor Jüchtern');
  assert.strictEqual(await driver.run(pageScript(markWindow, null)), true);
  await driver.run(pageScript(openFragment, 'portal'));
  await pause(1000);
  assert.strictEqual(await driver.run(pageScript(windowMarked, null)), true, 'an anchor does not load the page again');
  await driver.run(pageScript(openFragment, site.secondKey));
  const second = await waitFor(
    driver,
    /**
     * Whether home.html shows again, with the key of the second recipient kept.
     *
     * @param {PageState} state - The state of the page.
     * @returns {boolean} True when it does.
     */
    function secondKeyShown(state) {
      return homeShown(state) && state.stored !== null && state.stored.endsWith(' ' + site.secondKey);
    },
    'home.html loaded again with the key of the second recipient'
  );
  assert.strictEqual(second.hash, '', 'the second key leaves the address bar');
}

// ---------------------------------------------------------------------------
// Safari, over WebDriver
// ---------------------------------------------------------------------------

/**
 * Send one command to a WebDriver service.
 *
 * @param {string} service - The address of the service, such as `http://localhost:4444`.
 * @param {string} method - `GET`, `POST` or `DELETE`.
 * @param {string} route - The route, such as `/session`.
 * @param {(Object|null)} body - The parameters, or null for none.
 * @returns {Promise<any>} The value of the answer.
 * @throws {Error} When the service answers with an error.
 */
async function webDriver(service, method, route, body) {
  /** @type {RequestInit} */
  const request = { method: method, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(COMMAND_MILLISECONDS) };
  if (body !== null) {
    request.body = JSON.stringify(body);
  }
  const response = await fetch(service + route, request);
  const answer = await response.json();
  if (!response.ok) {
    throw new Error('WebDriver ' + method + ' ' + route + ': ' + answer.value.error + ': ' + answer.value.message);
  }
  return answer.value;
}

/**
 * Start Safari through safaridriver, which comes with macOS; `safaridriver
 * --enable` allows it once. Every session starts without kept data.
 *
 * @returns {Promise<Driver>} Safari, in a window of its own.
 * @throws {Error} When safaridriver or Safari cannot be started.
 */
async function startSafari() {
  const port = await freePort();
  const service = 'http://localhost:' + port;
  const safaridriver = childProcess.spawn('safaridriver', ['--port', String(port)], { stdio: 'ignore' });
  let failure = '';
  safaridriver.on(
    'error',
    /**
     * Keep why safaridriver cannot be started, such as when it is missing.
     *
     * @param {Error} error - The error.
     * @returns {void}
     */
    function failed(error) {
      failure = error.message;
    }
  );
  let ready = false;
  for (let attempt = 0; attempt < 100 && !ready && failure === ''; attempt += 1) {
    try {
      ready = (await webDriver(service, 'GET', '/status', null)).ready === true;
    } catch (error) {
      await pause(100);
    }
  }
  let session = null;
  try {
    session = await webDriver(service, 'POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
  } catch (error) {
    safaridriver.kill();
    throw new Error('safaridriver cannot start Safari (' + failure + error.message + '). Once on the Mac: safaridriver --enable');
  }
  const route = '/session/' + session.sessionId;

  /**
   * Open an address in the current tab.
   *
   * @param {string} url - The address.
   * @returns {Promise<void>} Resolves when the page is loaded.
   */
  async function open(url) {
    await webDriver(service, 'POST', route + '/url', { url: url });
  }

  /**
   * Run a script in the page of the current tab.
   *
   * @param {string} script - One expression.
   * @returns {Promise<any>} Its value.
   */
  function run(script) {
    return webDriver(service, 'POST', route + '/execute/sync', { script: 'return ' + script + ';', args: [] });
  }

  /**
   * Open an address in a new tab, which becomes the current tab.
   *
   * @param {string} url - The address.
   * @returns {Promise<void>} Resolves when the page is loaded.
   */
  async function newTab(url) {
    const tab = await webDriver(service, 'POST', route + '/window/new', { type: 'tab' });
    await webDriver(service, 'POST', route + '/window', { handle: tab.handle });
    await open(url);
  }

  /**
   * Close Safari and safaridriver.
   *
   * @returns {Promise<void>} Resolves when both are closed.
   */
  async function quit() {
    try {
      await webDriver(service, 'DELETE', route, null);
    } finally {
      safaridriver.kill();
      await ended(safaridriver, 5000);
    }
  }

  return { open: open, run: run, newTab: newTab, quit: quit };
}

// ---------------------------------------------------------------------------
// Google Chrome, over the DevTools protocol
// ---------------------------------------------------------------------------

/**
 * Speak the DevTools protocol over an open WebSocket: commands with an
 * identifier each, answers matched by it; events are not used.
 *
 * @param {WebSocket} socket - The WebSocket of the browser, open.
 * @returns {(method: string, params: Object, sessionId: string) => Promise<any>} Sends one command to the browser
 *   (an empty session) or to a tab (its session), and gives the result.
 */
function devTools(socket) {
  const pending = new Map();
  let lastId = 0;
  socket.addEventListener(
    'message',
    /**
     * Settle the command that a message answers.
     *
     * @param {MessageEvent} event - The message.
     * @returns {void}
     */
    function received(event) {
      const message = JSON.parse(event.data);
      if (!pending.has(message.id)) {
        return;
      }
      const command = pending.get(message.id);
      pending.delete(message.id);
      clearTimeout(command.timer);
      if (message.error !== undefined) {
        command.reject(new Error(command.method + ': ' + message.error.message));
      } else {
        command.resolve(message.result);
      }
    }
  );

  /**
   * Send one command.
   *
   * @param {string} method - The method, such as `Runtime.evaluate`.
   * @param {Object} params - The parameters.
   * @param {string} sessionId - The session of a tab, or an empty string for the browser.
   * @returns {Promise<any>} The result.
   */
  function send(method, params, sessionId) {
    lastId += 1;
    const id = lastId;
    /** @type {{id: number, method: string, params: Object, sessionId?: string}} */
    const message = { id: id, method: method, params: params };
    if (sessionId !== '') {
      message.sessionId = sessionId;
    }
    return new Promise(
      /**
       * Send the command, and keep how to settle it.
       *
       * @param {(result: any) => void} resolve - Receives the result.
       * @param {(error: Error) => void} reject - Receives the error.
       * @returns {void}
       */
      function sent(resolve, reject) {
        const timer = setTimeout(
          /**
           * Give up on a command without an answer.
           *
           * @returns {void}
           */
          function late() {
            pending.delete(id);
            reject(new Error(method + ': no answer'));
          },
          COMMAND_MILLISECONDS
        );
        pending.set(id, { method: method, resolve: resolve, reject: reject, timer: timer });
        socket.send(JSON.stringify(message));
      }
    );
  }
  return send;
}

/**
 * Open a WebSocket and wait until it is open.
 *
 * @param {string} url - The address of the WebSocket.
 * @returns {Promise<WebSocket>} The open WebSocket.
 */
function openSocket(url) {
  const socket = new WebSocket(url);
  return new Promise(
    /**
     * Resolve when the socket opens, reject when it fails.
     *
     * @param {(socket: WebSocket) => void} resolve - Receives the socket.
     * @param {(error: Error) => void} reject - Receives the error.
     * @returns {void}
     */
    function connect(resolve, reject) {
      socket.addEventListener(
        'open',
        /**
         * Give the socket.
         *
         * @returns {void}
         */
        function opened() {
          resolve(socket);
        }
      );
      socket.addEventListener(
        'error',
        /**
         * Fail.
         *
         * @returns {void}
         */
        function failed() {
          reject(new Error('The DevTools WebSocket of Google Chrome does not open: ' + url));
        }
      );
    }
  );
}

/**
 * Start Google Chrome without a window (headless), with an empty profile in
 * the temporary directory, which goes when Google Chrome is closed.
 *
 * @param {string} executable - The program of Google Chrome.
 * @returns {Promise<Driver>} Google Chrome.
 * @throws {Error} When Google Chrome is missing or does not start.
 */
async function startChrome(executable) {
  if (!fs.existsSync(executable)) {
    throw new Error('Google Chrome is not at ' + executable + '. Once on the Mac: install Google Chrome in /Applications');
  }
  const profile = fixtures.tempDir();
  const options = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check'];
  if (process.platform === 'linux' && process.getuid() === 0) {
    // Google Chrome refuses to run as root, as in a container in the cloud, with its sandbox on.
    options.push('--no-sandbox');
  }
  options.push('about:blank');
  const chrome = childProcess.spawn(executable, options, { stdio: 'ignore' });
  let failure = '';
  chrome.on(
    'error',
    /**
     * Keep why Google Chrome cannot be started.
     *
     * @param {Error} error - The error.
     * @returns {void}
     */
    function failed(error) {
      failure = error.message;
    }
  );
  // Google Chrome writes the port of its DevTools protocol, and the path of its WebSocket, into the profile.
  const portFile = path.join(profile, 'DevToolsActivePort');
  let lines = [];
  for (let attempt = 0; attempt < 150 && lines.length < 2 && chrome.exitCode === null && failure === ''; attempt += 1) {
    await pause(100);
    if (fs.existsSync(portFile)) {
      lines = fs.readFileSync(portFile, 'utf8').split('\n').filter(Boolean);
    }
  }
  if (lines.length < 2) {
    chrome.kill('SIGKILL');
    throw new Error('Google Chrome does not start: ' + executable + ' ' + failure);
  }
  const socket = await openSocket('ws://127.0.0.1:' + lines[0] + lines[1]);
  const send = devTools(socket);
  let session = '';

  /**
   * Open an address in a new tab, which becomes the current tab.
   *
   * @param {string} url - The address.
   * @returns {Promise<void>} Resolves when the tab is there.
   */
  async function newTab(url) {
    const target = await send('Target.createTarget', { url: url }, '');
    session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, '')).sessionId;
  }

  /**
   * Open an address in the current tab.
   *
   * @param {string} url - The address.
   * @returns {Promise<void>} Resolves when the browser goes there.
   */
  async function open(url) {
    await send('Page.navigate', { url: url }, session);
  }

  /**
   * Run a script in the page of the current tab.
   *
   * @param {string} script - One expression.
   * @returns {Promise<any>} Its value.
   * @throws {Error} When the script fails.
   */
  async function run(script) {
    const answer = await send('Runtime.evaluate', { expression: script, returnByValue: true }, session);
    if (answer.exceptionDetails !== undefined) {
      throw new Error('the script fails: ' + answer.exceptionDetails.text);
    }
    return answer.result.value;
  }

  /**
   * Close Google Chrome.
   *
   * @returns {Promise<void>} Resolves when Google Chrome has ended.
   */
  async function quit() {
    try {
      await send('Browser.close', {}, '');
    } catch (error) {
      // Google Chrome is closing already.
    }
    socket.close();
    await ended(chrome, 5000);
    fs.rmSync(profile, { recursive: true, force: true });
  }

  await newTab('about:blank');
  return { open: open, run: run, newTab: newTab, quit: quit };
}

// ---------------------------------------------------------------------------
// The browsers
// ---------------------------------------------------------------------------

/**
 * The real browsers of the Mac: Safari and Google Chrome.
 *
 * @returns {Array<RealBrowser>} The browsers.
 */
function macBrowsers() {
  /**
   * Start Google Chrome of the Mac.
   *
   * @returns {Promise<Driver>} Google Chrome.
   */
  function startMacChrome() {
    return startChrome(CHROME);
  }
  return [
    { name: 'Safari', start: startSafari },
    { name: 'Google Chrome', start: startMacChrome },
  ];
}

/**
 * Build the encrypted example site, serve it on 127.0.0.1, and check it in
 * each browser, one after the other; the site goes at the end.
 *
 * @param {Array<RealBrowser>} browsers - The browsers.
 * @param {(line: string) => void} print - Writes one line of the report.
 * @returns {Promise<void>} Resolves when every browser passes.
 * @throws {Error} At the first check that fails, with the name of the browser.
 */
async function checkInBrowsers(browsers, print) {
  const root = fixtures.makeTechnologySite();
  fs.writeFileSync(path.join(root, 'generator.yaml'), fixtures.EXAMPLE_SETTINGS);
  const served = await serveDirectory(path.join(root, 'public'));
  try {
    generator.generateSite({
      rootDir: root,
      siteUrl: served.origin,
      environment: { GENERATOR_SECRET: fixtures.EXAMPLE_SECRET },
      logger: fixtures.recordingLogger(),
      terminal: false,
    });
    const site = {
      origin: served.origin,
      key: generator.recipientKey(fixtures.EXAMPLE_SECRET, fixtures.EXAMPLE_RECIPIENTS[0].mail).toString('base64url'),
      secondKey: generator.recipientKey(fixtures.EXAMPLE_SECRET, fixtures.EXAMPLE_RECIPIENTS[1].mail).toString('base64url'),
    };
    for (const browser of browsers) {
      const start = Date.now();
      const driver = await browser.start();
      try {
        await checkSite(driver, site);
      } catch (error) {
        error.message = browser.name + ': ' + error.message;
        throw error;
      } finally {
        await driver.quit();
      }
      print(
        browser.name + ': the welcome page, home.html with its image, a new tab, the 30 days of the key and the public page ' +
        'without a key, the old link and a link in an open tab: passed in ' + ((Date.now() - start) / 1000).toFixed(1) + ' s'
      );
    }
  } finally {
    served.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

module.exports = {
  CHROME: CHROME,
  checkInBrowsers: checkInBrowsers,
  macBrowsers: macBrowsers,
  serveDirectory: serveDirectory,
  startChrome: startChrome,
  startSafari: startSafari,
};
