'use strict';

/**
 * @file End-to-end tests of encrypted sites. An example site with the
 * structure of olivaenergy/technology (a public index.html, a welcome page per
 * recipient, a home page for the recipients) is built twice, plain and
 * encrypted. Every page of the encrypted site is then opened in a simulated
 * browser, with the loader script written into the page: the invitation link
 * shows the welcome page of the recipient, every encrypted page shows the
 * plain page with the same images and PDFs, and a visitor without a key sees
 * the public page. No name, family name, mail address, key or secret may
 * appear in the published site or in the log.
 */

const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');
const browsers = require('../helpers/browser.js');

/**
 * The address of the example site.
 * @type {string}
 */
const ORIGIN = 'https://example.com';

/**
 * The master secret of the example site.
 * @type {string}
 */
const SECRET = fixtures.EXAMPLE_SECRET;

/**
 * The two recipients of the example site.
 * @type {Array<Object>}
 */
const RECIPIENTS = fixtures.EXAMPLE_RECIPIENTS;

/**
 * generator.yaml of the example site: the exceptions of the technology site, and two recipients.
 * @type {string}
 */
const SETTINGS = fixtures.EXAMPLE_SETTINGS;

/**
 * The content types of the simulated server, which the blobs of decrypted files carry.
 * @type {Object<string, string>}
 */
const TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.pdf': 'application/pdf', '.svg': 'image/svg+xml' };

/**
 * The attributes the loader looks at.
 * @type {RegExp}
 */
const REFERENCE = /(\s(?:src|href)\s*=\s*)("[^"]*"|'[^']*')/gi;

/**
 * The link of a recipient to a page.
 *
 * @param {string} secret - The master secret.
 * @param {Object} recipient - The recipient.
 * @returns {string} The fragment of the link, `#` and the key in base64url.
 */
function keyHash(secret, recipient) {
  return '#' + generator.recipientKey(secret, recipient.mail).toString('base64url');
}

/**
 * The site with the structure of olivaenergy/technology, from the fixtures.
 *
 * @returns {string} The site's root directory.
 */
function makeTechnologySite() {
  return fixtures.makeTechnologySite();
}

/**
 * A bilingual site: German at the top, English under english/, each with a public home page, and images and a PDF.
 *
 * @returns {string} The site's root directory.
 */
function makeBilingualSite() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html':
      '<html lang="{{lang}}"><head>{{alternateLinks}}<link rel="stylesheet" href="{{root}}style.css"></head>' +
      '<body>{{languageSwitch}}<h1>{{text.invitation}}</h1>{{footer}}</body></html>',
    'templates/article.html':
      '<html lang="{{lang}}"><head>{{alternateLinks}}<link rel="stylesheet" href="{{root}}style.css"></head>' +
      '<body>{{languageSwitch}}<a href="{{logoHref}}"><img src="{{root}}images/logo.svg"></a>\n<img src="{{image}}">\n{{content}}{{footer}}</body></html>',
    'templates/welcome.html': fixtures.WELCOME_TEMPLATE,
    'templates/footer.html': '<footer><a href="{{link:legal/privacy}}">{{text.privacy}}</a></footer>',
    'templates/images/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'templates/fonts/font.woff2': 'font-bytes',
    'templates/texts/de.json': JSON.stringify({ invitation: 'Nur auf Einladung', privacy: 'Datenschutz', languageName: 'Deutsch' }),
    'templates/texts/en.json': JSON.stringify({ invitation: 'By invitation only', privacy: 'Privacy', languageName: 'English' }),
    'content/energy/de-energie.md': '---\npublish: true\ntitle: Energie\n---\n',
    'content/energy/en-energy.md': '---\npublish: true\ntitle: Energy\n---\n',
    'content/energy/grid/de-das-netz.md': '---\npublish: true\ntitle: Das Netz\nimage: images/p.jpg\n---\nSiehe [PDF](pdfs/a.pdf).',
    'content/energy/grid/en-the-grid.md': '---\npublish: true\ntitle: The Grid\nimage: images/p.jpg\n---\nSee [PDF](pdfs/a.pdf).\n![Kunde X](images/p.jpg)',
    'content/energy/grid/images/p.jpg': fixtures.cameraJpeg(6),
    'content/energy/grid/pdfs/a.pdf': '%PDF a',
    'content/legal/de-recht.md': '---\npublish: true\ntitle: Recht\n---\n',
    'content/legal/en-legal.md': '---\npublish: true\ntitle: Legal\n---\n',
    'content/legal/privacy/de-datenschutz.md': '---\npublish: true\ntitle: Datenschutz\ntoc: false\n---\nDE',
    'content/legal/privacy/en-privacy.md': '---\npublish: true\ntitle: Privacy\ntoc: false\n---\nEN',
  });
  return root;
}

