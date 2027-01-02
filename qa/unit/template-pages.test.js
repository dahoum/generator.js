'use strict';

/**
 * @file Tests for the pages of `templates/` that are built as pages (every
 * `.html` besides index.html, article.html, footer.html and the recipient
 * template), for the section as the default category of an article, and for the
 * short name of September.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');

/**
 * The home page of the example sites: the list of the updates and the table of contents.
 * @type {string}
 */
const INDEX = '<html lang="{{lang}}"><body><a href="{{logoHref}}">Home</a>\n{{categories}}\n</body></html>';

/**
 * A page of the example sites, with every placeholder that a template page gets.
 * @type {string}
 */
const CAPABILITIES = [
  '<html lang="{{lang}}"><head><link rel="stylesheet" href="{{root}}style.css"></head><body>',
  '<a href="{{logoHref}}">Home</a>',
  '<h1>Capabilities</h1>',
  '<ul>',
  '{{dated:updates}}',
  '</ul>',
  '{{categories}}',
  '{{footer}}</body></html>',
  '',
].join('\n');

/**
 * Whether a function throws an error whose message holds every given text.
 *
 * @param {() => void} action - The function to call.
 * @param {Array<string>} texts - Texts the message must hold.
 * @returns {void}
 */
function assertFails(action, texts) {
  /**
   * Check the message of the error.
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

  assert.throws(action, check);
}

/**
 * A single-language site with an undated section, a dated section and template pages.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': INDEX,
    'templates/article.html': '<html lang="{{lang}}"><body><a href="{{logoHref}}">Home</a><h1>{{title}}</h1>{{content}}{{footer}}</body></html>',
    'templates/footer.html': '<footer>Imprint {{root}}</footer>',
    'templates/capabilities.html': CAPABILITIES,
    'templates/controller.html': '<html lang="{{lang}}"><body>Controller {{root}}</body></html>',
    'content/capabilities/portal/README.md': '---\npublish: true\ntitle: Portal\n---\nThe portal.',
    'content/renewable-energy/the-grid/README.md': '---\npublish: true\ntitle: The Grid\n---\nThe grid.',
    'content/renewable-energy/storage/README.md': '---\npublish: true\ncategory: Batteries\ntitle: Storage\n---\nThe storage.',
    'content/updates/2026/09/05/weekly/README.md': '---\npublish: true\ntitle: Weekly\n---\nThis week.',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * Build a single-language site.
 *
 * @param {string} root - The root directory.
 * @returns {{logger: fixtures.RecordingLogger, result: Object}} The log and the result.
 */
function build(root) {
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger });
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

// ---------------------------------------------------------------------------
// The section is the default category
// ---------------------------------------------------------------------------

/**
 * The folder name becomes words with a capital first letter.
 *
 * @returns {void}
 */
function categoriesOfFolders() {
  assert.strictEqual(generator.categoryOfFolder('capabilities'), 'Capabilities');
  assert.strictEqual(generator.categoryOfFolder('renewable-energy'), 'Renewable Energy');
  assert.strictEqual(generator.categoryOfFolder('computer_science'), 'Computer Science');
  assert.strictEqual(generator.categoryOfFolder('a--b__c d'), 'A B C D');
  assert.strictEqual(generator.categoryOfFolder('-home-'), 'Home');
  assert.strictEqual(generator.categoryOfFolder('iPad-notes'), 'IPad Notes');
  assert.strictEqual(generator.categoryOfFolder('2026'), '2026');
  assert.strictEqual(generator.categoryOfFolder('---'), '');
  assert.strictEqual(generator.categoryOfFolder(''), '');
}
test('categoryOfFolder writes the folder name as words with capitals', categoriesOfFolders);

/**
 * The section is the first folder below the content directory, or the folder below the page folder in two-level content.
 *
 * @returns {void}
 */
