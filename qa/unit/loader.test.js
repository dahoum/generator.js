'use strict';

/**
 * @file Tests for the loader of encrypted pages, the functions that run in the
 * browser. They run here in Node, with a simulated browser (qa/helpers/browser.js)
 * and Node's Web Crypto API.
 */

const assert = require('node:assert');
const crypto = require('node:crypto');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const browsers = require('../helpers/browser.js');

/**
 * A master secret of 40 characters.
 * @type {string}
 */
const SECRET = 'a master secret of at least 32 characters';

/**
 * The page the tests open, in a folder with a query.
 * @type {string}
 */
const PAGE_URL = 'https://example.com/dir/page.html?x=1';

/**
 * Thirty days in milliseconds: how long the browser keeps a key.
 * @type {number}
 */
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

/**
 * A key as the loader keeps it in the browser: the moment its link was opened, a space and the key.
 *
 * @param {number} moment - Milliseconds since 1970.
 * @param {string} key - The key in base64url.
 * @returns {string} The value in localStorage.
 */
function keptValue(moment, key) {
  return String(moment) + ' ' + key;
}

/**
 * A browser on the test page, with a server that answers nothing.
 *
 * @param {string} hash - The fragment of the address, with `#`, or an empty string.
 * @param {(Map<string, string>|null)} storage - The localStorage of the browser, or null when storage is switched off.
 * @returns {Object} The simulated browser.
 */
function browserWith(hash, storage) {
  return browsers.createBrowser({ url: PAGE_URL + hash, storage: storage, server: browsers.serveAnswers({}) });
}

/**
 * A content key, as bytes and as the key of the Web Crypto API.
 *
 * @returns {Promise<{bytes: Buffer, key: CryptoKey}>} The content key.
 */
async function contentKey() {
  const bytes = crypto.randomBytes(32);
  const key = await crypto.webcrypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
  return { bytes: bytes, key: key };
}

/**
 * The bytes of a blob.
 *
 * @param {Blob} blob - The blob.
 * @returns {Promise<Buffer>} Its bytes.
 */
async function bytesOf(blob) {
  return Buffer.from(await blob.arrayBuffer());
}

/**
 * Base64url text and bytes, both ways.
 *
 * @returns {void}
 */
function base64Url() {
  const browser = browserWith('', new Map()).window;
  assert.strictEqual(generator.characterCode('A'), 65);
  assert.strictEqual(generator.characterCode('ÿ'), 255);
  assert.strictEqual(generator.characterCode('ba'), 98);
  assert.deepStrictEqual(Array.from(generator.decodeBase64Url(browser, '-_8')), [0xfb, 0xff]);
  assert.deepStrictEqual(Array.from(generator.decodeBase64Url(browser, '-__-')), [0xfb, 0xff, 0xfe]);
  assert.deepStrictEqual(Array.from(generator.decodeBase64Url(browser, 'AQID')), [1, 2, 3]);
  assert.deepStrictEqual(Array.from(generator.decodeBase64Url(browser, '')), []);
  assert.ok(generator.decodeBase64Url(browser, 'AQ') instanceof Uint8Array);
  assert.throws(
    /**
     * Decode text that is not base64url.
     *
     * @returns {void}
     */
    function invalid() {
      generator.decodeBase64Url(browser, 'A');
    },
    { name: 'InvalidCharacterError' }
  );
  assert.strictEqual(generator.encodeBase64Url(browser, new Uint8Array([0xfb, 0xff])), '-_8');
  assert.strictEqual(generator.encodeBase64Url(browser, new Uint8Array([0xfb, 0xff, 0xfe])), '-__-');
  assert.strictEqual(generator.encodeBase64Url(browser, new Uint8Array([1])), 'AQ');
  assert.strictEqual(generator.encodeBase64Url(browser, new Uint8Array([])), '');
  const random = crypto.randomBytes(32);
  assert.strictEqual(generator.encodeBase64Url(browser, new Uint8Array(random)), random.toString('base64url'));
  assert.deepStrictEqual(Buffer.from(generator.decodeBase64Url(browser, random.toString('base64url'))), random);
}
test('decodeBase64Url and encodeBase64Url convert base64url like Node', base64Url);

/**
 * A key in the link leaves the address bar and is kept in the browser, not only in the tab.
 *
 * @returns {void}
 */
