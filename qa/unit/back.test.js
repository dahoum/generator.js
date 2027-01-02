'use strict';

/**
 * @file Tests for `{{back}}`, the address of the page that lists an article: the page of the `{{sections:…}}` list of
 * a two-level article, the page of the `{{dated:…}}` or `{{latest:…}}` of a dated article, and the home page for every
 * other article and for every article of a multilingual site; the first page when two pages list the same section;
 * the placeholder left unfilled outside article pages; an article template without `{{back}}`, which builds as before;
 * and an encrypted site, whose loader leaves the link as it is.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');
const browsers = require('../helpers/browser.js');
const sister = require('../helpers/sister.js');

/**
 * The address of the example sites.
 * @type {string}
 */
const ORIGIN = 'https://example.com';

/**
 * An article template with the logo link and the Back link.
 * @type {string}
 */
const ARTICLE = [
  '<html lang="{{lang}}"><body><a class="logo" href="{{logoHref}}">Home</a>',
  '<a class="article-back" href="{{back}}">&larr; Back</a>',
  '<h1>{{title}}</h1>{{content}}{{footer}}</body></html>',
].join('\n');

/**
 * The files of a single-language site: two-level articles listed on `capabilities.html` and `manual.html`, dated
 * updates listed on `home.html`, a one-level article, and a dated section that no page lists.
 * @type {Object<string, (string|Buffer)>}
 */
const FILES = {
  'templates/style.css': 'body{}',
  'templates/index.html': '<html lang="{{lang}}"><body><a href="{{logoHref}}">Home</a>\n{{categories}}\n</body></html>',
  'templates/article.html': ARTICLE,
  'templates/footer.html': '<footer>{{root}}</footer>',
  'templates/capabilities.html': '<html><body><ul>\n{{sections:capabilities/portal}}\n</ul></body></html>',
  'templates/manual.html': '<html><body><ul class="home-updates-list">\n{{sections:manual/network}}\n</ul></body></html>',
  'templates/home.html': '<html><body>\n{{latest:updates}}\n<ul class="home-updates-list">\n{{dated:updates:older}}\n</ul></body></html>',
  'content/capabilities/portal/flowchart-animation/README.md': '---\npublish: true\ntitle: Flowchart Animation\n---\nAnimated.',
  'content/manual/network/cables/README.md': '---\npublish: true\ntitle: Cables\n---\nCables.',
  'content/updates/2026/12/10/daily-update/README.md': '---\npublish: true\ntitle: Daily Update\n---\nToday.',
  'content/updates/2026/12/06/weekly-update/README.md': '---\npublish: true\ntitle: Weekly Update\n---\nThis week.',
  'content/news/2026/12/01/unlisted/README.md': '---\npublish: true\ntitle: Unlisted\n---\nNo page lists the news.',
  'content/legal/imprint/README.md': '---\npublish: true\ntitle: Imprint\n---\nImprint.',
};

/**
 * A single-language site, from FILES and more files.
 *
 * @param {Object<string, string>} extra - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, FILES);
  fixtures.writeFiles(root, extra);
  return root;
}

/**
 * Build a single-language site.
 *
 * @param {string} root - The root directory.
 * @returns {fixtures.RecordingLogger} The log of the build.
 */
function build(root) {
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: ORIGIN, logger: logger });
  return logger;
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
 * The address of the Back link of a page.
 *
 * @param {string} html - The page.
 * @returns {string} The `href` of the link of the class `article-back`.
 */
function backOf(html) {
  const match = html.match(/<a class="article-back" href="([^"]*)">/);
  assert.notStrictEqual(match, null, html);
  return match[1];
}

/**
 * The address of the logo link of a page.
 *
 * @param {string} html - The page.
 * @returns {string} The `href` of the link of the class `logo`.
 */
function logoOf(html) {
  return html.match(/<a class="logo" href="([^"]*)">/)[1];
}