function categoriesOfFiles() {
  const content = path.join('/site', 'content');
  const none = new Set();
  assert.strictEqual(generator.sectionCategory(content, path.join(content, 'renewable-energy', 'grid', 'README.md'), none), 'Renewable Energy');
  assert.strictEqual(generator.sectionCategory(content, path.join(content, 'updates', '2026', '12', '06', 'a', 'README.md'), none), 'Updates');
  assert.strictEqual(generator.sectionCategory(content, path.join(content, 'capabilities', 'README.md'), none), 'Capabilities');
  assert.strictEqual(generator.sectionCategory(content, path.join(content, 'README.md'), none), '');
  const sections = new Set([path.join(content, 'capabilities', 'portal')]);
  const portal = path.join(content, 'capabilities', 'portal', 'flowchart', 'README.md');
  assert.strictEqual(generator.sectionCategory(content, portal, sections), 'Portal');
  assert.strictEqual(generator.sectionCategory(content, portal, none), 'Capabilities');
  assert.strictEqual(generator.sectionCategory(content, path.join(content, 'capabilities', 'batteries', 'a', 'README.md'), sections), 'Capabilities');
}
test('sectionCategory is the category of the section folder of a file', categoriesOfFiles);

/**
 * The frontmatter overrides the default; without both, the file is skipped.
 *
 * @returns {void}
 */
function defaultCategory() {
  const plain = generator.parseArticleSource('---\npublish: true\ntitle: T\n---\nx', 'f.md', 'Capabilities');
  assert.strictEqual(plain.article.category, 'Capabilities');
  const own = generator.parseArticleSource('---\npublish: true\ncategory: Batteries\ntitle: T\n---\nx', 'f.md', 'Capabilities');
  assert.strictEqual(own.article.category, 'Batteries');
  const none = generator.parseArticleSource('---\npublish: true\ntitle: T\n---\nx', 'f.md', '');
  assert.strictEqual(none.article, null);
  assert.strictEqual(none.skipReason, 'missing category in frontmatter');
  const neither = generator.parseArticleSource('---\npublish: true\nauthors: A\n---\nx', 'f.md', 'Capabilities');
  assert.strictEqual(neither.skipReason, 'missing title in frontmatter');
  const both = generator.parseArticleSource('---\npublish: true\nauthors: A\n---\nx', 'f.md', '');
  assert.strictEqual(both.skipReason, 'missing category and title in frontmatter');
}
test('an article without category: takes the default; a category: overrides it', defaultCategory);

/**
 * A site without any category: in the frontmatter: the section folders give the headings.
 *
 * @returns {void}
 */
function categoriesInABuild() {
  const root = makeSite();
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, []);
  const index = built(root, 'index.html');
  assert.ok(index.includes('<section>\n<h2>Capabilities</h2>\n<p><a href="capabilities/portal.html">Portal</a></p>\n</section>\n'));
  assert.ok(index.includes('<section>\n<h2>Renewable Energy</h2>\n<p><a href="renewable-energy/the-grid.html">The Grid</a></p>\n</section>\n'));
  assert.ok(index.includes('<section>\n<h2>Batteries</h2>\n<p><a href="renewable-energy/storage.html">Storage</a></p>\n</section>\n'));
  assert.ok(index.includes('<section>\n<h2>Updates</h2>\n<p><a href="updates/2026/09/05/weekly.html">Weekly</a></p>\n</section>\n'));
}
test('a build takes the section folder as category and lets the frontmatter override it', categoriesInABuild);

/**
 * An article of the folder `home` is the home article, as the category `Home` was.
 *
 * @returns {void}
 */
function homeFolder() {
  const root = makeSite({
    'templates/index.html': '<html><h1>{{homeTitle}}</h1><p>{{homeParagraph1}}</p>{{categories}}</html>',
    'content/home/start/README.md': '---\npublish: true\ntitle: Start\ntoc: false\n---\nHello.',
  });
  build(root);
  assert.ok(built(root, 'index.html').startsWith('<html><h1>Start</h1><p>Hello.</p>'));
}
test('the folder home gives the category Home, which fills the home page', homeFolder);

