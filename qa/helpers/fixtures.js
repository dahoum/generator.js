'use strict';

/**
 * @file Test data: hand-built JPEG and PNG files, temporary sites and a
 * logger that records messages.
 */

const fs = require('fs');
const path = require('path');

const sister = require('./sister.js');

/**
 * @typedef {Object} RecordingLogger
 * @property {Array<string>} logs - Messages passed to log().
 * @property {Array<string>} warnings - Messages passed to warn().
 * @property {Array<string>} errors - Messages passed to error().
 * @property {(message: string) => void} log - Records an informational message.
 * @property {(message: string) => void} warn - Records a warning.
 * @property {(message: string) => void} error - Records an error.
 */

/**
 * A logger that remembers every message instead of printing it.
 *
 * @returns {RecordingLogger} The logger.
 */
function recordingLogger() {
  const logger = { logs: [], warnings: [], errors: [], log: null, warn: null, error: null };

  /**
   * Record an informational message.
   *
   * @param {string} message - The message.
   * @returns {void}
   */
  function log(message) {
    logger.logs.push(message);
  }

  /**
   * Record a warning.
   *
   * @param {string} message - The message.
   * @returns {void}
   */
  function warn(message) {
    logger.warnings.push(message);
  }

  /**
   * Record an error.
   *
   * @param {string} message - The message.
   * @returns {void}
   */
  function error(message) {
    logger.errors.push(message);
  }

  logger.log = log;
  logger.warn = warn;
  logger.error = error;
  return logger;
}

/**
 * Bytes from a hexadecimal string; spaces are ignored.
 *
 * @param {string} text - For example `ff d8`.
 * @returns {Buffer} The bytes.
 */
function hex(text) {
  return Buffer.from(text.replace(/\s+/g, ''), 'hex');
}

/**
 * A JPEG segment: 0xFF, the marker, a big-endian length and the payload.
 *
 * @param {number} marker - Marker byte.
 * @param {Buffer} payload - Segment contents after the length field.
 * @returns {Buffer} The segment.
 */