function keyFromTheLink() {
  const storage = new Map();
  const browser = browserWith('#key=abc-_9', storage);
  assert.strictEqual(generator.keyFromLink(browser.window), 'abc-_9');
  assert.deepStrictEqual(Array.from(storage), [['generator.js key', '1796561820000 abc-_9']]);
  assert.deepStrictEqual(Array.from(browser.sessionStorage), []);
  const later = browsers.createBrowser({ url: PAGE_URL + '#key=abc', storage: storage, server: browsers.serveAnswers({}), now: browsers.NOW + THIRTY_DAYS * 2 });
  assert.strictEqual(generator.keyFromLink(later.window), 'abc');
  assert.deepStrictEqual(Array.from(storage), [['generator.js key', keptValue(browsers.NOW + THIRTY_DAYS * 2, 'abc')]]);
  assert.deepStrictEqual(browser.replacedStates, [[null, '', '/dir/page.html?x=1']]);

  const switchedOff = browserWith('#key=abc', null);
  assert.strictEqual(generator.keyFromLink(switchedOff.window), 'abc');
  assert.deepStrictEqual(switchedOff.replacedStates, [[null, '', '/dir/page.html?x=1']]);

  const hashes = ['', '#portal', '#key=', '#key=a b', '#xkey=abc', '#key=abc&x', '#key=abc=', '#key=a+b'];
  for (const hash of hashes) {
    const kept = new Map([['generator.js key', 'kept']]);
    const other = browserWith(hash, kept);
    assert.strictEqual(generator.keyFromLink(other.window), '', hash);
    assert.deepStrictEqual(Array.from(kept), [['generator.js key', 'kept']], hash);
    assert.deepStrictEqual(other.replacedStates, [], hash);
  }
}
test('keyFromLink takes the key of the link out of the address bar and keeps it in the browser', keyFromTheLink);

/**
 * The fragment of a link is a key when it is exactly 43 characters of base64url; the old `#key=` form still counts,
 * and every other fragment is an anchor, left alone.
 *
 * @returns {void}
 */
function keyOrAnchor() {
  const key = 'Az09_-' + 'b'.repeat(37);
  assert.strictEqual(key.length, 43);
  for (const hash of ['#' + key, '#key=' + key]) {
    const storage = new Map();
    const browser = browserWith(hash, storage);
    assert.strictEqual(generator.keyFromLink(browser.window), key, hash);
    assert.deepStrictEqual(Array.from(storage), [['generator.js key', keptValue(browsers.NOW, key)]], hash);
    assert.deepStrictEqual(browser.replacedStates, [[null, '', '/dir/page.html?x=1']], hash);
  }
  const anchors = ['#portal', '#' + key.slice(1), '#' + key + 'c', '#' + key.slice(1) + '+', '#' + key.slice(1) + '=', '#' + key.slice(1) + '.', '#' + key.slice(1) + ' ', '#x' + key];
  for (const hash of anchors) {
    const kept = new Map([['generator.js key', 'kept']]);
    const other = browserWith(hash, kept);
    assert.strictEqual(generator.keyFromLink(other.window), '', hash);
    assert.deepStrictEqual(Array.from(kept), [['generator.js key', 'kept']], hash);
    assert.deepStrictEqual(other.replacedStates, [], hash);
  }
}
test('keyFromLink tells a key of 43 base64url characters from an anchor, and still reads #key=', keyOrAnchor);

/**
 * keyInFragment gives the key of a fragment and nothing for an anchor or an empty fragment, and reads no window.
 *
 * @returns {void}
 */
function keyOfAFragment() {
  const key = 'Az09_-' + 'b'.repeat(37);
  assert.strictEqual(generator.keyInFragment('#' + key), key);
  assert.strictEqual(generator.keyInFragment('#key=' + key), key);
  assert.strictEqual(generator.keyInFragment('#key=abc-_9'), 'abc-_9');
  for (const fragment of ['', '#', '#portal', '#key=', '#' + key.slice(1), '#' + key + 'c', '#x' + key, key, '#key=a b']) {
    assert.strictEqual(generator.keyInFragment(fragment), '', fragment);
  }
}
test('keyInFragment tells a key from an anchor', keyOfAFragment);

/**
 * reloadForKey loads the page again when the fragment is a key, and leaves an anchor and an empty fragment alone; the
 * page loaded again takes the key, so the listener neither keeps it nor takes it out of the address bar.
 *
 * @returns {void}
 */
function reloadingForAKey() {
  const key = 'Az09_-' + 'b'.repeat(37);
  for (const hash of ['#' + key, '#key=' + key]) {
    const storage = new Map();
    const browser = browserWith(hash, storage);
    generator.reloadForKey(browser.window);
    assert.strictEqual(browser.reloads, 1, hash);
    assert.deepStrictEqual(Array.from(storage), [], hash);
    assert.deepStrictEqual(browser.replacedStates, [], hash);
  }
  for (const hash of ['', '#portal', '#key=', '#' + key.slice(1)]) {
    const browser = browserWith(hash, new Map());
    generator.reloadForKey(browser.window);
    assert.strictEqual(browser.reloads, 0, hash);
  }
}
test('reloadForKey loads the page again for a key in the fragment, never for an anchor', reloadingForAKey);

/**
 * The key kept in the browser for 30 days, if any; the sessionStorage of the tab does not count.
 *
 * @returns {void}
 */
