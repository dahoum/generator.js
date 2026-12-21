'use strict';

/**
 * @file Tests for `{{latest:section}}`, the preview of the newest dated article of a section, and for
 * `{{dated:section:older}}`, the list without it, in single-language and in multilingual sites.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');
const sister = require('../helpers/sister.js');

/**
 * The languages of the multilingual site.
 * @type {Array<{code: string, path: string}>}
 */
const LANGUAGES = [
  { code: 'de', path: '' },
  { code: 'en', path: 'english' },
];

/**
 * An article template that shows the preview and the lists.
 * @type {string}
 */
const ARTICLE = '<html lang="{{lang}}"><body><h1>{{title}}</h1>{{content}}\n{{latest:updates}}\n<ul>{{dated:updates:older}}</ul></body></html>';

/**
 * Build a single-language site.
 *
 * @param {string} root - The root directory.
 * @returns {{logger: Object, result: Object}} The log and the result.
 */
function build(root) {
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger });
  return { logger: logger, result: result };
}

/**
 * Build a multilingual site.
 *
 * @param {string} root - The root directory.
 * @returns {{logger: Object, result: Object}} The log and the result.
 */
function buildBilingual(root) {
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, languages: LANGUAGES });
  return { logger: logger, result: result };
}

/**
 * Read a file of a built site.
 *
 * @param {string} root - Site root.
 * @param {string} relative - Path inside the build directory, with forward slashes.
 * @returns {string} File contents.
 */
function built(root, relative) {
  return fs.readFileSync(path.join(root, 'public', relative), 'utf8');
}

/**
 * Whether building throws an error whose message holds every given text.
 *
 * @param {(root: string) => *} action - The build.
 * @param {string} root - Site root.
 * @param {Array<string>} texts - Texts the message must hold.
 * @returns {void}
 */
function assertBuildFails(action, root, texts) {
  /**
   * Run the build.
   *
   * @returns {void}
   */
  function run() {
    action(root);
  }

  /**
   * Check the message.
   *
   * @param {Error} error - The error.
   * @returns {boolean} True when the message holds every text.
   */
  function check(error) {
    for (const text of texts) {
      assert.ok(error.message.includes(text), error.message + ' lacks ' + text);
    }
    return true;
  }

  assert.throws(run, check);
}

/**
 * A single-language site with dated updates.
 *
 * @param {Object<string, (string|Buffer)>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html><body>\n{{latest:updates}}\n<ul>\n{{dated:updates:older}}\n</ul>\n<ol>\n{{dated:updates}}\n</ol></body></html>',
    'templates/article.html': ARTICLE,
    'templates/archive.html': '<html><body>{{latest:updates}}</body></html>',
    'content/updates/2026/12/06/weekly-update/README.md':
      '---\npublish: true\ntitle: Weekly Update\ncaption: A "controller" & more\nimage: images/p.jpg\n---\n## Heading\n\n![x](images/p.jpg)\n\n* item\n\nThis **week** we [shipped](https://example.com) `code` <b>and</b> A & B < C.[^1]\nSecond line.\n\n[^1]: A note.',
    'content/updates/2026/12/06/weekly-update/images/p.jpg': fixtures.cameraJpeg(1),
    'content/updates/2026/12/05/earlier/README.md': '---\npublish: true\ntitle: Earlier\n---\nEarlier text.',
    'content/updates/2025/09/30/old/README.md': '---\npublish: true\ntitle: Old\n---\nOld text.',
    'content/updates/2026/12/07/draft/README.md': '---\ntitle: Draft\ndraft: true\n---\nNot yet.',
    'content/updates/2026/12/08/note/note.md': 'a note without frontmatter',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * The text of an article as the intro of its preview: the first paragraph, without Markdown.
 *
 * @returns {void}
 */
function introText() {
  assert.strictEqual(generator.introOfBody('This **week** we [shipped](https://example.com) `code` it.\nSecond line.'), 'This week we shipped code it.');
  assert.strictEqual(generator.introOfBody('A <b>bold</b> claim.[^note] See https://example.com/a now.'), 'A bold claim. See https://example.com/a now.');
  assert.strictEqual(generator.introOfBody('Reference[^1] and *emphasis* and _more_.\n\n[^1]: Note.'), 'Reference and emphasis and more.');
  assert.strictEqual(generator.introOfBody('  Spaces   inside \t here  '), 'Spaces inside here');
  assert.strictEqual(generator.introOfBody('Windows\r\nlines'), 'Windows');
  assert.strictEqual(generator.introOfBody('A < B & C'), 'A < B & C');
}
test('introOfBody gives the first paragraph as plain text', introText);