/**
 * A Markdown file directly in the content directory has no section, so it needs a category: or is skipped.
 *
 * @returns {void}
 */
function fileWithoutSection() {
  const root = makeSite({ 'content/loose.md': '---\npublish: true\ntitle: Loose\n---\nNo section.' });
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, ['WARNING: Skipped 1 file(s):', '  - loose.md: missing category in frontmatter']);
}
test('a file outside every section still needs a category', fileWithoutSection);

// ---------------------------------------------------------------------------
// September
// ---------------------------------------------------------------------------

/**
 * A formatter that writes the same text for every date.
 *
 * @param {string} text - What the formatter writes.
 * @returns {Intl.DateTimeFormat} The formatter, for the tests.
 */
function formatterWriting(text) {
  /**
   * Write the text.
   *
   * @returns {string} The text.
   */
  function format() {
    return text;
  }

  return /** @type {Intl.DateTimeFormat} */ (/** @type {unknown} */ ({ format: format }));
}

/**
 * Only the names that look like Sept are shortened, to the first three letters.
 *
 * @returns {void}
 */
function septemberNames() {
  const cases = {
    Sept: 'Sep',
    'Sept.': 'Sep',
    sept: 'sep',
    'sept.': 'sep',
    SEPT: 'SEP',
    Sep: 'Sep',
    'sep.': 'sep.',
    Sepa: 'Sepa',
    Septem: 'Septem',
    'szept.': 'szept.',
    'Sept.x': 'Sept.x',
    'Sept..': 'Sept..',
    'xSept': 'xSept',
    Dec: 'Dec',
    '9月': '9月',
  };
  for (const written of Object.keys(cases)) {
    assert.strictEqual(generator.shortMonthName(formatterWriting(written), '2026-09-05'), cases[written], written);
  }
}
test('shortMonthName writes Sept, sept and sept. with three letters and keeps every other name', septemberNames);

/**
 * The real formatters: no month of any language written by the generator is "Sept" with four letters.
 *
 * @returns {void}
 */
function septemberInEveryLanguage() {
  for (const lang of ['en', 'en-GB', 'de', 'fr', 'es', 'it', 'nl', 'ro', 'et', 'lv']) {
    const name = generator.shortMonthName(generator.dateFormatter(lang, { month: 'short' }), '2026-09-05');
    assert.ok(!/^sept\.?$/i.test(name), lang + ': ' + name);
  }
  assert.strictEqual(generator.shortMonthName(generator.dateFormatter('en', { month: 'short' }), '2026-09-05'), 'Sep');
  assert.strictEqual(generator.shortMonthName(generator.dateFormatter('de', { month: 'short' }), '2026-12-06'), 'Dez');
  assert.strictEqual(generator.shortMonthName(generator.dateFormatter('en', { month: 'short' }), '2026-12-06'), 'Dec');
}
test('shortMonthName writes September without a fourth letter in the languages of the machine', septemberInEveryLanguage);

/**
 * The list of the dated articles shows Sep.
 *
 * @returns {void}
 */
function septemberInTheList() {
  const root = makeSite();
  build(root);
  assert.ok(built(root, 'capabilities.html').includes('<span class="home-update-month">Sep</span><span class="home-update-day">5</span>'));
}
test('the list of the dated articles shows September as Sep', septemberInTheList);

// ---------------------------------------------------------------------------
// Template pages
// ---------------------------------------------------------------------------

/**
 * Every other template is a page at the top of the site; the folders and the other files are not.
 *
 * @returns {void}
 */