function keyFromTheBrowser() {
  assert.strictEqual(generator.keptKey(browserWith('', new Map([['generator.js key', keptValue(browsers.NOW, 'kept')]])).window), 'kept');
  assert.strictEqual(generator.keptKey(browserWith('', new Map([['another key', keptValue(browsers.NOW, 'x')]])).window), '');
  assert.strictEqual(generator.keptKey(browserWith('', null).window), '');
  const tabOnly = browserWith('', new Map());
  tabOnly.window.sessionStorage.setItem('generator.js key', keptValue(browsers.NOW, 'in-the-tab'));
  assert.strictEqual(generator.keptKey(tabOnly.window), '');
}
test('keptKey gives the key kept in the browser, or none', keyFromTheBrowser);

/**
 * The browser keeps a key for 30 days from the moment its link was opened: exactly 30 days is kept, a moment longer is not.
 *
 * @returns {void}
 */
function keyExpires() {
  const stored = browsers.NOW - THIRTY_DAYS;
  /** @type {Array<[number, string]>} */
  const cases = [
    [browsers.NOW - 1, 'kept'],
    [browsers.NOW, 'kept'],
    [browsers.NOW + 1, ''],
    [stored, 'kept'],
    [stored + THIRTY_DAYS * 2, ''],
  ];
  for (const entry of cases) {
    const storage = new Map([['generator.js key', keptValue(stored, 'kept')]]);
    const browser = browsers.createBrowser({ url: PAGE_URL, storage: storage, server: browsers.serveAnswers({}), now: entry[0] });
    assert.strictEqual(generator.keptKey(browser.window), entry[1], String(entry[0] - stored));
    if (entry[1] === '') {
      assert.deepStrictEqual(Array.from(storage), [], String(entry[0] - stored));
    } else {
      assert.deepStrictEqual(Array.from(storage), [['generator.js key', keptValue(stored, 'kept')]], String(entry[0] - stored));
    }
  }
  // A key kept by the version before, without its moment, and values that are not understood, are forgotten too.
  const values = ['kept', 'x kept', '1796561820000 ', '1796561820000kept', ' 1796561820000 kept', '1796561820000 kept!', '-1 kept'];
  for (const value of values) {
    const storage = new Map([['generator.js key', value]]);
    assert.strictEqual(generator.keptKey(browserWith('', storage).window), '', value);
    assert.deepStrictEqual(Array.from(storage), [], value);
  }
}
test('keptKey forgets a key after 30 days, and a key without its moment', keyExpires);

/**
 * decryptData reverses encryptData, and refuses changed data.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function decryptingData() {
  const browser = browserWith('', new Map());
  const content = await contentKey();
  const data = generator.encryptData(content.bytes, Buffer.from('plain text'));
  const plain = await generator.decryptData(browser.window, content.key, new Uint8Array(data));
  assert.ok(plain instanceof Uint8Array);
  assert.strictEqual(Buffer.from(plain).toString(), 'plain text');
  assert.strictEqual(browser.cryptoCalls.length, 1);
  assert.strictEqual(browser.cryptoCalls[0].method, 'decrypt');
  assert.strictEqual(browser.cryptoCalls[0].args[0].name, 'AES-GCM');
  assert.deepStrictEqual(Buffer.from(browser.cryptoCalls[0].args[0].iv), data.subarray(0, 12));
  assert.strictEqual(browser.cryptoCalls[0].args[1], content.key);
  assert.deepStrictEqual(Buffer.from(browser.cryptoCalls[0].args[2]), data.subarray(12));

  const changed = Buffer.from(data);
  changed[20] = changed[20] ^ 1;
  await assert.rejects(generator.decryptData(browser.window, content.key, new Uint8Array(changed)), { name: 'OperationError' });
  const other = await contentKey();
  await assert.rejects(generator.decryptData(browser.window, other.key, new Uint8Array(data)), { name: 'OperationError' });
}
test('decryptData decrypts AES-256-GCM data and refuses changed data or another key', decryptingData);

/**
 * The keys of two recipients.
 * @type {Array<Object>}
 */
const RECIPIENTS = [
  { name: 'Ivor', family: 'Jüchtern', mail: 'ij@ivorjuechtern.de', line: 6 },
  { name: 'Anna', family: 'Example', mail: 'anna@example.com', line: 9 },
];