/**
 * Lines that are no paragraph of the page are skipped: blank lines, headings, list items, images and footnote definitions.
 *
 * @returns {void}
 */
function introSkips() {
  assert.strictEqual(generator.introOfBody('\n\n# One\n###### Six\n- dash\n* star\n1. one\n12) twelve\n![a](b.jpg)\n[^n]: Note.\nText.'), 'Text.');
  assert.strictEqual(generator.introOfBody('#hashtag is text'), '#hashtag is text');
  assert.strictEqual(generator.introOfBody('####### seven'), '####### seven');
  assert.strictEqual(generator.introOfBody('-dash is text'), '-dash is text');
  assert.strictEqual(generator.introOfBody('*star is text*'), 'star is text');
  assert.strictEqual(generator.introOfBody('2026 was a year'), '2026 was a year');
  assert.strictEqual(generator.introOfBody('1.5 liters'), '1.5 liters');
  assert.strictEqual(generator.introOfBody('![a](b.jpg) with text'), '!a with text');
  assert.strictEqual(generator.introOfBody('![a](b.jpg)\n![c](d.jpg) after'), '!c after');
  assert.strictEqual(generator.introOfBody('[^n] text'), 'text');
  assert.strictEqual(generator.introOfBody(''), '');
  assert.strictEqual(generator.introOfBody('# Only\n\n- a\n\n![a](b.jpg)'), '');
}
test('introOfBody skips what the page does not show as a paragraph', introSkips);

/**
 * The preview of the newest article, the list of the older ones and the full list, in the home page.
 *
 * @returns {void}
 */
function singleLanguagePage() {
  const root = makeSite();
  const done = build(root);
  assert.deepStrictEqual(done.logger.errors, []);
  const home = built(root, 'index.html');
  assert.strictEqual(home, [
    '<html><body>',
    '<a class="update-preview" href="updates/2026/12/06/weekly-update.html">',
    '<span class="home-update update-preview-header"><time class="home-update-date" datetime="2026-12-06"><span class="home-update-month">Dec</span><span class="home-update-day">6</span></time><span class="home-update-name update-preview-name">Weekly Update</span></span>',
    '<img class="update-preview-image" src="updates/2026/12/06/weekly-update/images/p.jpg" alt="A &quot;controller&quot; &amp; more">',
    '<span class="update-preview-intro">This week we shipped code and A &amp; B &lt; C.&nbsp;<span class="update-preview-more">&rarr;</span></span>',
    '</a>',
    '<ul>',
    '<li class="home-updates-year">2026</li>',
    '<li class="home-update"><time class="home-update-date" datetime="2026-12-05"><span class="home-update-month">Dec</span><span class="home-update-day">5</span></time><a class="home-update-name" href="updates/2026/12/05/earlier.html">Earlier</a></li>',
    '<li class="home-updates-year">2025</li>',
    '<li class="home-update"><time class="home-update-date" datetime="2025-09-30"><span class="home-update-month">Sep</span><span class="home-update-day">30</span></time><a class="home-update-name" href="updates/2025/09/30/old.html">Old</a></li>',
    '</ul>',
    '<ol>',
    '<li class="home-updates-year">2026</li>',
    '<li class="home-update"><time class="home-update-date" datetime="2026-12-06"><span class="home-update-month">Dec</span><span class="home-update-day">6</span></time><a class="home-update-name" href="updates/2026/12/06/weekly-update.html">Weekly Update</a></li>',
    '<li class="home-update"><time class="home-update-date" datetime="2026-12-05"><span class="home-update-month">Dec</span><span class="home-update-day">5</span></time><a class="home-update-name" href="updates/2026/12/05/earlier.html">Earlier</a></li>',
    '<li class="home-updates-year">2025</li>',
    '<li class="home-update"><time class="home-update-date" datetime="2025-09-30"><span class="home-update-month">Sep</span><span class="home-update-day">30</span></time><a class="home-update-name" href="updates/2025/09/30/old.html">Old</a></li>',
    '</ol></body></html>',
  ].join('\n'));
}
test('{{latest:updates}} shows the newest dated article, {{dated:updates:older}} the others', singleLanguagePage);

/**
 * The preview in an article and in a template page links relative to that page.
 *
 * @returns {void}
 */