/**
 * A two-level article leads back to the page of its list, a dated article to the page of its list or preview, a
 * one-level article and a dated article whose section no page lists to the home page; the build warns about nothing.
 *
 * @returns {void}
 */
function everyKindOfArticle() {
  const root = makeSite({});
  const logger = build(root);
  assert.deepStrictEqual(logger.warnings, []);
  assert.strictEqual(backOf(built(root, 'capabilities/portal/flowchart-animation.html')), '../../capabilities.html');
  assert.strictEqual(backOf(built(root, 'manual/network/cables.html')), '../../manual.html');
  assert.strictEqual(backOf(built(root, 'updates/2026/12/10/daily-update.html')), '../../../../home.html');
  // The older update is in {{dated:updates:older}}, the newest in {{latest:updates}}: both on home.html.
  assert.strictEqual(backOf(built(root, 'updates/2026/12/06/weekly-update.html')), '../../../../home.html');
  const imprint = built(root, 'legal/imprint.html');
  assert.strictEqual(backOf(imprint), '../index.html');
  assert.strictEqual(backOf(imprint), logoOf(imprint));
  const unlisted = built(root, 'news/2026/12/01/unlisted.html');
  assert.strictEqual(backOf(unlisted), '../../../../index.html');
  assert.strictEqual(backOf(unlisted), logoOf(unlisted));
}
test('{{back}}: a two-level article, a dated article, a one-level article, and a section that no page lists', everyKindOfArticle);

/**
 * A preview is in no list. Its Back link leads to the page that lists the other articles of its section, where the
 * article will stand once it is published.
 *
 * @returns {void}
 */
function previewPages() {
  const root = makeSite({
    'content/capabilities/portal/login/README.md': '---\npreview: true\ntitle: Login\n---\nLogin.',
    'content/updates/2026/12/12/next-update/README.md': '---\npreview: true\ntitle: Next Update\n---\nSoon.',
  });
  build(root);
  assert.ok(!built(root, 'capabilities.html').includes('login.html'));
  assert.strictEqual(backOf(built(root, 'capabilities/portal/login.html')), '../../capabilities.html');
  assert.strictEqual(backOf(built(root, 'updates/2026/12/12/next-update.html')), '../../../../home.html');
}
test('{{back}}: a preview leads back to the page that lists its section', previewPages);

/**
 * `{{dated:section}}` alone lists the dated articles too, also in index.html, and dated content directly under a page
 * leads back to the page that lists that dated content.
 *
 * @returns {void}
 */
function datedListAlone() {
  const root = makeSite({
    'templates/home.html': '<html><body><ul>\n{{dated:updates}}\n</ul></body></html>',
    'templates/index.html': '<html><body>{{categories}}\n<ul>\n{{dated:news}}\n</ul></body></html>',
    'templates/capabilities.html': '<html><body><ul>\n{{dated:capabilities}}\n</ul></body></html>',
    'content/capabilities/2026/12/11/portal-release/README.md': '---\npublish: true\ntitle: Portal Release\n---\nReleased.',
  });
  // Dated content directly under the page capabilities, without its sections, which {{dated:capabilities}} would refuse.
  sister.removeByList(path.join(root, 'content', 'capabilities', 'portal'));
  const logger = build(root);
  assert.deepStrictEqual(logger.warnings, []);
  assert.strictEqual(backOf(built(root, 'updates/2026/12/06/weekly-update.html')), '../../../../home.html');
  assert.strictEqual(backOf(built(root, 'news/2026/12/01/unlisted.html')), '../../../../index.html');
  assert.strictEqual(backOf(built(root, 'capabilities/2026/12/11/portal-release.html')), '../../../../capabilities.html');
}
test('{{back}}: {{dated:section}} alone lists the articles, also in index.html and for dated content under a page', datedListAlone);

/**
 * Two pages may name the same section: the Back link leads to index.html when it names the section, otherwise to the
 * first template page by file name. A list in article.html makes no page.
 *
 * @returns {void}
 */