function namesOfTemplatePages() {
  const root = makeSite({
    'templates/zeta.html': 'z',
    'templates/alpha.html': 'a',
    'templates/notes.txt': 'not a page',
    'templates/sub/nested.html': 'not at the top',
    'templates/welcome.html': 'recipient',
  });
  const templates = path.join(root, 'templates');
  assert.deepStrictEqual(generator.templatePageNames(templates, ''), ['alpha.html', 'capabilities.html', 'controller.html', 'welcome.html', 'zeta.html']);
  assert.deepStrictEqual(generator.templatePageNames(templates, 'welcome.html'), ['alpha.html', 'capabilities.html', 'controller.html', 'zeta.html']);
  const loaded = generator.loadTemplates(templates, 'welcome.html');
  const loadedNames = [];
  for (const page of loaded.pages) {
    loadedNames.push(page.name);
  }
  assert.deepStrictEqual(loadedNames, ['alpha.html', 'capabilities.html', 'controller.html', 'zeta.html']);
  assert.strictEqual(loaded.pages[0].html, 'a');
  assert.strictEqual(loaded.pages[2].html, '<html lang="{{lang}}"><body>Controller {{root}}</body></html>');
  fs.mkdirSync(path.join(templates, 'folder.html'));
  assert.strictEqual(generator.templatePageNames(templates, '').includes('folder.html'), false);
}
test('templatePageNames lists the html files besides index, article, footer and the recipient template', namesOfTemplatePages);

/**
 * The recipient template comes from generator.yaml, also for a site that is built plain.
 *
 * @returns {void}
 */
function recipientTemplates() {
  const root = makeSite();
  const settings = generator.resolveOptions({ rootDir: root });
  assert.strictEqual(generator.recipientTemplateName(settings), '');
  fs.writeFileSync(path.join(root, 'generator.yaml'), 'encrypted: false\n');
  assert.strictEqual(generator.recipientTemplateName(settings), '');
  fs.writeFileSync(path.join(root, 'generator.yaml'), fixtures.EXAMPLE_SETTINGS.replace('encrypted: true', 'encrypted: false'));
  assert.strictEqual(generator.recipientTemplateName(settings), 'welcome.html');
  fs.writeFileSync(path.join(root, 'generator.yaml'), 'encrypted: false\nunknown: 1\n');
  assertFails(
    /**
     * Read the recipient template of the invalid file.
     *
     * @returns {void}
     */
    function read() {
      generator.recipientTemplateName(settings);
    },
    ['generator.yaml, line 2']
  );
}
test('recipientTemplateName reads the recipient template of generator.yaml', recipientTemplates);

/**
 * A single-language site: every template page is built at the top, with the placeholders of the home page.
 *
 * @returns {void}
 */
function templatePagesInASite() {
  const root = makeSite({ 'templates/welcome.html': '<p>Welcome, {{name}} {{family}}</p>' });
  fs.writeFileSync(path.join(root, 'generator.yaml'), fixtures.EXAMPLE_SETTINGS.replace('encrypted: true', 'encrypted: false'));
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, []);
  assert.ok(done.logger.logs.includes('Generated 4 article(s) in ' + path.join(root, 'public') + '/'));
  assert.ok(done.logger.logs.includes('Generated 2 page(s) from templates in ' + path.join(root, 'public') + '/'));
  assert.deepStrictEqual(
    fs.readdirSync(path.join(root, 'public')).sort(),
    ['capabilities', 'capabilities.html', 'controller.html', 'index.html', 'renewable-energy', 'style.css', 'updates']
  );
  assert.strictEqual(
    built(root, 'capabilities.html'),
    [
      '<html lang="en"><head><link rel="stylesheet" href="style.css"></head><body>',
      '<a href="index.html">Home</a>',
      '<h1>Capabilities</h1>',
      '<ul>',
      '<li class="home-updates-year">2026</li>',
      '<li class="home-update"><time class="home-update-date" datetime="2026-09-05"><span class="home-update-month">Sep</span><span class="home-update-day">5</span></time>' +
        '<a class="home-update-name" href="updates/2026/09/05/weekly.html">Weekly</a></li>',
      '</ul>',
      '<section>\n<h2>Capabilities</h2>\n<p><a href="capabilities/portal.html">Portal</a></p>\n</section>\n' +
        '<section>\n<h2>Batteries</h2>\n<p><a href="renewable-energy/storage.html">Storage</a></p>\n</section>\n' +
        '<section>\n<h2>Renewable Energy</h2>\n<p><a href="renewable-energy/the-grid.html">The Grid</a></p>\n</section>\n' +
        '<section>\n<h2>Updates</h2>\n<p><a href="updates/2026/09/05/weekly.html">Weekly</a></p>\n</section>\n',
      '<footer>Imprint </footer></body></html>',
      '',
    ].join('\n')
  );
  assert.strictEqual(built(root, 'controller.html'), '<html lang="en"><body>Controller </body></html>');
}
test('every template page is built at the top of the site; the recipient template is not', templatePagesInASite);