function otherTemplates() {
  const root = makeSite();
  build(root);
  const article = built(root, 'updates/2025/09/30/old.html');
  assert.ok(article.includes('<a class="update-preview" href="../../../2026/12/06/weekly-update.html">'));
  assert.ok(article.includes('<img class="update-preview-image" src="../../../2026/12/06/weekly-update/images/p.jpg" alt="A &quot;controller&quot; &amp; more">'));
  assert.ok(article.includes('<a class="home-update-name" href="../../../2026/12/05/earlier.html">Earlier</a>'));
  assert.strictEqual(article.includes('{{'), false);
  const page = built(root, 'archive.html');
  assert.ok(page.startsWith('<html><body><a class="update-preview" href="updates/2026/12/06/weekly-update.html">'));
}
test('{{latest:section}} is filled in articles and template pages, with links relative to the page', otherTemplates);

/**
 * Without an image no image element is written; the alt text is the caption, or the title when there is none;
 * an article without text gives a preview with the arrow only.
 *
 * @returns {void}
 */
function imageAndIntro() {
  const root = makeSite({
    'content/updates/2026/12/09/plain/README.md': '---\npublish: true\ntitle: Plain\n---\n# Only a heading',
    'content/updates/2026/12/10/pic/README.md': '---\npublish: true\ntitle: Pic <1>\nimage: images/q.png\n---\nPicture.',
    'content/updates/2026/12/10/pic/images/q.png': fixtures.cleanPng(),
  });
  build(root);
  const plain = built(root, 'updates/2025/09/30/old.html');
  assert.ok(plain.includes('<a class="update-preview" href="../../../2026/12/10/pic.html">'));
  assert.ok(plain.includes('<img class="update-preview-image" src="../../../2026/12/10/pic/images/q.png" alt="Pic &lt;1&gt;">'));
  assert.ok(plain.includes('<span class="update-preview-intro">Picture.&nbsp;<span class="update-preview-more">&rarr;</span></span>'));
  sister.removeByList(path.join(root, 'content', 'updates', '2026', '12', '10'));
  build(root);
  const without = built(root, 'archive.html');
  assert.strictEqual(without, [
    '<html><body><a class="update-preview" href="updates/2026/12/09/plain.html">',
    '<span class="home-update update-preview-header"><time class="home-update-date" datetime="2026-12-09"><span class="home-update-month">Dec</span><span class="home-update-day">9</span></time><span class="home-update-name update-preview-name">Plain</span></span>',
    '<span class="update-preview-intro"><span class="update-preview-more">&rarr;</span></span>',
    '</a></body></html>',
  ].join('\n'));
}
test('the preview has no image element without an image, and takes the alt text from the caption or the title', imageAndIntro);

/**
 * The newest article is the newest date; on the same day the file name decides, as in the list.
 *
 * @returns {void}
 */
function sameDay() {
  const root = makeSite({
    'content/updates/2026/12/06/zeta/README.md': '---\npublish: true\ntitle: Zeta\n---\nZeta text.',
  });
  build(root);
  assert.ok(built(root, 'archive.html').includes('href="updates/2026/12/06/weekly-update.html"'));
  assert.strictEqual(built(root, 'index.html').includes('Zeta</a>'), true);
}
test('{{latest:section}} takes the first of the list: on the same day the file name decides', sameDay);

/**
 * A section without dated articles gives an empty preview and an empty older list.
 *
 * @returns {void}
 */
function emptySection() {
  const root = makeSite({
    'templates/index.html': '[{{latest:empty}}][{{dated:empty:older}}]',
    'content/empty/.keep': '',
  });
  build(root);
  assert.strictEqual(built(root, 'index.html'), '[][]');
}
test('a section without dated articles gives an empty preview and an empty older list', emptySection);

/**
 * A section with one article: the older list is empty.
 *
 * @returns {void}
 */
function oneArticle() {
  const root = makeSite({
    'templates/index.html': '[{{dated:one:older}}]',
    'content/one/2026/01/01/a/README.md': '---\npublish: true\ntitle: A\n---\nText.',
  });
  build(root);
  assert.strictEqual(built(root, 'index.html'), '[]');
}
test('the older list of a section with one article is empty', oneArticle);

/**
 * A name that is no section, undated content and a wrong ending stop the build, name the template, and leave the build directory untouched.
 *
 * @returns {void}
 */