function twoPagesListTheSameSection() {
  const root = makeSite({
    'templates/article.html': ARTICLE + '\n<ul>\n{{sections:capabilities/portal}}\n</ul>\n{{dated:updates}}',
    'templates/also-portal.html': '<html><body><ul>\n{{sections:capabilities/portal}}\n</ul>\n{{latest:updates}}</body></html>',
    'templates/zz-portal.html': '<html><body><ul>\n{{sections:capabilities/portal}}\n</ul>\n{{dated:updates}}</body></html>',
  });
  build(root);
  assert.strictEqual(backOf(built(root, 'capabilities/portal/flowchart-animation.html')), '../../also-portal.html');
  assert.strictEqual(backOf(built(root, 'updates/2026/12/10/daily-update.html')), '../../../../also-portal.html');

  fixtures.writeFiles(root, {
    'templates/index.html': '<html><body>{{categories}}\n<ul>\n{{sections:capabilities/portal}}\n</ul>\n{{latest:updates}}\n</body></html>',
  });
  build(root);
  assert.strictEqual(backOf(built(root, 'capabilities/portal/flowchart-animation.html')), '../../index.html');
  assert.strictEqual(backOf(built(root, 'updates/2026/12/10/daily-update.html')), '../../../../index.html');
  assert.strictEqual(backOf(built(root, 'manual/network/cables.html')), '../../manual.html');
}
test('{{back}}: of two pages that list the same section, index.html first, then the first by file name', twoPagesListTheSameSection);

/**
 * The pages that list, read from the templates: by section, the first page that names it.
 *
 * @returns {void}
 */
function listingPagesOfTemplates() {
  const templates = {
    index: '{{dated:news:older}}',
    article: '{{sections:article/only}}{{dated:article}}',
    footer: '{{dated:footer}}',
    pages: [
      { name: 'a.html', html: '{{sections:capabilities/portal, batteries}}{{latest:updates}}{{dated:news}}' },
      { name: 'b.html', html: '{{sections:capabilities/batteries}}{{sections:manual/network}}{{dated:updates}}' },
    ],
  };
  assert.deepStrictEqual(
    Array.from(generator.listingPagesOfTemplates(templates)),
    [
      ['dated:news', 'index.html'],
      ['sections:capabilities/portal', 'a.html'],
      ['sections:capabilities/batteries', 'a.html'],
      ['dated:updates', 'a.html'],
      ['sections:manual/network', 'b.html'],
    ]
  );
  /**
   * The section of one placeholder.
   *
   * @param {string} placeholder - The placeholder.
   * @returns {string} The section.
   */
  function sectionOf(placeholder) {
    return generator.datedSectionOfPlaceholder(Array.from(placeholder.matchAll(/{{(dated|latest):([^{}]+)}}/g))[0]);
  }
  assert.strictEqual(sectionOf('{{dated:updates}}'), 'updates');
  assert.strictEqual(sectionOf('{{dated:updates:older}}'), 'updates');
  assert.strictEqual(sectionOf('{{latest:updates}}'), 'updates');
  assert.strictEqual(sectionOf('{{latest:updates:older}}'), 'updates:older');
}
test('listingPagesOfTemplates: the first page that names a section; datedSectionOfPlaceholder', listingPagesOfTemplates);

/**
 * The page of an article: the page that lists it, or the home page.
 *
 * @returns {void}
 */