/**
 * The key of a recipient opens their envelope; another key opens none.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function openingEnvelopes() {
  const content = await contentKey();
  const envelopes = generator.sealForRecipients(content.bytes, { secret: SECRET, month: '', recipients: RECIPIENTS, exceptions: [] }, null, 'en').envelopes;
  const keyBytes = generator.recipientKey(SECRET, 'anna@example.com');
  const browser = browserWith('', new Map());
  const opened = await generator.openEnvelope(browser.window, keyBytes.toString('base64url'), envelopes);
  assert.deepStrictEqual(Object.keys(opened), ['id', 'visitorKey', 'contentKey']);
  assert.strictEqual(opened.id, generator.envelopeId(keyBytes));
  for (const key of [opened.visitorKey, opened.contentKey]) {
    assert.strictEqual(key.extractable, false);
    assert.deepStrictEqual(key.usages, ['decrypt']);
    assert.deepStrictEqual(key.algorithm, { name: 'AES-GCM', length: 256 });
  }
  const sample = generator.encryptData(content.bytes, Buffer.from('opened'));
  assert.strictEqual(Buffer.from(await generator.decryptData(browser.window, opened.contentKey, new Uint8Array(sample))).toString(), 'opened');
  const own = generator.encryptData(keyBytes, Buffer.from('own'));
  assert.strictEqual(Buffer.from(await generator.decryptData(browser.window, opened.visitorKey, new Uint8Array(own))).toString(), 'own');

  const calls = [];
  for (const call of browser.cryptoCalls) {
    calls.push(call.method);
  }
  assert.deepStrictEqual(calls, ['digest', 'importKey', 'decrypt', 'importKey', 'decrypt', 'decrypt']);
  assert.strictEqual(browser.cryptoCalls[0].args[0], 'SHA-256');
  assert.deepStrictEqual(Buffer.from(browser.cryptoCalls[0].args[1]), keyBytes);
  const visitorImport = browser.cryptoCalls[1].args;
  assert.deepStrictEqual([visitorImport[0], Buffer.from(visitorImport[1]), visitorImport[2], visitorImport[3], visitorImport[4]], ['raw', keyBytes, 'AES-GCM', false, ['decrypt']]);
  const contentImport = browser.cryptoCalls[3].args;
  assert.deepStrictEqual([contentImport[0], Buffer.from(contentImport[1]), contentImport[2], contentImport[3], contentImport[4]], ['raw', content.bytes, 'AES-GCM', false, ['decrypt']]);

  const stranger = browserWith('', new Map());
  const keys = [generator.recipientKey(SECRET, 'c@b.c').toString('base64url'), ''];
  for (const key of keys) {
    await assert.rejects(generator.openEnvelope(stranger.window, key, envelopes), { message: 'No envelope belongs to the key.' });
  }
  await assert.rejects(generator.openEnvelope(stranger.window, keyBytes.toString('base64url'), {}), { message: 'No envelope belongs to the key.' });
  assert.strictEqual(stranger.cryptoCalls.length, 3);
}
test('openEnvelope opens the envelope of the key and gives the key of the visitor and the content key', openingEnvelopes);

/**
 * Encrypted files are fetched and decrypted; pages, other sites and plain files keep their address.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function decryptingReferences() {
  const content = await contentKey();
  const photo = Buffer.from('photo bytes');
  const report = Buffer.from('%PDF report');
  const answers = {
    'https://example.com/dir/images/photo.jpg': { body: generator.encryptData(content.bytes, photo), type: 'image/jpeg', status: 200 },
    'https://example.com/pdfs/report.pdf?v=1#page=2': { body: generator.encryptData(content.bytes, report), type: null, status: 200 },
    'https://example.com/style.css': { body: 'body { color: black; }', type: 'text/css', status: 200 },
    'https://example.com/dir/gone.png': { body: '<!DOCTYPE html>', type: 'text/html', status: 404 },
    'https://example.com/dir/short.bin': { body: Buffer.alloc(0), type: null, status: 200 },
  };
  const browser = browsers.createBrowser({ url: PAGE_URL + '#key=abc', storage: new Map(), server: browsers.serveAnswers(answers) });

  const photoUrl = await generator.decryptReference(browser.window, content.key, 'images/photo.jpg');
  assert.strictEqual(photoUrl, 'blob:https://example.com/1');
  assert.deepStrictEqual(await bytesOf(browser.blobs.get(photoUrl)), photo);
  assert.strictEqual(browser.blobs.get(photoUrl).type, 'image/jpeg');

  const reportUrl = await generator.decryptReference(browser.window, content.key, '/pdfs/report.pdf?v=1#page=2');
  assert.strictEqual(reportUrl, 'blob:https://example.com/2');
  assert.deepStrictEqual(await bytesOf(browser.blobs.get(reportUrl)), report);
  assert.strictEqual(browser.blobs.get(reportUrl).type, '');

  const unchanged = [
    '../style.css', 'gone.png', 'short.bin', 'missing.jpg', 'https://other.example/images/photo.jpg', '//other.example/a.jpg',
    'mailto:ij@ivorjuechtern.de', 'page.html', '../index.html', 'english/', '/', '', '#top', '?y=2', 'http://[',
  ];
  for (const reference of unchanged) {
    assert.strictEqual(await generator.decryptReference(browser.window, content.key, reference), '', reference);
  }
  assert.deepStrictEqual(browser.fetched, [
    'https://example.com/dir/images/photo.jpg',
    'https://example.com/pdfs/report.pdf?v=1#page=2',
    'https://example.com/style.css',
    'https://example.com/dir/gone.png',
    'https://example.com/dir/short.bin',
    'https://example.com/dir/missing.jpg',
  ]);
  assert.strictEqual(browser.blobs.size, 2);
}
test('decryptReference decrypts the files of the site and leaves everything else', decryptingReferences);

/**
 * One attribute at a time: replaced when the file was decrypted, else unchanged.
 *
 * @returns {void}
 */