/**
 * Read every file below a directory.
 *
 * @param {string} directory - The directory.
 * @returns {Map<string, Buffer>} Contents per path relative to the directory, with forward slashes, sorted.
 */
function readTree(directory) {
  const files = new Map();

  /**
   * Visit one directory.
   *
   * @param {string} folder - The directory.
   * @returns {void}
   */
  function visit(folder) {
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.join(folder, name);
      if (fs.statSync(file).isDirectory()) {
        visit(file);
      } else {
        files.set(path.relative(directory, file).split(path.sep).join('/'), fs.readFileSync(file));
      }
    }
  }

  visit(directory);
  return files;
}

/**
 * @typedef {Object} TwoBuilds
 * @property {string} plain - Build directory of the plain site.
 * @property {string} encrypted - Build directory of the encrypted site.
 * @property {string} root - Root directory of the encrypted site, with its generator.yaml.
 * @property {Object} logger - The recording logger of the encrypted build.
 * @property {Object} options - The options of the encrypted build, without the logger.
 * @property {Array<string>} publicPages - The public pages, relative to the build directory, the one at the top first.
 * @property {string} lang - The language of the site.
 */

/**
 * Build the same site plain and encrypted.
 *
 * @param {() => string} makeRoot - Creates the site and returns its root directory.
 * @param {(Array<Object>|undefined)} languages - The languages option, or undefined for one language.
 * @param {Array<string>} publicPages - The public pages the build makes, the one at the top first.
 * @returns {TwoBuilds} Both builds.
 */
function buildTwice(makeRoot, languages, publicPages) {
  const plainRoot = makeRoot();
  // The same settings with the encryption off: the welcome page stays a template, in both builds.
  fs.writeFileSync(path.join(plainRoot, 'generator.yaml'), SETTINGS.replace('encrypted: true', 'encrypted: false'));
  generator.generateSite({ rootDir: plainRoot, siteUrl: ORIGIN, logger: fixtures.recordingLogger(), languages: languages });
  const root = makeRoot();
  fs.writeFileSync(path.join(root, 'generator.yaml'), SETTINGS);
  const logger = fixtures.recordingLogger();
  const options = { rootDir: root, siteUrl: ORIGIN, languages: languages, environment: { GENERATOR_SECRET: SECRET } };
  generator.generateSite(Object.assign({ logger: logger }, options));
  let lang = 'en';
  if (languages !== undefined) {
    lang = languages[0].code;
  }
  return {
    plain: path.join(plainRoot, 'public'),
    encrypted: path.join(root, 'public'),
    root: root,
    logger: logger,
    options: options,
    publicPages: publicPages,
    lang: lang,
  };
}

/**
 * Open a page of the encrypted site in a simulated browser: the loader in the page runs.
 *
 * @param {string} encryptedDir - Build directory of the encrypted site.
 * @param {string} address - The page, relative to the site, maybe with a fragment; an empty string for the address of the site.
 * @param {Map<string, string>} storage - The localStorage of the browser, shared by its tabs.
 * @param {number} [now] - The moment of the clock; without it, the moment of the simulated browser.
 * @returns {Promise<Object>} The simulated browser, after the loader is done.
 */
async function openPage(encryptedDir, address, storage, now) {
  const browser = browsers.createBrowser({
    url: ORIGIN + '/' + address,
    storage: storage,
    server: browsers.serveDirectory(encryptedDir, ORIGIN),
    now: now,
  });
  let file = address.split('#')[0];
  if (file === '') {
    file = 'index.html';
  }
  await browsers.runPage(fs.readFileSync(path.join(encryptedDir, file), 'utf8'), browser);
  return browser;
}

/**
 * Whether a file of the build stays plain in an encrypted site.
 *
 * @param {string} relative - Path relative to the build directory, with forward slashes.
 * @returns {boolean} True for style.css and the fonts.
 */