/**
 * The page has the table of contents of the home page, whose rule it shares.
 *
 * @returns {void}
 */
function tableOfContentsOnAPage() {
  const root = makeSite();
  build(root);
  const index = built(root, 'index.html');
  const toc = index.slice(index.indexOf('<section>'), index.lastIndexOf('</section>\n') + '</section>\n'.length);
  assert.ok(toc.length > 100);
  assert.ok(built(root, 'capabilities.html').includes(toc));
}
test('a template page has the table of contents', tableOfContentsOnAPage);

/**
 * `defaultLang` is the language of the template pages of a single-language site, and a template page without a plain build leaves nothing unfilled.
 *
 * @returns {void}
 */
function languageOfTemplatePages() {
  const root = makeSite();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger(), defaultLang: 'de' });
  assert.ok(built(root, 'controller.html').startsWith('<html lang="de">'));
}
test('a template page of a single-language site has the default language', languageOfTemplatePages);

/**
 * A placeholder left over in a template page is a warning that names the page.
 *
 * @returns {void}
 */
function leftoverInATemplatePage() {
  const root = makeSite({ 'templates/capabilities.html': '<p>{{nothing}}</p>' });
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, ['WARNING: Unfilled placeholder(s) {{nothing}} in capabilities.html']);
}
test('a placeholder left over in a template page is reported', leftoverInATemplatePage);

/**
 * A site without template pages builds as before, and logs nothing about them.
 *
 * @returns {void}
 */
function withoutTemplatePages() {
  const root = makeSite();
  fs.unlinkSync(path.join(root, 'templates', 'capabilities.html'));
  fs.unlinkSync(path.join(root, 'templates', 'controller.html'));
  const done = build(root);
  assert.strictEqual(done.logger.logs.join('\n').includes('from templates'), false);
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'capabilities.html')), false);
}
test('a site without template pages logs nothing about them', withoutTemplatePages);

// ---------------------------------------------------------------------------
// Multilingual sites
// ---------------------------------------------------------------------------

/**
 * German at the top level, English under /english/.
 * @type {Array<{code: string, path: string}>}
 */
const LANGUAGES = [
  { code: 'de', path: '' },
  { code: 'en', path: 'english' },
];