function replacingReferences() {
  const replacements = new Map([['a.jpg', 'blob:https://example.com/1'], ['b.jpg', '']]);
  assert.strictEqual(generator.replaceReference(replacements, ' src="a.jpg"', ' src=', '"a.jpg"'), ' src="blob:https://example.com/1"');
  assert.strictEqual(generator.replaceReference(replacements, '\nhref = \'a.jpg\'', '\nhref = ', '\'a.jpg\''), '\nhref = \'blob:https://example.com/1\'');
  assert.strictEqual(generator.replaceReference(replacements, ' src="b.jpg"', ' src=', '"b.jpg"'), ' src="b.jpg"');
}
test('replaceReference points an attribute at the decrypted copy', replacingReferences);

/**
 * Every src and href of a page is looked at once; decrypted files get blob URLs.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function decryptingAllReferences() {
  const content = await contentKey();
  const answers = {
    'https://example.com/dir/images/a.jpg': { body: generator.encryptData(content.bytes, Buffer.from('a')), type: 'image/jpeg', status: 200 },
    'https://example.com/dir/images/b.png': { body: generator.encryptData(content.bytes, Buffer.from('b')), type: 'image/png', status: 200 },
    'https://example.com/images/c.svg': { body: generator.encryptData(content.bytes, Buffer.from('<svg/>')), type: 'image/svg+xml', status: 200 },
    'https://example.com/style.css': { body: 'body{}', type: 'text/css', status: 200 },
  };
  const browser = browsers.createBrowser({ url: PAGE_URL, storage: new Map(), server: browsers.serveAnswers(answers) });
  const html = [
    '<html><head><link rel="stylesheet" href="../style.css"></head><body>',
    '<a href="images/a.jpg"><img src="images/a.jpg" data-src="images/a.jpg" alt="src=x"></a>',
    "<img src='images/b.png'>",
    '<IMG SRC = "../images/c.svg">',
    '<a href="https://other.example/">other</a> <a href="page.html">page</a> <a href="#top">top</a>',
    '</body></html>',
  ].join('\n');
  let result = await generator.decryptReferences(browser.window, content.key, html);
  assert.deepStrictEqual(browser.fetched, [
    'https://example.com/style.css',
    'https://example.com/dir/images/a.jpg',
    'https://example.com/dir/images/b.png',
    'https://example.com/images/c.svg',
  ]);
  // The decryptions finish in any order, so the blobs are named by their contents and types here.
  assert.strictEqual(browser.blobs.size, 3);
  for (const entry of browser.blobs) {
    result = result.split(entry[0]).join('blob(' + (await bytesOf(entry[1])).toString() + ', ' + entry[1].type + ')');
  }
  assert.strictEqual(
    result,
    [
      '<html><head><link rel="stylesheet" href="../style.css"></head><body>',
      '<a href="blob(a, image/jpeg)"><img src="blob(a, image/jpeg)" data-src="images/a.jpg" alt="src=x"></a>',
      "<img src='blob(b, image/png)'>",
      '<IMG SRC = "blob(<svg/>, image/svg+xml)">',
      '<a href="https://other.example/">other</a> <a href="page.html">page</a> <a href="#top">top</a>',
      '</body></html>',
    ].join('\n')
  );
  assert.strictEqual(await generator.decryptReferences(browser.window, content.key, '<p>No references</p>'), '<p>No references</p>');
}
test('decryptReferences points the page at decrypted copies of its files', decryptingAllReferences);

/**
 * The welcome template of the tests: the fields of the recipient and the button to the home page.
 * @type {string}
 */
const WELCOME = '<!DOCTYPE html>\n<html lang="{{lang}}"><h1>Welcome, {{name}} {{family}}!</h1><p>{{mail}}</p><a href="{{root}}home.html">Continue</a></html>';

/**
 * The data of an encrypted page, and of the public page, for a content key.
 *
 * @param {Buffer} key - The content key.
 * @param {string} html - The encrypted page.
 * @returns {{encrypted: Object, public: Object}} The data of both, as the pages pass it to the loader.
 */
function pageData(key, html) {
  const sealed = generator.sealForRecipients(key, { secret: SECRET, month: '', recipients: RECIPIENTS, exceptions: [] }, WELCOME, 'en');
  return {
    encrypted: { envelopes: sealed.envelopes, welcomes: {}, page: generator.encryptData(key, Buffer.from(html)).toString('base64url') },
    public: { envelopes: sealed.envelopes, welcomes: sealed.welcomes, page: '' },
  };
}