function segment(marker, payload) {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/**
 * A TIFF structure with one directory.
 *
 * @param {boolean} littleEndian - Byte order.
 * @param {Array<{tag: number, value: number}>} entries - SHORT entries of the directory.
 * @returns {Buffer} TIFF header and directory.
 */
function tiff(littleEndian, entries) {
  const data = Buffer.alloc(8 + 2 + entries.length * 12 + 4);
  if (littleEndian) {
    data.write('II', 0, 'latin1');
    data.writeUInt16LE(42, 2);
    data.writeUInt32LE(8, 4);
    data.writeUInt16LE(entries.length, 8);
  } else {
    data.write('MM', 0, 'latin1');
    data.writeUInt16BE(42, 2);
    data.writeUInt32BE(8, 4);
    data.writeUInt16BE(entries.length, 8);
  }
  for (let index = 0; index < entries.length; index += 1) {
    const offset = 10 + index * 12;
    if (littleEndian) {
      data.writeUInt16LE(entries[index].tag, offset);
      data.writeUInt16LE(3, offset + 2);
      data.writeUInt32LE(1, offset + 4);
      data.writeUInt16LE(entries[index].value, offset + 8);
    } else {
      data.writeUInt16BE(entries[index].tag, offset);
      data.writeUInt16BE(3, offset + 2);
      data.writeUInt32BE(1, offset + 4);
      data.writeUInt16BE(entries[index].value, offset + 8);
    }
  }
  return data;
}

/**
 * An APP1 EXIF segment.
 *
 * @param {Buffer} tiffData - TIFF structure (see tiff()).
 * @param {Buffer} extra - Bytes appended after the TIFF data (fake GPS text, thumbnails).
 * @returns {Buffer} The segment.
 */
function exifSegment(tiffData, extra) {
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\u0000\u0000', 'latin1'), tiffData, extra]));
}

/**
 * A Start Of Frame segment.
 *
 * @param {number} marker - SOF marker byte, for example 0xC0 or 0xC2.
 * @param {number} width - Image width.
 * @param {number} height - Image height.
 * @returns {Buffer} The segment (19 bytes).
 */
function frame(marker, width, height) {
  const payload = Buffer.alloc(15);
  payload[0] = 8;
  payload.writeUInt16BE(height, 1);
  payload.writeUInt16BE(width, 3);
  payload[5] = 3;
  return segment(marker, payload);
}

/**
 * Start Of Scan, compressed data (including a stuffed 0xFF 0x00) and End Of Image.
 * @type {Buffer}
 */
const SCAN_AND_END = hex('ff da 00 08 01 01 00 00 3f 00  12 34 ff 00 56  ff d9');

/**
 * A complete JPEG like a camera writes it: JFIF, EXIF with an orientation,
 * fake GPS text and an embedded thumbnail (with its own, smaller frame header),
 * XMP, an ICC profile, Photoshop/IPTC data, a comment, the frame header and image data.
 *
 * @param {number} orientation - EXIF orientation to store.
 * @returns {Buffer} The file.
 */
function cameraJpeg(orientation) {
  const thumbnail = Buffer.concat([hex('ff d8'), frame(0xc0, 160, 120), hex('ff d9')]);
  return Buffer.concat([
    hex('ff d8'),
    segment(0xe0, Buffer.from('JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000', 'latin1')),
    exifSegment(tiff(false, [{ tag: 0x0112, value: orientation }]), Buffer.concat([Buffer.from('GPS 49.87N 8.65E', 'latin1'), thumbnail])),
    segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\u0000<x:xmpmeta/>', 'latin1')),
    segment(0xe2, Buffer.from('ICC_PROFILE\u0000\u0001\u0001profile', 'latin1')),
    segment(0xed, Buffer.from('Photoshop 3.0\u0000IPTC', 'latin1')),
    segment(0xfe, Buffer.from('a comment', 'latin1')),
    frame(0xc0, 2048, 1536),
    SCAN_AND_END,
  ]);
}

/**
 * A PNG chunk (the CRC is not checked by the generator and left zero).
 *
 * @param {string} type - Four-letter chunk type.
 * @param {Buffer} data - Chunk data.
 * @returns {Buffer} The chunk.
 */
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}

/**
 * The PNG signature.
 * @type {Buffer}
 */
const PNG_SIGNATURE = hex('89 50 4e 47 0d 0a 1a 0a');

/**
 * A PNG header chunk.
 *
 * @param {number} width - Image width.
 * @param {number} height - Image height.
 * @returns {Buffer} The IHDR chunk.
 */
function pngHeader(width, height) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  return pngChunk('IHDR', data);
}

/**
 * A PNG with every kind of metadata chunk the generator removes.
 *
 * @returns {Buffer} The file.
 */