/**
 * A bilingual site with template pages.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeBilingualSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html lang="{{lang}}"><head>{{alternateLinks}}{{languageRedirect}}</head><body>{{languageSwitch}}<a href="{{logoHref}}">Ij</a>{{categories}}</body></html>',
    'templates/article.html': '<html lang="{{lang}}"><body>{{languageSwitch}}<h1>{{title}}</h1>{{content}}{{footer}}</body></html>',
    'templates/footer.html': '<footer>{{text.imprint}} <a href="{{link:energy/grid}}">{{text.grid}}</a></footer>',
    'templates/capabilities.html': [
      '<html lang="{{lang}}"><head>{{alternateLinks}}{{languageRedirect}}<link rel="stylesheet" href="{{root}}style.css"></head>',
      '<body>{{languageSwitch}}<a href="{{logoHref}}">Ij</a><h1>{{text.capabilities}}</h1>',
      '{{dated:updates}}',
      '{{categories}}',
      '{{footer}}</body></html>',
    ].join('\n'),
    'templates/texts/de.json': JSON.stringify({ capabilities: 'Fähigkeiten', imprint: 'Impressum', grid: 'Das Netz', languageName: 'Deutsch' }),
    'templates/texts/en.json': JSON.stringify({ capabilities: 'Capabilities', imprint: 'Imprint', grid: 'The Grid', languageName: 'English' }),
    'content/energy/de-energie.md': '---\npublish: true\ntitle: Energie\n---\n',
    'content/energy/en-energy.md': '---\npublish: true\ntitle: Energy\n---\n',
    'content/energy/grid/de-das-netz.md': '---\npublish: true\ntitle: Das Netz\n---\nDE',
    'content/energy/grid/en-the-grid.md': '---\npublish: true\ntitle: The Grid\n---\nEN',
    'content/updates/de-neues.md': '---\npublish: true\ntitle: Neues\n---\n',
    'content/updates/en-updates.md': '---\npublish: true\ntitle: Updates\n---\n',
    'content/updates/2026/09/05/weekly/de-woche.md': '---\npublish: true\ntitle: Woche\n---\nDE',
    'content/updates/2026/09/05/weekly/en-week.md': '---\npublish: true\ntitle: Week\n---\nEN',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * A template page of a bilingual site is built once per language, with the placeholders of the page of a language.
 *
 * @returns {void}
 */
function bilingualTemplatePages() {
  const root = makeBilingualSite();
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, languages: LANGUAGES });
  assert.deepStrictEqual(logger.warnings, []);
  assert.ok(logger.logs.includes('Generated 2 page(s) from templates in ' + path.join(root, 'public') + '/'));
  const german = built(root, 'capabilities.html');
  assert.strictEqual(
    german,
    [
      '<html lang="de"><head><link rel="alternate" hreflang="de" href="https://example.com/capabilities.html">',
      '<link rel="alternate" hreflang="en" href="https://example.com/english/capabilities.html"><link rel="stylesheet" href="style.css"></head>',
      '<body><nav class="language-switch"><span aria-current="page">Deutsch</span><a href="english/capabilities.html" hreflang="en" lang="en">English</a></nav>' +
        '<a href="index.html">Ij</a><h1>Fähigkeiten</h1>',
      '<li class="home-updates-year">2026</li>',
      '<li class="home-update"><time class="home-update-date" datetime="2026-09-05"><span class="home-update-month">Sep</span><span class="home-update-day">5</span></time>' +
        '<a class="home-update-name" href="neues/2026/09/05/woche.html">Woche</a></li>',
      '<section>\n<h2>Energie</h2>\n<p><a href="energie/das-netz.html">Das Netz</a></p>\n</section>\n<section>\n<h2>Neues</h2>\n' +
        '<p><a href="neues/2026/09/05/woche.html">Woche</a></p>\n</section>\n',
      '<footer>Impressum <a href="energie/das-netz.html">Das Netz</a></footer></body></html>',
    ].join('\n')
  );
  const english = built(root, 'english/capabilities.html');
  assert.ok(english.startsWith('<html lang="en"><head><link rel="alternate" hreflang="de" href="https://example.com/capabilities.html">'));
  assert.ok(english.includes('<link rel="stylesheet" href="../style.css">'));
  assert.ok(english.includes('<nav class="language-switch"><a href="../capabilities.html" hreflang="de" lang="de">Deutsch</a><span aria-current="page">English</span></nav><a href="index.html">Ij</a><h1>Capabilities</h1>'));
  assert.ok(english.includes('href="updates/2026/09/05/week.html">Week</a>'));
  assert.ok(english.includes('<h2>Energy</h2>\n<p><a href="energy/the-grid.html">The Grid</a></p>'));
  assert.ok(english.endsWith('<footer>Imprint <a href="energy/the-grid.html">The Grid</a></footer></body></html>'));
  assert.strictEqual(english.includes('x-default'), false);
  assert.strictEqual(german.includes('<script>'), false);
}
test('a template page of a multilingual site is built in every language', bilingualTemplatePages);