/**
 * The names of the crypto calls of a browser.
 *
 * @param {Object} browser - The simulated browser.
 * @returns {Array<string>} The methods, in order.
 */
function cryptoMethods(browser) {
  const calls = [];
  for (const call of browser.cryptoCalls) {
    calls.push(call.method);
  }
  return calls;
}

/**
 * With the key of a recipient, an encrypted page is decrypted and replaces the document.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function loadingPages() {
  const content = await contentKey();
  const html = '<!DOCTYPE html>\n<html><title>Über uns</title><img src="images/a.jpg"><a href="other.html">x</a></html>';
  const data = pageData(content.bytes, html);
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url');
  const answers = { 'https://example.com/dir/images/a.jpg': { body: generator.encryptData(content.bytes, Buffer.from('a')), type: 'image/jpeg', status: 200 } };
  const storage = new Map();
  const first = browsers.createBrowser({ url: PAGE_URL + '#key=' + key, storage: storage, server: browsers.serveAnswers(answers) });
  await generator.loadEncryptedPage(first.window, data.encrypted);
  assert.deepStrictEqual(first.documentCalls, ['open', 'write', 'close']);
  assert.deepStrictEqual(first.written, ['<!DOCTYPE html>\n<html><title>Über uns</title><img src="blob:https://example.com/1"><a href="other.html">x</a></html>']);
  assert.deepStrictEqual(first.hiddenChanges, [true, true, false]);
  assert.deepStrictEqual(first.timeline, ['hidden true', 'open', 'write', 'close', 'hidden true', 'query link[rel~="stylesheet"]', 'hidden false']);
  assert.deepStrictEqual(first.timers, []);
  assert.deepStrictEqual(first.replacedStates, [[null, '', '/dir/page.html?x=1']]);
  assert.deepStrictEqual(Array.from(storage), [['generator.js key', keptValue(browsers.NOW, key)]]);

  // Another page in a new tab, or on a later visit: a new window, with the localStorage of the same browser.
  const second = browsers.createBrowser({ url: 'https://example.com/dir/other.html', storage: storage, server: browsers.serveAnswers(answers) });
  await generator.loadEncryptedPage(second.window, data.encrypted);
  assert.deepStrictEqual(second.documentCalls, ['open', 'write', 'close']);
  assert.deepStrictEqual(second.replacedStates, []);
  assert.deepStrictEqual(Array.from(first.sessionStorage), []);

  const switchedOff = browsers.createBrowser({ url: PAGE_URL + '#key=' + key, storage: null, server: browsers.serveAnswers(answers) });
  await generator.loadEncryptedPage(switchedOff.window, data.encrypted);
  assert.deepStrictEqual(switchedOff.documentCalls, ['open', 'write', 'close']);
}
test('loadEncryptedPage decrypts an encrypted page and its files and replaces the document', loadingPages);

/**
 * On the public page, the key of a recipient shows the recipient page of that recipient.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function loadingWelcomePages() {
  const content = await contentKey();
  const data = pageData(content.bytes, '<p>The home page</p>');
  // The recipient, and whether the key comes in the link or was kept in the browser.
  const cases = [[RECIPIENTS[0], true], [RECIPIENTS[1], true], [RECIPIENTS[0], false]];
  for (const entry of cases) {
    const key = generator.recipientKey(SECRET, entry[0].mail).toString('base64url');
    let url = 'https://example.com/#key=' + key;
    const storage = new Map();
    if (!entry[1]) {
      url = 'https://example.com/';
      storage.set('generator.js key', keptValue(browsers.NOW, key));
    }
    const browser = browsers.createBrowser({ url: url, storage: storage, server: browsers.serveAnswers({}) });
    await generator.loadEncryptedPage(browser.window, data.public);
    assert.deepStrictEqual(browser.documentCalls, ['open', 'write', 'close'], url);
    assert.deepStrictEqual(browser.hiddenChanges, [true, true, false], url);
    assert.deepStrictEqual(browser.written, [generator.recipientPage(WELCOME, entry[0], 'en')], url);
  }
  assert.strictEqual(
    generator.recipientPage(WELCOME, RECIPIENTS[0], 'en'),
    '<!DOCTYPE html>\n<html lang="en"><h1>Welcome, Ivor Jüchtern!</h1><p>ij@ivorjuechtern.de</p><a href="home.html">Continue</a></html>'
  );

  const withoutWelcome = browsers.createBrowser({
    url: 'https://example.com/#key=' + generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url'),
    storage: new Map(),
    server: browsers.serveAnswers({}),
  });
  await generator.loadEncryptedPage(withoutWelcome.window, { envelopes: data.public.envelopes, welcomes: {}, page: '' });
  assert.deepStrictEqual(withoutWelcome.documentCalls, []);
  assert.deepStrictEqual(withoutWelcome.hiddenChanges, [true, false]);
}
test('loadEncryptedPage shows the recipient page of the visitor on the public page', loadingWelcomePages);

/**
 * Without a key that opens an envelope, or with changed data, the visible page stays.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function visiblePageStays() {
  const content = await contentKey();
  const data = pageData(content.bytes, '<p>secret</p>');
  const stranger = generator.recipientKey(SECRET, 'c@b.c').toString('base64url');
  /** @type {Array<[string, Array<string>, Array<boolean>]>} */
  const cases = [
    ['', [], []],
    ['#portal', [], []],
    ['#key=' + stranger, ['digest'], [true, false]],
    ['#key=A', [], [true, false]],
  ];
  for (const entry of cases) {
    for (const pageKind of ['encrypted', 'public']) {
      const browser = browserWith(entry[0], new Map());
      await generator.loadEncryptedPage(browser.window, data[pageKind]);
      assert.deepStrictEqual(browser.documentCalls, [], entry[0]);
      assert.deepStrictEqual(cryptoMethods(browser), entry[1], entry[0]);
      assert.deepStrictEqual(browser.hiddenChanges, entry[2], entry[0]);
    }
  }

  const changed = Buffer.from(data.encrypted.page, 'base64url');
  changed[30] = changed[30] ^ 1;
  const browser = browserWith('#key=' + generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url'), new Map());
  await generator.loadEncryptedPage(browser.window, { envelopes: data.encrypted.envelopes, welcomes: {}, page: changed.toString('base64url') });
  assert.deepStrictEqual(browser.documentCalls, []);
  assert.deepStrictEqual(browser.hiddenChanges, [true, false]);
}
test('loadEncryptedPage leaves the visible page without a fitting key', visiblePageStays);