function listingPageOfArticle() {
  const settings = generator.resolveOptions({ rootDir: '/site' });
  settings.listingPages = new Map([['sections:capabilities/portal', 'capabilities.html'], ['dated:updates', 'home.html']]);
  /**
   * The page of an article.
   *
   * @param {string} file - The Markdown file below the content directory.
   * @param {string} date - The date of the article, or an empty string.
   * @returns {string} The page, relative to the build directory.
   */
  function pageOf(file, date) {
    const article = { filePath: path.join('/site/content', file), date: date };
    return path.relative('/site/public', generator.listingPageOfArticle(article, settings));
  }
  assert.strictEqual(pageOf('capabilities/portal/login/README.md', ''), 'capabilities.html');
  assert.strictEqual(pageOf('capabilities/batteries/storage/README.md', ''), 'index.html');
  assert.strictEqual(pageOf('updates/2026/12/10/daily/README.md', '2026-12-10'), 'home.html');
  assert.strictEqual(pageOf('news/2026/12/10/daily/README.md', '2026-12-10'), 'index.html');
  assert.strictEqual(pageOf('updates/info/README.md', ''), 'index.html');
  assert.strictEqual(pageOf('README.md', ''), 'index.html');
}
test('listingPageOfArticle: the page that lists the article, or the home page', listingPageOfArticle);

/**
 * `{{back}}` is filled in article pages only: in index.html and the template pages it stays, with a warning.
 *
 * @returns {void}
 */
function onlyInArticlePages() {
  const root = makeSite({
    'templates/index.html': '<html><body><a href="{{back}}">Back</a>{{categories}}</body></html>',
    'templates/manual.html': '<html><body><a href="{{back}}">Back</a><ul>\n{{sections:manual/network}}\n</ul></body></html>',
    'templates/footer.html': '<footer>{{root}}</footer>',
  });
  const logger = build(root);
  assert.ok(built(root, 'index.html').includes('<a href="{{back}}">Back</a>'));
  assert.ok(built(root, 'manual.html').includes('<a href="{{back}}">Back</a>'));
  assert.deepStrictEqual(logger.warnings, [
    'WARNING: Unfilled placeholder(s) {{back}} in index.html',
    'WARNING: Unfilled placeholder(s) {{back}} in manual.html',
  ]);
}
test('{{back}} is filled in article pages only, and stays with a warning in index.html and the template pages', onlyInArticlePages);

/**
 * `{{back}}` in the text of an article stays as written, as every placeholder of the text does.
 *
 * @returns {void}
 */
function notInTheText() {
  const root = makeSite({ 'content/legal/imprint/README.md': '---\npublish: true\ntitle: Imprint\n---\nWrite {{back}} in the template.' });
  const logger = build(root);
  assert.ok(built(root, 'legal/imprint.html').includes('<p>Write {{back}} in the template.</p>'));
  assert.deepStrictEqual(logger.warnings, ['WARNING: Unfilled placeholder(s) {{back}} in legal/imprint.html']);
}
test('{{back}} in the text of an article stays as written', notInTheText);

/**
 * An article template without `{{back}}` builds every article page as before: the pages of the old template, with the
 * Back link to home.html, are the same, byte for byte.
 *
 * @returns {void}
 */
function templateWithoutBack() {
  const oldArticle = ARTICLE.replace('href="{{back}}"', 'href="{{root}}home.html"');
  const root = makeSite({ 'templates/article.html': oldArticle });
  build(root);
  assert.strictEqual(
    built(root, 'capabilities/portal/flowchart-animation.html'),
    [
      '<html lang="en"><body><a class="logo" href="../../index.html">Home</a>',
      '<a class="article-back" href="../../home.html">&larr; Back</a>',
      '<h1>Flowchart Animation</h1><p>Animated.</p><footer>../../</footer></body></html>',
    ].join('\n')
  );
  assert.strictEqual(backOf(built(root, 'updates/2026/12/10/daily-update.html')), '../../../../home.html');
  assert.strictEqual(backOf(built(root, 'legal/imprint.html')), '../home.html');
}
test('{{back}}: an article template without it builds as before', templateWithoutBack);

/**
 * In a multilingual site, every article leads back to the home page of its language, the address of `{{logoHref}}`,
 * also a dated article that a template page lists.
 *
 * @returns {void}
 */