function metadataPng() {
  return Buffer.concat([
    PNG_SIGNATURE,
    pngHeader(300, 200),
    pngChunk('tEXt', Buffer.from('Author\u0000secret-text', 'latin1')),
    pngChunk('zTXt', Buffer.from('secret-ztxt', 'latin1')),
    pngChunk('iTXt', Buffer.from('secret-itxt', 'latin1')),
    pngChunk('eXIf', Buffer.from('secret-exif', 'latin1')),
    pngChunk('tIME', Buffer.from('secret-time', 'latin1')),
    pngChunk('IDAT', hex('01 02 03')),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * The same PNG as metadataPng() without the metadata chunks.
 *
 * @returns {Buffer} The file.
 */
function cleanPng() {
  return Buffer.concat([PNG_SIGNATURE, pngHeader(300, 200), pngChunk('IDAT', hex('01 02 03')), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * The directories this process created in the folder the tests work in
 * (sister.js). They are removed when the process ends, file by file, so that the tests leave nothing behind: one run of the unit
 * tests makes about 80 of them.
 * @type {Array<string>}
 */
const TEMPORARY_DIRECTORIES = [];

/**
 * Remove the temporary directories of this process.
 *
 * @returns {void}
 */
function removeTemporaryDirectories() {
  for (const directory of TEMPORARY_DIRECTORIES) {
    sister.removeByList(directory);
  }
}

process.on('exit', removeTemporaryDirectories);

/**
 * Create an empty temporary directory, removed when the process ends.
 *
 * @returns {string} Its path.
 */
function tempDir() {
  const directory = sister.newFolder('generator-qa-');
  TEMPORARY_DIRECTORIES.push(directory);
  return directory;
}

/**
 * Write files below a directory, creating folders as needed.
 *
 * @param {string} root - Base directory.
 * @param {Object<string, (string|Buffer)>} files - Relative path to contents.
 * @returns {void}
 */
function writeFiles(root, files) {
  for (const relative of Object.keys(files)) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, files[relative]);
  }
}

/**
 * The article template used by site tests: every placeholder on its own line.
 * @type {string}
 */
const ARTICLE_TEMPLATE = [
  '<html lang="{{lang}}"><head>',
  '<link rel="stylesheet" href="{{root}}style.css">',
  '<meta property="og:image" content="{{ogImage}}">',
  '<meta property="og:image:width" content="{{ogImageWidth}}">',
  '<meta property="og:image:height" content="{{ogImageHeight}}">',
  '<meta name="twitter:image" content="{{ogImage}}">',
  '<meta property="og:url" content="{{ogUrl}}">',
  '<meta property="og:description" content="{{caption}}">',
  '<meta name="twitter:description" content="{{caption}}">',
  '</head><body><a href="{{logoHref}}">Home</a><h1>{{title}}</h1>',
  '<p class="article-authors">{{authors}}</p>',
  '<img src="{{image}}" alt="{{title}}" class="article-hero">',
  '<p class="article-caption">{{caption}}</p>',
  '{{content}}',
  '{{footer}}</body></html>',
].join('\n');

/**
 * The index template used by site tests.
 * @type {string}
 */
const INDEX_TEMPLATE = [
  '<html lang="{{lang}}"><a href="{{logoHref}}">Home</a>',
  '<h1>{{homeTitle}}</h1><img src="{{homeImage}}">',
  '<p>{{homeParagraph1}}</p><p>{{homeParagraph2}}</p><p>{{homeParagraph3}}</p><p>{{homeParagraph4}}</p>',
  '{{categories}}',
  '{{footer}}</html>',
].join('\n');

/**
 * A copy of the public page of olivaenergy/technology (templates/index.html of
 * the branch home-split, 6 December 2026): what everyone sees without an
 * invitation, and the visible page around every encrypted page.
 * @type {string}
 */
const PUBLIC_TEMPLATE = [
  '<!DOCTYPE html>',
  '<html lang="{{lang}}">',
  '<head>',
  '    <meta charset="UTF-8">',
  '    <meta name="viewport" content="width=device-width, initial-scale=1.0">',
  '    <title>Oliva Energy</title>',
  '    <link rel="stylesheet" href="{{root}}style.css">',
  '</head>',
  '<!-- The public page at the address of the site, never encrypted (generator.yaml: index.html: public): what everyone sees',
  '     without an invitation, also around every encrypted page until the key of a recipient opens it -->',
  '<body class="welcome">',
  '    <main class="welcome-page">',
  '        <p class="welcome-notice welcome-notice-alone">This site is licensed only by invitation. Browsing this site without an invitation will break the license agreement, which may have legal consequences. Your IP address will be logged.</p>',
  '        <p class="welcome-notice welcome-notice-alone">If you believe you should be invited, contact T.&nbsp;E.&nbsp;Shaw at <a href="mailto:t.e.shaw@olivaenergy.nl">t.e.shaw@olivaenergy.nl</a></p>',
  '    </main>',
  '</body>',
  '</html>',
  '',
].join('\n');

/**
 * A copy of the welcome page of olivaenergy/technology (templates/welcome.html
 * of the branch home-split, 6 December 2026): the recipient page, made once
 * per recipient; its button leads to home.html.
 * @type {string}
 */
const WELCOME_TEMPLATE = [
  '<!DOCTYPE html>',
  '<html lang="{{lang}}">',
  '<head>',
  '    <meta charset="UTF-8">',
  '    <meta name="viewport" content="width=device-width, initial-scale=1.0">',
  '    <title>Welcome, {{name}}!</title>',
  '    <link rel="stylesheet" href="{{root}}style.css">',
  '</head>',
  '<!-- The welcome page of one recipient of generator.yaml (welcome.html: recipient): {{name}}, {{family}} and {{mail}} are the',
  '     fields of the recipient; the page is encrypted with the key of that recipient alone -->',
  '<body class="welcome">',
  '    <main class="welcome-page">',
  '        <h1 class="welcome-title">Welcome, {{name}}!</h1>',
  '        <a class="article-back" href="{{root}}home.html">Click here to continue...</a>',
  '        <p class="welcome-notice">If you are not {{name}} {{family}} w/ mail {{mail}}, please, leave now. This site is licensed only by invitation. If you are not {{name}} {{family}} and continue, you will break the license agreement, which may have legal consequences. Your IP address will be logged.</p>',
  '        <p class="welcome-notice">If you believe you should be invited, contact T.&nbsp;E.&nbsp;Shaw at <a href="mailto:t.e.shaw@olivaenergy.nl">t.e.shaw@olivaenergy.nl</a></p>',
  '    </main>',
  '</body>',
  '</html>',
  '',
].join('\n');

/**
 * Create a complete example site in a temporary directory: templates, a
 * home article, two articles in a category, a draft and a file without
 * frontmatter.
 *
 * @returns {string} The site's root directory.
 */
function makeSite() {
  const root = tempDir();
  writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': INDEX_TEMPLATE,
    'templates/article.html': ARTICLE_TEMPLATE,
    'templates/footer.html': '<footer><a href="{{root}}legal/impressum.html">Impressum</a></footer>',
    'templates/images/logo.jpg': cameraJpeg(1),
    'templates/images/nested/icon.png': metadataPng(),
    'templates/fonts/font.woff2': 'font-bytes',
    'content/home/start/start.md':
      '---\npublish: true\ncategory: Home\ntitle: Welcome\nimage: images/home.jpg\ntoc: false\n---\nFirst _one_.\n\nSecond\nline.\n\n[Doc](pdfs/x.pdf)\n\nFourth\n\nFifth is ignored',
    'content/home/start/images/home.jpg': cameraJpeg(1),
    'content/cat/b-second/b.md': '---\npublish: true\ncategory: Cat\ntitle: Second\nauthors: Ann\n---\nBody $$ text',
    'content/cat/a-first/a.md':
      '---\r\npublish: true\r\ncategory: Cat\r\ntitle: First "quoted"\r\nimage: images/p.jpg\r\ncaption: Ex "1"\r\nlang: de\r\norder: 2\r\n---\r\nHello',
    'content/cat/a-first/images/p.jpg': cameraJpeg(6),
    'content/cat/a-first/pdfs/doc.pdf': 'pdf-bytes',
    'content/cat/a-first/pdfs/scan.jpg': cameraJpeg(1),
    'content/cat/draft/d.md': '---\ncategory: Cat\ntitle: Draft\ndraft: true\n---\nNot yet',
    'content/cat/notes/n.md': 'no frontmatter here',
    'content/cat/notes/readme.txt': 'not markdown',
  });
  return root;
}

/**
 * A small image that a real browser shows: 8 by 8 yellow pixels, a PNG without metadata.
 * @type {Buffer}
 */
const EXAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGP4f8MXK2IYWhIAtGOJATyXkVwAAAAASUVORK5CYII=', 'base64');

/**
 * A logo that a real browser shows: a yellow rectangle of 40 by 20, as SVG.
 * @type {string}
 */
const EXAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><rect width="40" height="20" fill="#ffd84d"/></svg>';

/**
 * The master secret of the example encrypted site.
 * @type {string}
 */
const EXAMPLE_SECRET = 'a master secret of at least 32 characters';

/**
 * The two recipients of the example encrypted site: Ivor Jüchtern, who offered himself as the example, and a made-up second one.
 * @type {Array<Object>}
 */
const EXAMPLE_RECIPIENTS = [
  { name: 'Ivor', family: 'Jüchtern', mail: 'ij@ivorjuechtern.de', line: 6 },
  { name: 'Anna', family: 'Vermeulen', mail: 'Anna@Vermeulen.example', line: 9 },
];

/**
 * generator.yaml of the example encrypted site: the exceptions of the technology site, and the two recipients.
 * @type {string}
 */
const EXAMPLE_SETTINGS = [
  'encrypted: true',
  'exceptions:',
  '  index.html: public',
  '  welcome.html: recipient',
  'recipients:',
  '  - name: Ivor',
  '    family: Jüchtern',
  '    mail: ij@ivorjuechtern.de',
  '  - name: Anna',
  '    family: Vermeulen',
  '    mail: Anna@Vermeulen.example',
  '',
].join('\n');

/**
 * A site with the structure of olivaenergy/technology, without its
 * generator.yaml: the public page (a copy of its index.html) at the address of
 * the site, the welcome page (a copy of its welcome.html) whose button leads to
 * home.html, the home page of the recipients with an image, a logo and links to
 * the articles, and articles with photos, PDFs, a link that opens a photo, an
 * icon of the template in single quotes and a link to another site.
 *
 * @returns {string} The site's root directory.
 */
function makeTechnologySite() {
  const root = makeSite();
  writeFiles(root, {
    'templates/index.html': PUBLIC_TEMPLATE,
    'templates/welcome.html': WELCOME_TEMPLATE,
    'templates/article.html': ARTICLE_TEMPLATE.replace(
      '{{content}}',
      "<img src='{{root}}images/nested/icon.png' alt=\"\">\n<a href=\"https://other.example/\">Other</a>\n{{content}}"
    ),
    'templates/images/logo.svg': EXAMPLE_SVG,
    'content/home/home.md':
      '---\npublish: true\ncategory: Start\ntitle: Oliva Energy\nimage: images/portal.png\n---\n[Portal](cat/a-first.html)\n[Controller](cat/c-third.html)\n' +
      '<img src="images/logo.svg" alt="Oliva Energy">',
    'content/home/images/portal.png': EXAMPLE_PNG,
    'content/cat/c-third/c.md':
      '---\npublish: true\ncategory: Cat\ntitle: Third\n---\n![A photo](images/photo.png)\n[The report](pdfs/report.pdf)\n' +
      '<a href="c-third/images/photo.png">Zoom</a>\n[Top](#top)\n',
    'content/cat/c-third/images/photo.png': metadataPng(),
    'content/cat/c-third/pdfs/report.pdf': '%PDF-1.4 report',
  });
  return root;
}

module.exports = {
  ARTICLE_TEMPLATE: ARTICLE_TEMPLATE,
  EXAMPLE_PNG: EXAMPLE_PNG,
  EXAMPLE_RECIPIENTS: EXAMPLE_RECIPIENTS,
  EXAMPLE_SECRET: EXAMPLE_SECRET,
  EXAMPLE_SETTINGS: EXAMPLE_SETTINGS,
  EXAMPLE_SVG: EXAMPLE_SVG,
  INDEX_TEMPLATE: INDEX_TEMPLATE,
  PNG_SIGNATURE: PNG_SIGNATURE,
  PUBLIC_TEMPLATE: PUBLIC_TEMPLATE,
  SCAN_AND_END: SCAN_AND_END,
  WELCOME_TEMPLATE: WELCOME_TEMPLATE,
  cameraJpeg: cameraJpeg,
  cleanPng: cleanPng,
  exifSegment: exifSegment,
  frame: frame,
  hex: hex,
  makeSite: makeSite,
  makeTechnologySite: makeTechnologySite,
  metadataPng: metadataPng,
  pngChunk: pngChunk,
  pngHeader: pngHeader,
  recordingLogger: recordingLogger,
  segment: segment,
  tempDir: tempDir,
  tiff: tiff,
  writeFiles: writeFiles,
};