/**
 * The number of `hashchange` listeners of the window of a simulated browser.
 *
 * @param {Object} browser - The simulated browser.
 * @returns {number} The number.
 */
function hashListeners(browser) {
  let count = 0;
  for (const entry of browser.listeners) {
    if (entry.type === 'hashchange') {
      count += 1;
    }
  }
  return count;
}

/**
 * A key that comes in the fragment after the page has loaded, as when a link to the same address opens in the tab
 * that shows it already, loads the page again; an anchor or an empty fragment does not. This holds on the public page
 * and on an encrypted page, without a key, with storage switched off, with a key that opens no envelope, and after the
 * document was replaced, which erases the listeners of the window.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function keyInAnOpenTab() {
  const content = await contentKey();
  const data = pageData(content.bytes, '<p>The home page</p>');
  const first = generator.recipientKey(SECRET, RECIPIENTS[0].mail).toString('base64url');
  const second = generator.recipientKey(SECRET, RECIPIENTS[1].mail).toString('base64url');
  const stranger = generator.recipientKey(SECRET, 'c@b.c').toString('base64url');
  /** @type {Array<[string, (Map<string, string>|null), Array<string>]>} */
  const cases = [
    // No key: the visible page stays.
    ['', new Map(), []],
    ['', null, []],
    ['#portal', new Map(), []],
    // A key that opens no envelope: the visible page stays.
    ['#' + stranger, new Map(), []],
    // A key: the document is replaced.
    ['#' + first, new Map(), ['open', 'write', 'close']],
    ['', new Map([['generator.js key', keptValue(browsers.NOW, first)]]), ['open', 'write', 'close']],
    ['#' + first, null, ['open', 'write', 'close']],
  ];
  for (const entry of cases) {
    for (const pageKind of ['encrypted', 'public']) {
      const label = pageKind + ' ' + entry[0] + ' ' + String(entry[1] === null);
      const browser = browserWith(entry[0], entry[1]);
      await generator.loadEncryptedPage(browser.window, data[pageKind]);
      assert.deepStrictEqual(browser.documentCalls, entry[2], label);
      assert.strictEqual(hashListeners(browser), 1, label);
      for (const anchor of ['#portal', '', '#key=']) {
        browser.changeFragment(anchor);
        assert.strictEqual(browser.reloads, 0, label + ' ' + anchor);
      }
      browser.changeFragment('#' + second);
      assert.strictEqual(browser.reloads, 1, label);
      browser.changeFragment('#key=' + first);
      assert.strictEqual(browser.reloads, 2, label);
      assert.deepStrictEqual(browser.documentCalls, entry[2], label);
    }
  }
}
test('loadEncryptedPage loads the page again when a key comes in the fragment later, also after the document is replaced', keyInAnOpenTab);

/**
 * Let every pending promise job run, so that the loader goes as far as it can.
 *
 * @returns {Promise<void>} Resolves after the pending jobs.
 */