function staysPlain(relative) {
  return relative === 'style.css' || relative.startsWith('fonts/');
}

/**
 * Whether a reference points at a file of the site that is published encrypted:
 * a file of the plain build on the same site that is no page and does not stay plain.
 *
 * @param {URL} target - The address the reference points at.
 * @param {string} targetPath - The path of the address, relative to the site, decoded.
 * @param {string} file - The file of the plain build at that path.
 * @returns {boolean} True when the loader must show the file from a blob.
 */
function pointsAtEncryptedFile(target, targetPath, file) {
  return target.origin === ORIGIN && !/(\.html|\/)$/.test(target.pathname) && !staysPlain(targetPath) &&
    fs.existsSync(file) && fs.statSync(file).isFile();
}

/**
 * The values of the src and href attributes of a page, in order.
 *
 * @param {string} html - The page.
 * @returns {Array<string>} The values, without quotes.
 */
function referencesOf(html) {
  const values = [];
  for (const match of html.matchAll(REFERENCE)) {
    values.push(match[2].slice(1, -1));
  }
  return values;
}

/**
 * A page without its loader script: what the page shows without a key.
 *
 * @param {string} page - A page with the loader.
 * @returns {string} The page, with the script element and its line end taken out.
 */
function withoutScript(page) {
  return page.slice(0, page.indexOf('<script>\n')) + page.slice(page.indexOf('\n</script>') + '\n</script>\n'.length);
}

/**
 * The public page whose look an encrypted page has: the public page of its folder, or of the nearest folder above it.
 *
 * @param {string} relative - The encrypted page, relative to the build directory.
 * @param {Array<string>} publicPages - The public pages, relative to the build directory.
 * @returns {string} The public page, relative to the build directory.
 */
function publicPageOf(relative, publicPages) {
  let folder = path.posix.dirname(relative);
  for (;;) {
    for (const publicPage of publicPages) {
      if (path.posix.dirname(publicPage) === folder) {
        return publicPage;
      }
    }
    folder = path.posix.dirname(folder);
  }
}

/**
 * The page the loader wrote is the plain page, except that every reference to
 * an encrypted file of the site points at a blob with the plain file.
 *
 * @param {Object} browser - The simulated browser, after the loader is done.
 * @param {string} plainDir - Build directory of the plain site.
 * @param {string} relative - The page, relative to the build directory.
 * @returns {Promise<number>} The number of references that point at a blob.
 */
async function assertShowsPlainPage(browser, plainDir, relative) {
  assert.deepStrictEqual(browser.documentCalls, ['open', 'write', 'close'], relative);
  assert.deepStrictEqual(browser.hiddenChanges, [true, true, false], relative);
  const plain = fs.readFileSync(path.join(plainDir, relative), 'utf8');
  const written = browser.written[0];
  const originals = referencesOf(plain);
  const shown = referencesOf(written);
  assert.strictEqual(shown.length, originals.length, relative);
  let blobs = 0;
  for (let index = 0; index < originals.length; index += 1) {
    const target = new URL(originals[index], ORIGIN + '/' + relative);
    const targetPath = decodeURIComponent(target.pathname).slice(1);
    const file = path.join(plainDir, targetPath);
    if (pointsAtEncryptedFile(target, targetPath, file)) {
      const blob = browser.blobs.get(shown[index]);
      assert.ok(blob !== undefined, relative + ': ' + originals[index]);
      assert.deepStrictEqual(Buffer.from(await blob.arrayBuffer()), fs.readFileSync(file), relative + ': ' + originals[index]);
      assert.strictEqual(blob.type, TYPES[path.extname(file)], relative + ': ' + originals[index]);
      blobs += 1;
    } else {
      assert.strictEqual(shown[index], originals[index], relative);
    }
  }
  let position = 0;

  /**
   * Put the original reference back in place of what the loader wrote.
   *
   * @param {string} match - The attribute as written.
   * @param {string} prefix - The space, the name and `=`.
   * @param {string} quoted - The written value with its quotes.
   * @returns {string} The attribute with the original value.
   */
  function restore(match, prefix, quoted) {
    const original = prefix + quoted[0] + originals[position] + quoted[0];
    position += 1;
    return original;
  }

  assert.strictEqual(written.replace(REFERENCE, restore), plain, relative);
  return blobs;
}