function multilingualSite() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html lang="{{lang}}"><body>{{languageSwitch}}{{categories}}</body></html>',
    'templates/article.html': ARTICLE.replace('{{title}}', '{{title}}{{languageSwitch}}'),
    'templates/home.html': '<html lang="{{lang}}"><body>{{languageSwitch}}<ul>\n{{dated:updates}}\n</ul></body></html>',
    'templates/texts/de.json': JSON.stringify({ languageName: 'Deutsch' }),
    'templates/texts/en.json': JSON.stringify({ languageName: 'English' }),
    'content/updates/de-neuigkeiten.md': '---\ntitle: Neuigkeiten\n---\n',
    'content/updates/en-updates.md': '---\ntitle: Updates\n---\n',
    'content/energy/de-energie.md': '---\ntitle: Energie\n---\n',
    'content/energy/en-energy.md': '---\ntitle: Energy\n---\n',
    'content/updates/2026/12/10/daily/de-taeglich.md': '---\npublish: true\ntitle: Täglich\n---\nHeute.',
    'content/updates/2026/12/10/daily/en-daily.md': '---\npublish: true\ntitle: Daily\n---\nToday.',
    'content/energy/grid/de-das-netz.md': '---\npublish: true\ntitle: Das Netz\n---\nNetz.',
    'content/energy/grid/en-the-grid.md': '---\npublish: true\ntitle: The Grid\n---\nGrid.',
  });
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: ORIGIN, logger: logger, languages: [{ code: 'de', path: '' }, { code: 'en', path: 'english' }] });
  assert.deepStrictEqual(logger.warnings, []);
  const pages = [
    ['neuigkeiten/2026/12/10/taeglich.html', '../../../../index.html'],
    ['english/updates/2026/12/10/daily.html', '../../../../index.html'],
    ['energie/das-netz.html', '../index.html'],
    ['english/energy/the-grid.html', '../index.html'],
  ];
  for (const entry of pages) {
    const html = built(root, entry[0]);
    assert.strictEqual(backOf(html), entry[1], entry[0]);
    assert.strictEqual(backOf(html), logoOf(html), entry[0]);
  }
}
test('{{back}} in a multilingual site: the home page of the language, as {{logoHref}}', multilingualSite);

/**
 * On an encrypted site, the Back link is a link to a page: the loader leaves it as it is, and fetches nothing for it.
 *
 * @returns {Promise<void>} Resolves when the checks are done.
 */
async function encryptedSite() {
  const root = fixtures.makeTechnologySite();
  fixtures.writeFiles(root, {
    'generator.yaml': fixtures.EXAMPLE_SETTINGS,
    'templates/article.html': fixtures.ARTICLE_TEMPLATE.replace('{{content}}', '<a class="article-back" href="{{back}}">&larr; Back</a>\n{{content}}'),
    'templates/updates.html': '<html><body><ul>\n{{dated:updates}}\n</ul></body></html>',
    'content/updates/2026/12/10/daily-update/README.md': '---\npublish: true\ntitle: Daily Update\n---\nToday.',
  });
  generator.generateSite({ rootDir: root, siteUrl: ORIGIN, logger: fixtures.recordingLogger(), environment: { GENERATOR_SECRET: fixtures.EXAMPLE_SECRET } });
  const page = 'updates/2026/12/10/daily-update.html';
  assert.ok(!built(root, page).includes('article-back'));
  const key = generator.recipientKey(fixtures.EXAMPLE_SECRET, fixtures.EXAMPLE_RECIPIENTS[0].mail).toString('base64url');
  const browser = browsers.createBrowser({
    url: ORIGIN + '/' + page + '#' + key,
    storage: new Map(),
    server: browsers.serveDirectory(path.join(root, 'public'), ORIGIN),
  });
  await browsers.runPage(built(root, page), browser);
  assert.strictEqual(browser.written.length, 1);
  assert.strictEqual(backOf(browser.written[0]), '../../../../updates.html');
  for (const address of browser.fetched) {
    assert.ok(!address.endsWith('updates.html'), address);
  }
}
test('{{back}} on an encrypted site: the loader leaves the link to the page as it is', encryptedSite);