/**
 * The page of the unknown addresses is written by the generator, so a template of that name stops the build before the build directory is touched.
 *
 * @returns {void}
 */
function notFoundTemplate() {
  const root = makeBilingualSite({ 'templates/404.html': '<p>mine</p>', 'public/keep.txt': 'kept' });
  const logger = fixtures.recordingLogger();
  assertFails(
    /**
     * Build the site.
     *
     * @returns {void}
     */
    function run() {
      generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, languages: LANGUAGES });
    },
    ['The template 404.html cannot be a page of a multilingual site', 'Rename the template.']
  );
  assert.strictEqual(fs.readFileSync(path.join(root, 'public', 'keep.txt'), 'utf8'), 'kept');
  const single = makeSite({ 'templates/404.html': '<p>mine</p>' });
  build(single);
  assert.strictEqual(built(single, '404.html'), '<p>mine</p>');
}
test('404.html as a template is refused in a multilingual site and built in a single-language site', notFoundTemplate);

/**
 * The recipient template is no page of a multilingual site either.
 *
 * @returns {void}
 */
function recipientTemplateInABilingualSite() {
  const root = makeBilingualSite({ 'templates/welcome.html': '<p>{{name}}</p>' });
  fs.writeFileSync(path.join(root, 'generator.yaml'), fixtures.EXAMPLE_SETTINGS.replace('encrypted: true', 'encrypted: false'));
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger(), languages: LANGUAGES });
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'welcome.html')), false);
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'english', 'welcome.html')), false);
}
test('the recipient template is no page of a multilingual site', recipientTemplateInABilingualSite);

// ---------------------------------------------------------------------------
// Encrypted sites
// ---------------------------------------------------------------------------

/**
 * On an encrypted site, a template page is encrypted like every other page, unless generator.yaml makes it an exception.
 *
 * @returns {void}
 */
function encryptedTemplatePages() {
  const root = makeSite({
    'templates/index.html': '<html><head></head><body>Public</body></html>',
    'templates/welcome.html': '<html><head></head><body>Welcome, {{name}}</body></html>',
    'templates/controller.html': '<html><head></head><body>Controller secret</body></html>',
    'templates/capabilities.html': '<html><head></head><body>Capabilities secret</body></html>',
    'generator.yaml': fixtures.EXAMPLE_SETTINGS,
  });
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, environment: { GENERATOR_SECRET: fixtures.EXAMPLE_SECRET } });
  assert.deepStrictEqual(logger.warnings, []);
  for (const name of ['capabilities.html', 'controller.html']) {
    const page = built(root, name);
    assert.ok(page.includes('<meta name="robots" content="noindex">'), name);
    assert.strictEqual(page.includes('secret'), false, name);
  }
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'welcome.html')), false);
  assert.ok(built(root, 'index.html').includes('Public'));

  const open = makeSite({
    'templates/index.html': '<html><head></head><body>Public</body></html>',
    'templates/welcome.html': '<html><head></head><body>Welcome, {{name}}</body></html>',
    'templates/controller.html': '<html><head></head><body>Controller open</body></html>',
    'generator.yaml': fixtures.EXAMPLE_SETTINGS.replace('index.html: public', 'controller.html: public'),
  });
  generator.generateSite({ rootDir: open, siteUrl: 'https://example.com', logger: fixtures.recordingLogger(), environment: { GENERATOR_SECRET: fixtures.EXAMPLE_SECRET } });
  assert.ok(built(open, 'controller.html').includes('Controller open'));
  assert.ok(built(open, 'controller.html').includes('Welcome') === false);
  assert.ok(built(open, 'index.html').includes('<meta name="robots" content="noindex">'));
  assert.strictEqual(built(open, 'index.html').includes('Public'), false);
}
test('a template page of an encrypted site is encrypted', encryptedTemplatePages);