/**
 * The content key of a build, from the envelope of a recipient on the public page.
 *
 * @param {string} encryptedDir - Build directory of the encrypted site.
 * @param {Object} recipient - The recipient.
 * @returns {Buffer} The content key.
 */
function contentKeyOf(encryptedDir, recipient) {
  const page = fs.readFileSync(path.join(encryptedDir, 'index.html'), 'utf8');
  const call = 'return loadEncryptedPage(window, ';
  const data = JSON.parse(page.slice(page.indexOf(call) + call.length, page.indexOf(');\n})();\n</script>')));
  const key = generator.recipientKey(SECRET, recipient.mail);
  const envelope = Buffer.from(data.envelopes[generator.envelopeId(key)], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, envelope.subarray(0, 12));
  decipher.setAuthTag(envelope.subarray(44));
  return Buffer.concat([decipher.update(envelope.subarray(12, 44)), decipher.final()]);
}

/**
 * Check an encrypted build against the plain build: the same files; the public
 * pages, style.css and fonts/ plain; the invitation shows the welcome page of
 * the recipient; with the key, every encrypted page shows the plain page; a
 * visitor without a key sees the public page everywhere; every other file
 * decrypts to the plain file; nothing names a recipient.
 *
 * @param {TwoBuilds} builds - Both builds.
 * @returns {Promise<number>} The number of references that the pages show from blobs.
 */
async function assertEncryptedSite(builds) {
  const plainFiles = readTree(builds.plain);
  const encryptedFiles = readTree(builds.encrypted);
  assert.deepStrictEqual(Array.from(encryptedFiles.keys()), Array.from(plainFiles.keys()));

  // The invitation of Ivor Jüchtern: the address of the site shows the welcome page of Ivor Jüchtern, ü included; the key leaves the address bar.
  const storage = new Map();
  const invitation = await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[0]), storage);
  assert.deepStrictEqual(invitation.written, [generator.recipientPage(fixtures.WELCOME_TEMPLATE, RECIPIENTS[0], builds.lang)]);
  assert.ok(invitation.written[0].includes('<h1 class="welcome-title">Welcome, Ivor!</h1>'));
  assert.ok(invitation.written[0].includes('If you are not Ivor Jüchtern w/ mail ij@ivorjuechtern.de, please, leave now.'));
  assert.strictEqual(invitation.written[0].includes('J\u00c3\u00bcchtern'), false);
  // Jüchtern, with its ü intact: in the comment of the template and twice in the notice.
  assert.strictEqual(invitation.written[0].split('Jüchtern').length, 4);
  assert.deepStrictEqual(invitation.replacedStates, [[null, '', '/']]);
  assert.deepStrictEqual(Array.from(storage), [['generator.js key', String(browsers.NOW) + ' ' + generator.recipientKey(SECRET, RECIPIENTS[0].mail).toString('base64url')]]);

  // With the key kept in the browser, every encrypted page, each opened in a new tab, shows the plain page; without a
  // key, the public page stays.
  let blobs = 0;
  for (const entry of plainFiles) {
    if (!entry[0].endsWith('.html') || builds.publicPages.includes(entry[0])) {
      continue;
    }
    blobs += await assertShowsPlainPage(await openPage(builds.encrypted, entry[0], storage), builds.plain, entry[0]);
    const stranger = await openPage(builds.encrypted, entry[0], new Map());
    assert.deepStrictEqual(stranger.documentCalls, [], entry[0]);
    assert.deepStrictEqual(stranger.hiddenChanges, [], entry[0]);
    const visible = withoutScript(encryptedFiles.get(entry[0]).toString())
      .replace(/\n<base href="(?:\.\.\/)+">/, '')
      .replace('\n<meta name="robots" content="noindex">', '');
    assert.strictEqual(visible, plainFiles.get(publicPageOf(entry[0], builds.publicPages)).toString(), entry[0]);
  }

  // The public pages: the one at the top holds the loader and the welcome pages, the others are as built.
  assert.strictEqual(withoutScript(encryptedFiles.get(builds.publicPages[0]).toString()), plainFiles.get(builds.publicPages[0]).toString());
  for (const publicPage of builds.publicPages.slice(1)) {
    assert.deepStrictEqual(encryptedFiles.get(publicPage), plainFiles.get(publicPage), publicPage);
  }
  const stranger = await openPage(builds.encrypted, '', new Map());
  assert.deepStrictEqual(stranger.documentCalls, []);

  const contentKey = contentKeyOf(builds.encrypted, RECIPIENTS[1]);
  const secrets = [SECRET];
  for (const recipient of RECIPIENTS) {
    const key = generator.recipientKey(SECRET, recipient.mail);
    secrets.push(recipient.name, recipient.family, recipient.mail, recipient.mail.toLowerCase(), key.toString('base64url'), key.toString('hex'), key.toString('base64'));
  }
  for (const entry of encryptedFiles) {
    const plain = plainFiles.get(entry[0]);
    if (staysPlain(entry[0])) {
      assert.deepStrictEqual(entry[1], plain, entry[0]);
    } else if (!entry[0].endsWith('.html')) {
      const decipher = crypto.createDecipheriv('aes-256-gcm', contentKey, entry[1].subarray(0, 12));
      decipher.setAuthTag(entry[1].subarray(entry[1].length - 16));
      assert.deepStrictEqual(Buffer.concat([decipher.update(entry[1].subarray(12, entry[1].length - 16)), decipher.final()]), plain, entry[0]);
    }
    for (const secret of secrets) {
      assert.strictEqual(entry[1].includes(Buffer.from(secret)), false, entry[0] + ' holds ' + secret);
    }
  }
  const log = builds.logger.logs.concat(builds.logger.warnings, builds.logger.errors).join('\n');
  for (const secret of secrets) {
    assert.strictEqual(log.includes(secret), false, 'the log holds ' + secret);
  }
  return blobs;
}