function errors() {
  const unknown = makeSite({ 'templates/index.html': '{{latest:news}}', 'public/keep.txt': 'kept' });
  assertBuildFails(build, unknown, ['The list news expects dated content; content/news/ is not a section of the site. It is named in templates/index.html.']);
  assert.strictEqual(built(unknown, 'keep.txt'), 'kept');
  const older = makeSite({ 'templates/archive.html': '{{dated:news:older}}', 'public/keep.txt': 'kept' });
  assertBuildFails(build, older, ['The list news expects dated content', 'templates/archive.html']);
  assert.strictEqual(built(older, 'keep.txt'), 'kept');
  const undated = makeSite({
    'content/updates/hardware/README.md': '---\npublish: true\ntitle: Hardware\n---\nBoards.',
    'public/keep.txt': 'kept',
  });
  assertBuildFails(build, undated, ['The list updates expects dated content; content/updates/hardware/ is undated. It is named in templates/index.html.']);
  assert.strictEqual(built(undated, 'keep.txt'), 'kept');
  const wrongEnding = makeSite({ 'templates/index.html': '{{latest:updates:older}}', 'public/keep.txt': 'kept' });
  assertBuildFails(build, wrongEnding, ['The list updates:older expects dated content; content/updates:older/ is not a section']);
  assert.strictEqual(built(wrongEnding, 'keep.txt'), 'kept');
}
test('a preview of an unknown or undated section stops the build before the build directory is touched, and names the template', errors);

/**
 * The preview in the text of an article is filled as `{{dated:section}}` is; a section that does not exist stops the build there.
 *
 * @returns {void}
 */
function inArticleText() {
  const root = makeSite({
    'content/updates/2025/09/30/old/README.md': '---\npublish: true\ntitle: Old\n---\nSee {{latest:news}}.',
  });
  assertBuildFails(build, root, ['The list news expects dated content; content/news/ is not a section of the site.']);
}
test('a preview in the text of an article names an unknown section when it is filled', inArticleText);

/**
 * The preview functions work on the entries of the build settings.
 *
 * @returns {void}
 */
function previewFunction() {
  const settings = {
    contentDir: '/site/content',
    templatesDir: '/site/templates',
    dated: new Map([['updates', { undated: [], entries: [
      { date: '2026-12-06', title: 'En', file: '/b/english/updates/en.html', lang: 'en', image: '', caption: '', intro: 'Hi' },
      { date: '2026-12-05', title: 'De', file: '/b/updates/de.html', lang: 'de', image: '/b/media/p.jpg', caption: '', intro: 'Hallo' },
    ] }]]),
  };
  const german = generator.latestPreviewHtml('updates', '/b/index.html', 'de', settings);
  assert.ok(german.includes('href="updates/de.html"'));
  assert.ok(german.includes('<img class="update-preview-image" src="media/p.jpg" alt="De">'));
  const english = generator.latestPreviewHtml('updates', '/b/english/index.html', 'en', settings);
  assert.ok(english.includes('href="updates/en.html"'));
  assert.strictEqual(english.includes('<img'), false);
  assert.strictEqual(generator.latestPreviewHtml('updates', '/b/fr/index.html', 'fr', settings), '');
}
test('latestPreviewHtml takes the newest entry of the language of the page', previewFunction);

// ---------------------------------------------------------------------------
// Multilingual
// ---------------------------------------------------------------------------

/**
 * A bilingual site with dated updates.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeBilingualSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html lang="{{lang}}"><body>\n{{latest:updates}}\n<ul>\n{{dated:updates:older}}\n</ul></body></html>',
    'templates/article.html': ARTICLE,
    'templates/texts/de.json': '{}',
    'templates/texts/en.json': '{}',
    'content/updates/de-neuigkeiten.md': '---\npublish: true\ntitle: Neuigkeiten\n---\n',
    'content/updates/en-news.md': '---\npublish: true\ntitle: News\n---\n',
    'content/updates/2026/12/06/weekly-update/de-wochenupdate.md': '---\npublish: true\ntitle: Wochenupdate\nimage: images/p.jpg\ncaption: Ein Bild\n---\nDiese Woche.',
    'content/updates/2026/12/06/weekly-update/en-weekly-update.md': '---\npublish: true\ntitle: Weekly Update\nimage: images/p.jpg\n---\nThis week.',
    'content/updates/2026/12/06/weekly-update/images/p.jpg': fixtures.cameraJpeg(1),
    'content/updates/2026/11/04/old/de-aelter.md': '---\npublish: true\ntitle: Älter\n---\nVorher.',
    'content/updates/2026/12/07/only-english/en-only.md': '---\npublish: true\ntitle: Only English\n---\nEnglish text.',
    'content/home/de-start.md': '---\npublish: true\ntitle: Start\n---\n',
    'content/home/en-start.md': '---\npublish: true\ntitle: Start\n---\n',
    'content/home/start/de-start.md': '---\npublish: true\ntitle: Start\nhome: true\n---\nHallo',
    'content/home/start/en-start.md': '---\npublish: true\ntitle: Start\nhome: true\n---\nHello',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * Every language gets the newest article of its own language, with its title, alt text, intro and month names; the
 * images are those of the media folder; the older list holds the other articles of the language.
 *
 * @returns {void}
 */