function settle() {
  /**
   * Resolve on the next turn of the event loop.
   *
   * @param {(value: void) => void} resolve - Resolves the promise.
   * @returns {void}
   */
  function nextTurn(resolve) {
    setImmediate(resolve);
  }
  return new Promise(nextTurn);
}

/**
 * Start the loader on an encrypted page in a browser with these style sheet links, and wait until it waits.
 *
 * @param {Array<Object>} links - The style sheet links of the new document.
 * @returns {Promise<{browser: Object, done: Promise<void>}>} The browser, and the promise of the loader.
 */
async function loadWithStyleSheets(links) {
  const content = await contentKey();
  const data = pageData(content.bytes, '<!DOCTYPE html>\n<html><link rel="stylesheet" href="style.css"><p>Weekly update</p></html>');
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url');
  const browser = browsers.createBrowser({ url: PAGE_URL + '#key=' + key, storage: new Map(), server: browsers.serveAnswers({}), styleSheets: links });
  const done = generator.loadEncryptedPage(browser.window, data.encrypted);
  // Decrypting runs in the thread pool of Node: wait turn by turn until the loader looks for the style sheets.
  const deadline = Date.now() + 10000;
  while (browser.timeline.length < 6 && Date.now() < deadline) {
    await settle();
  }
  return { browser: browser, done: done };
}

/**
 * The new document stays hidden from document.close until its style sheets have loaded or failed, or for 3 seconds.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function waitingForStyleSheets() {
  const shown = ['hidden true', 'open', 'write', 'close', 'hidden true', 'query link[rel~="stylesheet"]', 'hidden false'];
  const waiting = ['hidden true', 'open', 'write', 'close', 'hidden true', 'query link[rel~="stylesheet"]'];

  // No style sheet, and a style sheet loaded already: no wait, and no timer.
  for (const links of [[], [browsers.styleSheetLink(true)]]) {
    const loaded = await loadWithStyleSheets(links);
    await loaded.done;
    assert.deepStrictEqual(loaded.browser.timeline, shown);
    assert.deepStrictEqual(loaded.browser.timers, []);
  }
  assert.deepStrictEqual(browsers.styleSheetLink(true).listened, []);

  // A style sheet that loads later, or fails: the page shows at the event, not before.
  for (const type of ['load', 'error']) {
    const earlier = browsers.styleSheetLink(true);
    const later = browsers.styleSheetLink(false);
    const loading = await loadWithStyleSheets([earlier, later]);
    assert.deepStrictEqual(loading.browser.timeline, waiting, type);
    assert.deepStrictEqual(earlier.listened, [], type);
    assert.deepStrictEqual(later.listened, ['load', 'error'], type);
    assert.strictEqual(loading.browser.timers.length, 1, type);
    assert.strictEqual(loading.browser.timers[0].delay, 3000, type);
    later.fire(type);
    await loading.done;
    assert.deepStrictEqual(loading.browser.timeline, shown, type);
  }

  // Two style sheets: the page shows when the last one is done.
  const first = browsers.styleSheetLink(false);
  const second = browsers.styleSheetLink(false);
  const both = await loadWithStyleSheets([first, second]);
  first.fire('load');
  await settle();
  assert.deepStrictEqual(both.browser.timeline, waiting);
  second.fire('error');
  await both.done;
  assert.deepStrictEqual(both.browser.timeline, shown);

  // A style sheet that never answers: the page shows at the time limit.
  const silent = browsers.styleSheetLink(false);
  const timedOut = await loadWithStyleSheets([silent]);
  assert.deepStrictEqual(timedOut.browser.timeline, waiting);
  timedOut.browser.timers[0].callback();
  await timedOut.done;
  assert.deepStrictEqual(timedOut.browser.timeline, shown);
}
test('loadEncryptedPage hides the new document until its style sheets have loaded or failed, for at most 3 seconds', waitingForStyleSheets);

/**
 * When looking for the style sheets fails, the page is shown anyway.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function styleSheetsFail() {
  const content = await contentKey();
  const data = pageData(content.bytes, '<p>Weekly update</p>');
  const key = generator.recipientKey(SECRET, 'ij@ivorjuechtern.de').toString('base64url');
  const browser = browsers.createBrowser({ url: PAGE_URL + '#key=' + key, storage: new Map(), server: browsers.serveAnswers({}) });
  /**
   * A document.querySelectorAll that throws.
   *
   * @returns {void}
   * @throws {Error} Always.
   */
  function broken() {
    throw new Error('broken');
  }
  browser.window.document.querySelectorAll = broken;
  await generator.loadEncryptedPage(browser.window, data.encrypted);
  assert.deepStrictEqual(browser.timeline, ['hidden true', 'open', 'write', 'close', 'hidden true', 'hidden false']);
  assert.strictEqual(hashListeners(browser), 1);
}
test('loadEncryptedPage shows the page when the style sheets cannot be found', styleSheetsFail);