/**
 * The site of olivaenergy/technology: invitation, welcome page, home page, articles; and the public page without a key.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function technologySite() {
  const builds = buildTwice(makeTechnologySite, undefined, ['index.html']);
  assert.ok(builds.logger.logs.includes('Encrypted 5 page(s) and 10 other file(s) for 2 recipient(s); 1 public page(s), style.css and fonts/ stay plain.'));
  // home.html: its image, the logo and the icon of the template; First and the old home article: the hero image and
  // the icon; Second: the icon; Third: the icon, the photo (shown and linked) and the report.
  assert.strictEqual(await assertEncryptedSite(builds), 12);

  // The button of the welcome page leads to home.html, which opens with the key kept in the browser.
  const storage = new Map();
  const welcome = await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[0]), storage);
  assert.deepStrictEqual(referencesOf(welcome.written[0]), ['style.css', 'home.html', 'mailto:t.e.shaw@olivaenergy.nl']);
  const home = await openPage(builds.encrypted, 'home.html', storage);
  await assertShowsPlainPage(home, builds.plain, 'home.html');
  assert.ok(home.written[0].includes('<a href="cat/a-first.html">Portal</a>'));

  // Ctrl+click on Portal opens the article in a new tab: a new window of the same browser, which has the key too.
  const newTab = await openPage(builds.encrypted, 'cat/a-first.html', storage);
  await assertShowsPlainPage(newTab, builds.plain, 'cat/a-first.html');
  for (const tab of [welcome, home, newTab]) {
    assert.deepStrictEqual(Array.from(tab.sessionStorage), []);
  }
}
test('simulator: the technology site shows the welcome page, then the home page and every article, also in a new tab', technologySite);

/**
 * The technology site with a dated article, in a section of its own, with a photo, a PDF and the list of the dated articles.
 *
 * @returns {string} The site's root directory.
 */
function makeDatedTechnologySite() {
  const root = makeTechnologySite();
  const template = fs.readFileSync(path.join(root, 'templates', 'article.html'), 'utf8');
  fixtures.writeFiles(root, {
    'templates/article.html': template.replace('{{content}}', '<time datetime="{{dateIso}}">{{date}}</time>\n{{content}}\n<ul>{{dated:updates}}</ul>'),
    'content/updates/2026/12/06/weekly-update/README.md':
      '---\npublish: true\ncategory: Updates\ntitle: Weekly Update\nupdated: 2026-12-08\n---\n![A photo](images/photo.png)\n[The report](pdfs/report.pdf)\n',
    'content/updates/2026/12/06/weekly-update/images/photo.png': fixtures.metadataPng(),
    'content/updates/2026/12/06/weekly-update/pdfs/report.pdf': '%PDF-1.4 weekly',
    'content/updates/2026/11/04/weekly-update/README.md': '---\npublish: true\ncategory: Updates\ntitle: Older Update\n---\nBefore.\n',
  });
  return root;
}