function multilingualPages() {
  const root = makeBilingualSite();
  buildBilingual(root);
  const german = built(root, 'index.html');
  assert.strictEqual(german, [
    '<html lang="de"><body>',
    '<a class="update-preview" href="neuigkeiten/2026/12/06/wochenupdate.html">',
    '<span class="home-update update-preview-header"><time class="home-update-date" datetime="2026-12-06"><span class="home-update-month">Dez</span><span class="home-update-day">6</span></time><span class="home-update-name update-preview-name">Wochenupdate</span></span>',
    '<img class="update-preview-image" src="media/updates/2026/12/06/weekly-update/images/p.jpg" alt="Ein Bild">',
    '<span class="update-preview-intro">Diese Woche.&nbsp;<span class="update-preview-more">&rarr;</span></span>',
    '</a>',
    '<ul>',
    '<li class="home-updates-year">2026</li>',
    '<li class="home-update"><time class="home-update-date" datetime="2026-11-04"><span class="home-update-month">Nov</span><span class="home-update-day">4</span></time><a class="home-update-name" href="neuigkeiten/2026/11/04/aelter.html">Älter</a></li>',
    '</ul></body></html>',
  ].join('\n'));
  const english = built(root, 'english/index.html');
  assert.ok(english.includes('<a class="update-preview" href="news/2026/12/07/only.html">'));
  assert.ok(english.includes('<span class="home-update-name update-preview-name">Only English</span>'));
  assert.strictEqual(english.includes('<img'), false);
  assert.ok(english.includes('Weekly Update</a>'));
  assert.strictEqual(english.includes('Älter'), false);
  const page = built(root, 'neuigkeiten/2026/12/06/wochenupdate.html');
  assert.ok(page.includes('<img class="update-preview-image" src="../../../../media/updates/2026/12/06/weekly-update/images/p.jpg" alt="Ein Bild">'));
  assert.ok(page.includes('<a class="update-preview" href="wochenupdate.html">'));
}
test('multilingual: the preview is the newest article of the language of the page', multilingualPages);

/**
 * A language without dated articles in the section gets an empty preview; a template naming no section stops the build
 * before the build directory is touched.
 *
 * @returns {void}
 */
function multilingualEmptyAndErrors() {
  const root = makeBilingualSite({
    'templates/index.html': '[{{latest:updates}}]',
    'templates/article.html': '{{title}}',
  });
  sister.removeByList(path.join(root, 'content', 'updates', '2026', '12', '06'));
  sister.removeByList(path.join(root, 'content', 'updates', '2026', '12', '07'));
  fs.writeFileSync(path.join(root, 'content', 'updates', '2026', '11', '04', 'old', 'de-aelter.md'), '---\npublish: true\ntitle: Älter\n---\nVorher.');
  buildBilingual(root);
  assert.ok(built(root, 'index.html').includes('Älter'));
  assert.strictEqual(built(root, 'english/index.html'), '[]');
  const unknown = makeBilingualSite({ 'templates/index.html': '{{latest:news}}', 'public/keep.txt': 'kept' });
  assertBuildFails(buildBilingual, unknown, ['The list news expects dated content; content/news/ is not a section of the site.', 'templates/index.html']);
  assert.strictEqual(built(unknown, 'keep.txt'), 'kept');
  const undated = makeBilingualSite({ 'content/updates/hardware/de-platinen.md': '---\npublish: true\ntitle: Platinen\n---\n', 'public/keep.txt': 'kept' });
  assertBuildFails(buildBilingual, undated, ['The list updates expects dated content; content/updates/hardware/ is undated.', 'templates/index.html']);
  assert.strictEqual(built(undated, 'keep.txt'), 'kept');
}
test('multilingual: a language without articles gets an empty preview; errors stop the build before it starts', multilingualEmptyAndErrors);