/**
 * Dated pages are encrypted like every other page: with the key, the page shows as built, with its list, photo and PDF.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function datedSite() {
  const builds = buildTwice(makeDatedTechnologySite, undefined, ['index.html']);
  assert.ok(await assertEncryptedSite(builds) > 12);
  const page = fs.readFileSync(path.join(builds.plain, 'updates', '2026', '12', '06', 'weekly-update.html'), 'utf8');
  assert.ok(page.includes('<time datetime="2026-12-06">6 December 2026</time>'));
  assert.ok(page.includes('href="weekly-update.html">Weekly Update</a>'));
  const storage = new Map();
  await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[0]), storage);
  const opened = await openPage(builds.encrypted, 'updates/2026/12/06/weekly-update.html', storage);
  await assertShowsPlainPage(opened, builds.plain, 'updates/2026/12/06/weekly-update.html');
  assert.ok(fs.readFileSync(path.join(builds.encrypted, 'updates', '2026', '12', '06', 'weekly-update.html'), 'utf8').includes('<base href="../../../../">'));
  assert.strictEqual(fs.readFileSync(path.join(builds.encrypted, 'updates', '2026', '12', '06', 'weekly-update.html'), 'utf8').includes('Weekly Update'), false);
}
test('simulator: dated pages are encrypted like every other page', datedSite);

/**
 * A bilingual site with a dated article, encrypted.
 *
 * @returns {string} The site's root directory.
 */
function makeDatedBilingualSite() {
  const root = makeBilingualSite();
  const template = fs.readFileSync(path.join(root, 'templates', 'article.html'), 'utf8');
  fixtures.writeFiles(root, {
    'templates/article.html': template.replace('{{content}}', '{{content}}<time datetime="{{dateIso}}">{{date}}</time><ul>{{dated:news}}</ul>'),
    'content/news/de-neuigkeiten.md': '---\npublish: true\ntitle: Neuigkeiten\n---\n',
    'content/news/en-news.md': '---\npublish: true\ntitle: News\n---\n',
    'content/news/2026/12/06/weekly/de-woche.md': '---\npublish: true\ntitle: Woche\nimage: images/p.jpg\n---\nDiese Woche. [PDF](pdfs/a.pdf)',
    'content/news/2026/12/06/weekly/en-week.md': '---\npublish: true\ntitle: Week\nimage: images/p.jpg\n---\nThis week. [PDF](pdfs/a.pdf)',
    'content/news/2026/12/06/weekly/images/p.jpg': fixtures.cameraJpeg(6),
    'content/news/2026/12/06/weekly/pdfs/a.pdf': '%PDF week',
  });
  return root;
}

/**
 * Dated pages of a bilingual site are encrypted, in every language.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function datedBilingualSite() {
  const languages = [{ code: 'de', path: '' }, { code: 'en', path: 'english' }];
  const builds = buildTwice(makeDatedBilingualSite, languages, ['index.html', 'english/index.html']);
  assert.ok(await assertEncryptedSite(builds) > 5);
  const english = fs.readFileSync(path.join(builds.plain, 'english', 'news', '2026', '12', '06', 'week.html'), 'utf8');
  assert.ok(english.includes('<time datetime="2026-12-06">6 December 2026</time>'));
  const german = fs.readFileSync(path.join(builds.plain, 'neuigkeiten', '2026', '12', '06', 'woche.html'), 'utf8');
  assert.ok(german.includes('<time datetime="2026-12-06">6. Dezember 2026</time>'));
}
test('simulator: dated pages of a bilingual site are encrypted in every language', datedBilingualSite);

/**
 * Each recipient sees their own welcome page; a key kept in the browser shows it again on the public page; a link to a page opens the page directly.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function welcomePagesAndLinks() {
  const builds = buildTwice(makeTechnologySite, undefined, ['index.html']);
  const anna = await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[1]), new Map());
  assert.deepStrictEqual(anna.written, [generator.recipientPage(fixtures.WELCOME_TEMPLATE, RECIPIENTS[1], 'en')]);
  assert.ok(anna.written[0].includes('If you are not Anna Vermeulen w/ mail Anna@Vermeulen.example, please, leave now.'));

  const kept = new Map([['generator.js key', String(browsers.NOW) + ' ' + generator.recipientKey(SECRET, RECIPIENTS[0].mail).toString('base64url')]]);
  const again = await openPage(builds.encrypted, 'index.html', kept);
  assert.deepStrictEqual(again.written, [generator.recipientPage(fixtures.WELCOME_TEMPLATE, RECIPIENTS[0], 'en')]);

  // The newsletter: a link to home.html opens the home page directly, without the welcome page.
  const storage = new Map();
  const newsletter = await openPage(builds.encrypted, 'home.html' + keyHash(SECRET, RECIPIENTS[1]), storage);
  await assertShowsPlainPage(newsletter, builds.plain, 'home.html');
  assert.deepStrictEqual(newsletter.replacedStates, [[null, '', '/home.html']]);
  assert.strictEqual(storage.size, 1);
  const links = generator.recipientLinks(builds.options, 'home.html');
  assert.strictEqual(links[1].link, ORIGIN + '/home.html' + keyHash(SECRET, RECIPIENTS[1]));
}
test('simulator: each recipient has a welcome page of their own, and links to pages skip it', welcomePagesAndLinks);

/**
 * A bilingual site, with its 404 page: the public home page of each language around its pages.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function bilingualSite() {
  const languages = [{ code: 'de', path: '' }, { code: 'en', path: 'english' }];
  const builds = buildTwice(makeBilingualSite, languages, ['index.html', 'english/index.html']);
  assert.ok(builds.logger.logs.includes('Encrypted 5 page(s) and 3 other file(s) for 2 recipient(s); 2 public page(s), style.css and fonts/ stay plain.'));
  assert.ok(await assertEncryptedSite(builds) > 5);
  const english = fs.readFileSync(path.join(builds.encrypted, 'english', 'energy', 'the-grid.html'), 'utf8');
  assert.ok(english.startsWith('<html lang="en"><head>\n<base href="../">\n<meta name="robots" content="noindex">'));
}
test('simulator: an encrypted bilingual site shows every page, image and PDF with a key', bilingualSite);

/**
 * A link keeps working from build to build; removing the recipient or changing the secret closes it.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function linksAcrossBuilds() {
  const builds = buildTwice(makeTechnologySite, undefined, ['index.html']);
  const ivor = 'home.html' + keyHash(SECRET, RECIPIENTS[0]);
  const anna = 'home.html' + keyHash(SECRET, RECIPIENTS[1]);
  assert.deepStrictEqual((await openPage(builds.encrypted, anna, new Map())).documentCalls, ['open', 'write', 'close']);

  fs.writeFileSync(path.join(builds.root, 'generator.yaml'), SETTINGS.split('  - name: Anna')[0]);
  generator.generateSite(Object.assign({ logger: fixtures.recordingLogger() }, builds.options));
  assert.deepStrictEqual((await openPage(builds.encrypted, ivor, new Map())).documentCalls, ['open', 'write', 'close']);
  assert.deepStrictEqual((await openPage(builds.encrypted, anna, new Map())).hiddenChanges, [true, false]);
  assert.deepStrictEqual((await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[1]), new Map())).documentCalls, []);

  const otherSecret = 'another master secret, also 32 characters or more';
  generator.generateSite(Object.assign({}, builds.options, { logger: fixtures.recordingLogger(), environment: { GENERATOR_SECRET: otherSecret } }));
  assert.deepStrictEqual((await openPage(builds.encrypted, ivor, new Map())).hiddenChanges, [true, false]);
  assert.deepStrictEqual(
    (await openPage(builds.encrypted, 'home.html' + keyHash(otherSecret, RECIPIENTS[0]), new Map())).documentCalls,
    ['open', 'write', 'close']
  );
}
test('simulator: links survive a rebuild; a removed recipient or a new secret closes them', linksAcrossBuilds);

/**
 * The browser keeps the key for 30 days from the moment the link was opened; reading pages does not extend them,
 * and opening the link again starts them again. The link itself does not expire.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function keyKeptForThirtyDays() {
  const builds = buildTwice(makeTechnologySite, undefined, ['index.html']);
  const day = 24 * 60 * 60 * 1000;
  const opened = browsers.NOW;
  const storage = new Map();
  await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[0]), storage, opened);
  await assertShowsPlainPage(await openPage(builds.encrypted, 'home.html', storage, opened + 20 * day), builds.plain, 'home.html');
  await assertShowsPlainPage(await openPage(builds.encrypted, 'home.html', storage, opened + 30 * day), builds.plain, 'home.html');

  const expired = await openPage(builds.encrypted, 'home.html', storage, opened + 30 * day + 1);
  assert.deepStrictEqual(expired.documentCalls, []);
  assert.deepStrictEqual(expired.hiddenChanges, []);
  assert.deepStrictEqual(Array.from(storage), []);
  assert.deepStrictEqual((await openPage(builds.encrypted, 'index.html', storage, opened + 31 * day)).documentCalls, []);

  // The link opens the site again, after any time, and the 30 days start again.
  const again = await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[0]), storage, opened + 400 * day);
  assert.deepStrictEqual(again.written, [generator.recipientPage(fixtures.WELCOME_TEMPLATE, RECIPIENTS[0], 'en')]);
  await assertShowsPlainPage(await openPage(builds.encrypted, 'home.html', storage, opened + 429 * day), builds.plain, 'home.html');
  assert.deepStrictEqual((await openPage(builds.encrypted, 'home.html', storage, opened + 431 * day)).documentCalls, []);
}
test('simulator: the browser forgets the key 30 days after the link was opened; the link opens the site again', keyKeptForThirtyDays);

/**
 * The invitation opened from a mail app in the tab that shows the public page already: the browser only changes the
 * fragment, the page loads again, and the welcome page shows at once. A second link, of another recipient, opened in
 * the tab of the welcome page, loads the page again too; an anchor does not.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function invitationInAnOpenTab() {
  const builds = buildTwice(makeTechnologySite, undefined, ['index.html']);
  const storage = new Map();
  const publicPage = await openPage(builds.encrypted, '', storage);
  assert.deepStrictEqual(publicPage.documentCalls, []);
  publicPage.changeFragment(keyHash(SECRET, RECIPIENTS[0]));
  assert.strictEqual(publicPage.reloads, 1);

  // Loaded again, at the address with the key: the welcome page of the recipient.
  const welcome = await openPage(builds.encrypted, keyHash(SECRET, RECIPIENTS[0]), storage);
  assert.deepStrictEqual(welcome.written, [generator.recipientPage(fixtures.WELCOME_TEMPLATE, RECIPIENTS[0], 'en')]);
  welcome.changeFragment('#top');
  assert.strictEqual(welcome.reloads, 0);
  welcome.changeFragment(keyHash(SECRET, RECIPIENTS[1]));
  assert.strictEqual(welcome.reloads, 1);

  // An encrypted page open without a key: the link to it loads it again.
  const article = await openPage(builds.encrypted, 'cat/a-first.html', new Map());
  assert.deepStrictEqual(article.documentCalls, []);
  article.changeFragment(keyHash(SECRET, RECIPIENTS[1]));
  assert.strictEqual(article.reloads, 1);
}
test('simulator: a link opened in the tab that shows its address already loads the page again, and the welcome page shows', invitationInAnOpenTab);

/**
 * Without exceptions, every page is encrypted inside an empty page, and the invitation opens index.html directly.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function siteWithoutExceptions() {
  const root = fixtures.makeSite();
  fs.writeFileSync(path.join(root, 'generator.yaml'), 'encrypted: true\nrecipients:\n  - name: Ivor\n    family: Jüchtern\n    mail: ij@ivorjuechtern.de\n');
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: ORIGIN, logger: logger, environment: { GENERATOR_SECRET: SECRET } });
  assert.ok(logger.logs.includes('Encrypted 4 page(s) and 6 other file(s) for 1 recipient(s); 0 public page(s), style.css and fonts/ stay plain.'));
  const encryptedDir = path.join(root, 'public');
  const index = fs.readFileSync(path.join(encryptedDir, 'index.html'), 'utf8');
  assert.strictEqual(
    withoutScript(index),
    '<!DOCTYPE html>\n<html>\n<head>\n<meta name="robots" content="noindex">\n<meta charset="UTF-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n</head>\n<body>\n</body>\n</html>\n'
  );
  const browser = await openPage(encryptedDir, keyHash(SECRET, RECIPIENTS[0]), new Map());
  assert.deepStrictEqual(browser.documentCalls, ['open', 'write', 'close']);
  assert.ok(browser.written[0].includes('<h1>Welcome</h1>'));
}
test('simulator: without exceptions every page is encrypted, inside an empty page', siteWithoutExceptions);
