'use strict';

/**
 * @file Tests for two-level content, `content/<page>/<section>/<article>/<file>.md`,
 * and for the list `{{sections:<page>/<section>,<section>,…}}` of the templates:
 * how a section folder is told from an article folder, the address, the default
 * category and the assets of such an article, the markup of the list, the errors
 * that stop the build before the build directory is touched, and the refusal in a
 * multilingual site.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');
const sister = require('../helpers/sister.js');

/**
 * The names of the page folders.
 *
 * @param {Array<{name: string}>} pages - The page folders.
 * @returns {Array<string>} The names.
 */
function pageNames(pages) {
  const names = [];
  for (const page of pages) {
    names.push(page.name);
  }
  return names;
}

/**
 * A page that lists two sections and shows the table of contents.
 * @type {string}
 */
const CAPABILITIES = [
  '<html lang="{{lang}}"><body><a href="{{logoHref}}">Home</a>',
  '<ul>',
  '{{sections:capabilities/portal,batteries}}',
  '</ul>',
  '{{categories}}',
  '{{footer}}</body></html>',
  '',
].join('\n');

/**
 * The files of a single-language site with two-level content.
 * @type {Object<string, (string|Buffer)>}
 */
const FILES = {
  'templates/style.css': 'body{}',
  'templates/index.html': '<html lang="{{lang}}"><body><a href="{{logoHref}}">Home</a>\n{{categories}}\n</body></html>',
  'templates/article.html': '<html lang="{{lang}}"><body><a href="{{logoHref}}">Home</a><h1>{{title}}</h1>{{content}}{{footer}}</body></html>',
  'templates/footer.html': '<footer>Imprint {{root}}</footer>',
  'templates/capabilities.html': CAPABILITIES,
  'content/capabilities/portal/flowchart-animation/README.md':
    '---\npublish: true\ntitle: Flowchart Animation\norder: 2\n---\nAnimated.\n\n![The chart](images/chart.png)\n\n[The paper](pdfs/paper.pdf)',
  'content/capabilities/portal/flowchart-animation/images/chart.png': fixtures.metadataPng(),
  'content/capabilities/portal/flowchart-animation/pdfs/paper.pdf': '%PDF-1.4 paper',
  'content/capabilities/portal/login/README.md': '---\npublish: true\ntitle: Login\norder: 1\n---\nLogin.',
  'content/capabilities/portal/hidden/README.md': '---\npublish: true\ntitle: Hidden\ntoc: false\n---\nHidden.',
  'content/capabilities/portal/later/README.md': '---\ntitle: Later\ndraft: true\n---\nNot yet.',
  'content/capabilities/batteries/storage/README.md': '---\npublish: true\ntitle: Storage\n---\nStorage.',
  'content/capabilities/batteries/special/README.md': '---\npublish: true\ncategory: Special Case\ntitle: Special\n---\nSpecial.',
};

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
 * A single-language site with two-level content.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, FILES);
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
 * Build a site that must stop with an error, and check that the build directory was not touched.
 *
 * @param {string} root - The root directory.
 * @param {Array<string>} texts - Texts the message must hold.
 * @param {Object} [more] - More options of the build.
 * @returns {void}
 */
function assertStops(root, texts, more) {
  fs.mkdirSync(path.join(root, 'public'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public', 'keep.txt'), 'kept');
  const options = Object.assign({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger() }, more);
  assertFails(generator.generateSite.bind(null, options), texts);
  assert.strictEqual(fs.readFileSync(path.join(root, 'public', 'keep.txt'), 'utf8'), 'kept');
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'public')), ['keep.txt']);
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
// Section folder or article folder
// ---------------------------------------------------------------------------

/**
 * A folder that holds a Markdown file is an article folder; one that holds none, but a folder with one, is a section folder.
 *
 * @returns {void}
 */
function foldersAreTold() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'content/README.md': 'a file in the content directory',
    'content/page/note.md': 'a note in the page folder',
    'content/page/section/article/a.md': 'article',
    'content/page/article/a.md': 'article',
    'content/page/mixed/note.md': 'a Markdown file of its own',
    'content/page/mixed/inner/a.md': 'article inside an article folder',
    'content/page/images-only/images/photo.png': 'x',
    'content/page/empty/placeholder.txt': 'x',
    'content/page/2026/a.md': 'a year is neither',
    'content/page/folder-md.md/inside.txt': 'a folder is no Markdown file',
    'content/page/deep/level/article/a.md': 'two levels without a file are no section',
    'content/other/only/a.md': 'article',
  });
  const pages = generator.readPageFolders(path.join(root, 'content'));
  assert.deepStrictEqual(pageNames(pages), ['other', 'page']);
  const page = pages[1];
  assert.strictEqual(page.dir, path.join(root, 'content', 'page'));
  assert.deepStrictEqual(page.sections, [{ page: 'page', name: 'section', dir: path.join(root, 'content', 'page', 'section') }]);
  assert.strictEqual(page.firstArticle, path.join(root, 'content', 'page', 'article'));
  assert.strictEqual(pages[0].sections.length, 0);
  assert.strictEqual(pages[0].firstArticle, path.join(root, 'content', 'other', 'only'));
  assert.deepStrictEqual(Array.from(generator.sectionFolders(pages)), [path.join(root, 'content', 'page', 'section')]);
}
test('a folder that holds Markdown is an article folder, one that holds article folders is a section folder', foldersAreTold);

/**
 * The first article folder of a page is the first by name, and a year is none.
 *
 * @returns {void}
 */
function firstArticle() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, { 'content/page/2026/a.md': 'x', 'content/page/b/a.md': 'x', 'content/page/c/a.md': 'x' });
  const pages = generator.readPageFolders(path.join(root, 'content'));
  assert.strictEqual(pages[0].firstArticle, path.join(root, 'content', 'page', 'b'));
  assert.strictEqual(pages[0].sections.length, 0);
}
test('the first article folder of a page is the first by name, and a year is no article folder', firstArticle);

/**
 * Only a file counts as a Markdown file, and only a folder as a folder.
 *
 * @returns {void}
 */
function holding() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, { 'a/x.md': 'x', 'b/x.txt': 'x', 'c/x.md/inside.txt': 'x', 'd/e/x.md': 'x', 'f/file.txt': 'x', 'g/h/x.txt': 'x', 'i/x.md': 'x' });
  assert.strictEqual(generator.holdsMarkdown(path.join(root, 'a')), true);
  assert.strictEqual(generator.holdsMarkdown(path.join(root, 'b')), false);
  assert.strictEqual(generator.holdsMarkdown(path.join(root, 'c')), false);
  assert.strictEqual(generator.holdsArticleFolder(path.join(root, 'd')), true);
  assert.strictEqual(generator.holdsArticleFolder(path.join(root, 'f')), false);
  assert.strictEqual(generator.holdsArticleFolder(path.join(root, 'g')), false);
  assert.strictEqual(generator.holdsArticleFolder(path.join(root, 'i')), false);
}
test('a Markdown file is a file, an article folder is a folder that holds one', holding);

// ---------------------------------------------------------------------------
// The placeholder
// ---------------------------------------------------------------------------

/**
 * The page and the sections, in the order written, with spaces ignored.
 *
 * @returns {void}
 */
function readingAList() {
  assert.deepStrictEqual(generator.parseSectionList('capabilities/portal', 'x.html'), { page: 'capabilities', sections: ['portal'] });
  assert.deepStrictEqual(
    generator.parseSectionList('capabilities/portal,batteries,controller-logs', 'x.html'),
    { page: 'capabilities', sections: ['portal', 'batteries', 'controller-logs'] }
  );
  assert.deepStrictEqual(generator.parseSectionList(' capabilities / portal , batteries ', 'x.html'), { page: 'capabilities', sections: ['portal', 'batteries'] });
}
test('a list is read as the page, its first section and more sections', readingAList);

/**
 * What does not read as a page and sections stops the build, and names the template.
 *
 * @returns {void}
 */
function readingBadLists() {
  for (const text of ['portal', 'a/b/c', '/portal', 'capabilities/', ' /portal', 'capabilities/portal,', 'capabilities/portal,,x', 'capabilities/portal, ,x', 'capabilities/portal,a/b', 'a,b/c', 'capabilities/portal,batteries/x']) {
    assertFails(generator.parseSectionList.bind(null, text, 'capabilities.html'), ['{{sections:' + text + '}} in capabilities.html does not read {{sections:<page>/<section>,<section>,…}}: the page folder and the first section, then more sections of the page, separated by commas.']);
  }
  assertFails(generator.parseSectionList.bind(null, 'capabilities/portal,batteries,portal', 'capabilities.html'), ['{{sections:capabilities/portal,batteries,portal}} in capabilities.html names the section portal twice']);
  assertFails(generator.parseSectionList.bind(null, 'capabilities/portal,portal', 'capabilities.html'), ['names the section portal twice']);
  assertFails(generator.parseSectionList.bind(null, 'capabilities/portal,batteries,batteries', 'capabilities.html'), ['names the section batteries twice']);
}
test('a list that is not written as page, section and sections is refused', readingBadLists);

// ---------------------------------------------------------------------------
// A single-language site
// ---------------------------------------------------------------------------

/**
 * The address, the images and the category of a two-level article, and the list of the sections.
 *
 * @returns {void}
 */
function aTwoLevelSite() {
  const root = makeSite();
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, []);
  assert.ok(done.logger.logs.includes('Generated 5 article(s) in ' + path.join(root, 'public') + '/'));
  assert.ok(done.logger.logs.includes('Generated 1 page(s) from templates in ' + path.join(root, 'public') + '/'));
  assert.deepStrictEqual(
    fs.readdirSync(path.join(root, 'public', 'capabilities', 'portal')).sort(),
    ['flowchart-animation', 'flowchart-animation.html', 'hidden.html', 'login.html']
  );
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'public', 'capabilities', 'portal', 'flowchart-animation')).sort(), ['images', 'pdfs']);
  const image = fs.readFileSync(path.join(root, 'public', 'capabilities', 'portal', 'flowchart-animation', 'images', 'chart.png'));
  assert.strictEqual(image.includes(Buffer.from('tEXt')), false);
  assert.strictEqual(
    fs.readFileSync(path.join(root, 'public', 'capabilities', 'portal', 'flowchart-animation', 'pdfs', 'paper.pdf'), 'utf8'),
    '%PDF-1.4 paper'
  );
  const article = built(root, 'capabilities/portal/flowchart-animation.html');
  assert.ok(article.includes('<a href="../../index.html">Home</a>'));
  assert.ok(article.includes('<img src="flowchart-animation/images/chart.png" alt="The chart"'));
  assert.ok(article.includes('href="flowchart-animation/pdfs/paper.pdf"'));
  assert.ok(article.endsWith('<footer>Imprint ../../</footer></body></html>'));
  assert.strictEqual(
    built(root, 'capabilities.html'),
    [
      '<html lang="en"><body><a href="index.html">Home</a>',
      '<ul>',
      '<li class="capability-section" id="portal">Portal</li>',
      '<li class="capability-article"><a href="capabilities/portal/login.html">Login</a></li>',
      '<li class="capability-article"><a href="capabilities/portal/flowchart-animation.html">Flowchart Animation</a></li>',
      '<li class="capability-section" id="batteries">Batteries</li>',
      '<li class="capability-article"><a href="capabilities/batteries/special.html">Special</a></li>',
      '<li class="capability-article"><a href="capabilities/batteries/storage.html">Storage</a></li>',
      '</ul>',
      '<section>\n<h2>Portal</h2>\n' +
        '<p><a href="capabilities/portal/login.html">Login</a></p>\n' +
        '<p><a href="capabilities/portal/flowchart-animation.html">Flowchart Animation</a></p>\n</section>\n' +
        '<section>\n<h2>Special Case</h2>\n<p><a href="capabilities/batteries/special.html">Special</a></p>\n</section>\n' +
        '<section>\n<h2>Batteries</h2>\n<p><a href="capabilities/batteries/storage.html">Storage</a></p>\n</section>\n',
      '<footer>Imprint </footer></body></html>',
      '',
    ].join('\n')
  );
}
test('a two-level article has the address page/section/article.html, its own assets and the section as category', aTwoLevelSite);

/**
 * The list is filled wherever a template of the site holds it, with links relative to that page.
 *
 * @returns {void}
 */
function listsInEveryTemplate() {
  const root = makeSite({
    'templates/index.html': '<body>{{sections:capabilities/batteries}}</body>',
    'templates/article.html': '<body><h1>{{title}}</h1><ul>{{sections:capabilities/portal,batteries}}</ul></body>',
  });
  build(root);
  assert.strictEqual(
    built(root, 'index.html'),
    '<body><li class="capability-section" id="batteries">Batteries</li>\n' +
      '<li class="capability-article"><a href="capabilities/batteries/special.html">Special</a></li>\n' +
      '<li class="capability-article"><a href="capabilities/batteries/storage.html">Storage</a></li></body>'
  );
  const article = built(root, 'capabilities/portal/login.html');
  assert.ok(article.includes('<li class="capability-article"><a href="login.html">Login</a></li>'));
  assert.ok(article.includes('<li class="capability-article"><a href="flowchart-animation.html">Flowchart Animation</a></li>'));
  assert.ok(article.includes('<li class="capability-article"><a href="../batteries/storage.html">Storage</a></li>'));
}
test('the list is filled in the home page, the article template and the template pages, with relative links', listsInEveryTemplate);

/**
 * The same section may be listed by more than one placeholder, and the sections follow the order of the placeholder.
 *
 * @returns {void}
 */
function orderOfSections() {
  const root = makeSite({
    'templates/capabilities.html': '<ul>{{sections:capabilities/batteries,portal}}</ul><ol>{{sections:capabilities/portal}}</ol>',
  });
  build(root);
  const page = built(root, 'capabilities.html');
  assert.ok(page.startsWith('<ul><li class="capability-section" id="batteries">Batteries</li>'));
  assert.ok(page.indexOf('id="batteries"') < page.indexOf('id="portal"'));
  assert.ok(page.includes('</ul><ol><li class="capability-section" id="portal">Portal</li>'));
}
test('the sections of a list are in the order of the placeholder', orderOfSections);

/**
 * A section folder is the words of its name with capitals, in the heading of the list.
 *
 * @returns {void}
 */
function headingOfASection() {
  const root = makeSite({
    'templates/capabilities.html': '{{sections:capabilities/controller-logs}}',
    'content/capabilities/controller-logs/a/README.md': '---\npublish: true\ntitle: A\n---\nA.',
  });
  sister.removeByList(path.join(root, 'content', 'capabilities', 'portal'));
  sister.removeByList(path.join(root, 'content', 'capabilities', 'batteries'));
  build(root);
  assert.strictEqual(
    built(root, 'capabilities.html'),
    '<li class="capability-section" id="controller-logs">Controller Logs</li>\n<li class="capability-article"><a href="capabilities/controller-logs/a.html">A</a></li>'
  );
}
test('the heading of a section is the words of its folder name', headingOfASection);

/**
 * A section whose articles are all drafts or hidden still has its heading.
 *
 * @returns {void}
 */
function emptySection() {
  const root = makeSite({
    'templates/capabilities.html': '{{sections:capabilities/portal,quiet}}',
    'content/capabilities/quiet/draft/README.md': '---\ntitle: Draft\ndraft: true\n---\nDraft.',
  });
  sister.removeByList(path.join(root, 'content', 'capabilities', 'batteries'));
  build(root);
  assert.ok(built(root, 'capabilities.html').endsWith('<li class="capability-section" id="quiet">Quiet</li>'));
}
test('a section without a published article has its heading and no article', emptySection);

/**
 * An article of a page folder that is no section keeps its address and its category, and a file in the content directory is no part of a section.
 *
 * @returns {void}
 */
function oneLevelBesideTwoLevel() {
  const root = makeSite({
    'content/other/plain/README.md': '---\npublish: true\ntitle: Plain\n---\nPlain.',
    'content/updates/2026/12/06/weekly/README.md': '---\npublish: true\ntitle: Weekly\n---\nWeekly.',
  });
  build(root);
  assert.ok(built(root, 'other/plain.html').includes('<h1>Plain</h1>'));
  assert.ok(built(root, 'updates/2026/12/06/weekly.html').includes('<h1>Weekly</h1>'));
  const toc = built(root, 'index.html');
  assert.ok(toc.includes('<h2>Other</h2>\n<p><a href="other/plain.html">Plain</a></p>'));
  assert.ok(toc.includes('<h2>Updates</h2>'));
  assert.ok(toc.includes('<h2>Portal</h2>'));
}
test('one-level content and dated content keep working beside two-level content', oneLevelBesideTwoLevel);

/**
 * The section folder of a file is the folder below the page folder, only when it is a section folder.
 *
 * @returns {void}
 */
function sectionOfAFile() {
  const content = path.join('/site', 'content');
  const sections = new Set([path.join(content, 'capabilities', 'portal')]);
  assert.strictEqual(generator.sectionFolderOfFile(content, path.join(content, 'capabilities', 'portal', 'a', 'README.md'), sections), path.join(content, 'capabilities', 'portal'));
  assert.strictEqual(generator.sectionFolderOfFile(content, path.join(content, 'capabilities', 'portal', 'a', 'b', 'README.md'), sections), path.join(content, 'capabilities', 'portal'));
  assert.strictEqual(generator.sectionFolderOfFile(content, path.join(content, 'capabilities', 'batteries', 'a', 'README.md'), sections), '');
  assert.strictEqual(generator.sectionFolderOfFile(content, path.join(content, 'capabilities', 'portal'), sections), path.join(content, 'capabilities', 'portal'));
  assert.strictEqual(generator.sectionFolderOfFile(content, path.join(content, 'capabilities', 'README.md'), sections), '');
  assert.strictEqual(generator.sectionFolderOfFile(content, path.join(content, 'Top.md'), sections), '');
}
test('the section folder of a file is the folder below the page folder, when it is one', sectionOfAFile);

/**
 * A page that a list names may also hold dated content.
 *
 * @returns {void}
 */
function yearsBesideSections() {
  const root = makeSite({
    'templates/index.html': '{{sections:capabilities/portal,batteries}}{{categories}}',
    'content/capabilities/2026/12/06/news/README.md': '---\npublish: true\ntitle: News\n---\nNews.',
  });
  build(root);
  assert.ok(built(root, 'capabilities/2026/12/06/news.html').includes('<h1>News</h1>'));
  assert.ok(built(root, 'index.html').includes('<h2>Capabilities</h2>\n<p><a href="capabilities/2026/12/06/news.html">News</a></p>'));
}
test('a year may stand beside the sections of a page', yearsBesideSections);

/**
 * The text of an article may hold a placeholder that no template names: it stays as written and is reported.
 *
 * @returns {void}
 */
function placeholderInAnArticle() {
  const root = makeSite({
    'content/capabilities/portal/login/README.md': '---\npublish: true\ntitle: Login\n---\nWrite {{sections:capabilities/ghost}} and {{sections:capabilities/portal}}.',
  });
  const done = build(root);
  assert.ok(built(root, 'capabilities/portal/login.html').includes('{{sections:capabilities/ghost}}'));
  assert.deepStrictEqual(
    done.logger.warnings,
    ['WARNING: Unfilled placeholder(s) {{sections:capabilities/ghost}}, {{sections:capabilities/portal}} in ' + path.join('capabilities', 'portal', 'login.html')]
  );
}
test('a placeholder in the text of an article that no template names stays as written', placeholderInAnArticle);

/**
 * A recipient template, which is filled once per recipient, is not searched for lists.
 *
 * @returns {void}
 */
function listsOfTheFooterAreNotFilled() {
  const root = makeSite({ 'templates/footer.html': '<footer>{{sections:capabilities/portal}}</footer>' });
  const done = build(root);
  assert.ok(built(root, 'capabilities.html').includes('<footer>{{sections:capabilities/portal}}</footer>'));
  assert.ok(done.logger.warnings[0].startsWith('WARNING: Unfilled placeholder(s) {{sections:capabilities/portal}} in '));
}
test('the footer is not searched for lists', listsOfTheFooterAreNotFilled);

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * A section folder that no template names stops the build.
 *
 * @returns {void}
 */
function unnamedSection() {
  const root = makeSite({ 'templates/capabilities.html': '{{sections:capabilities/portal}}' });
  assertStops(root, [
    'Two-level content: content/capabilities/batteries/ is a section folder, and no template names it in a {{sections:capabilities/batteries}} list.',
  ]);
  const other = makeSite({ 'templates/capabilities.html': '{{sections:capabilities/batteries}}' });
  assertStops(other, ['content/capabilities/portal/ is a section folder, and no template names it']);
  const nowhere = makeSite({ 'templates/capabilities.html': '<p>no list</p>' });
  assertStops(nowhere, ['content/capabilities/batteries/ is a section folder, and no template names it']);
  const otherPage = makeSite({ 'templates/capabilities.html': '{{sections:elsewhere/portal}}' });
  assertStops(otherPage, ['names the section portal, but content/elsewhere/portal/ is not a section folder']);
}
test('a section folder that no template names stops the build before the build directory is touched', unnamedSection);

/**
 * A section that a template names and that has no folder stops the build, and the error names the template.
 *
 * @returns {void}
 */
function missingSection() {
  const root = makeSite({ 'templates/capabilities.html': '{{sections:capabilities/portal,batteries,controller-logs}}' });
  assertStops(root, [
    '{{sections:capabilities/portal,batteries,controller-logs}} in templates/capabilities.html names the section controller-logs, ' +
      'but content/capabilities/controller-logs/ is not a section folder (a folder that holds article folders).',
  ]);
  const inIndex = makeSite({ 'templates/index.html': '{{sections:capabilities/ghost}}' });
  assertStops(inIndex, ['in templates/index.html names the section ghost']);
  const inArticle = makeSite({ 'templates/article.html': '{{sections:capabilities/ghost}}' });
  assertStops(inArticle, ['in templates/article.html names the section ghost']);
  const noPage = makeSite({ 'templates/capabilities.html': '{{sections:nowhere/portal}}' });
  assertStops(noPage, ['content/nowhere/portal/ is not a section folder']);
}
test('a section that a template names and that has no folder stops the build before the build directory is touched', missingSection);

/**
 * An article folder is no section.
 *
 * @returns {void}
 */
function anArticleIsNoSection() {
  const root = makeSite({
    'templates/capabilities.html': '{{sections:capabilities/portal,batteries,login}}',
    'content/capabilities/login/README.md': '---\npublish: true\ntitle: Login\n---\nLogin.',
  });
  sister.removeByList(path.join(root, 'content', 'capabilities', 'batteries', 'storage'));
  assertStops(root, ['names the section login', 'content/capabilities/login/ is not a section folder']);
}
test('a list that names an article folder as a section stops the build', anArticleIsNoSection);

/**
 * A list that is not written properly stops the build and names the template.
 *
 * @returns {void}
 */
function badListInATemplate() {
  assertStops(makeSite({ 'templates/capabilities.html': '{{sections:portal}}' }), ['{{sections:portal}} in capabilities.html does not read']);
  assertStops(makeSite({ 'templates/index.html': '{{sections:a/b,}}' }), ['{{sections:a/b,}} in index.html does not read']);
  assertStops(makeSite({ 'templates/article.html': '{{sections:capabilities/portal,portal}}' }), ['in article.html names the section portal twice']);
}
test('a list that is not written properly stops the build before the build directory is touched', badListInATemplate);

/**
 * A page that a list names must not hold article folders and section folders.
 *
 * @returns {void}
 */
function mixedPage() {
  const root = makeSite({
    'content/capabilities/overview/README.md': '---\npublish: true\ntitle: Overview\n---\nOverview.',
    'templates/capabilities.html': '{{sections:capabilities/portal,batteries}}',
  });
  assertStops(root, [
    'Two-level content: content/capabilities/ holds article folders (content/capabilities/overview/) and section folders ' +
      '(content/capabilities/batteries/). A page that a {{sections:…}} list names holds section folders only.',
  ]);
}
test('a page that holds article folders and section folders stops the build before the build directory is touched', mixedPage);

/**
 * A page that holds section folders only, or article folders only, builds, also beside a page of the other kind.
 *
 * @returns {void}
 */
function pagesOfOneKind() {
  const root = makeSite({
    'content/overview/intro/README.md': '---\npublish: true\ntitle: Intro\n---\nIntro.',
    'content/overview/2026/12/06/news/README.md': '---\npublish: true\ntitle: News\n---\nNews.',
    'templates/capabilities.html': '{{sections:capabilities/portal,batteries}}',
  });
  build(root);
  assert.ok(fs.existsSync(path.join(root, 'public', 'overview', 'intro.html')));
}
test('a page of article folders only builds beside a page of sections', pagesOfOneKind);

// ---------------------------------------------------------------------------
// The sections of a section folder
// ---------------------------------------------------------------------------

/**
 * The articles of the sections, by `<page>/<section>`.
 *
 * @returns {void}
 */
function articlesOfSections() {
  const root = makeSite();
  const settings = generator.resolveOptions({ rootDir: root, buildDir: path.join(root, 'out') });
  const collection = generator.collectArticles(settings.contentDir);
  const sections = generator.sectionArticlesOfPages(collection.articles, collection.pages, settings);
  assert.deepStrictEqual(Array.from(sections.keys()), ['capabilities/batteries', 'capabilities/portal']);
  assert.deepStrictEqual(sections.get('capabilities/portal'), [
    { title: 'Login', file: path.join(root, 'out', 'capabilities', 'portal', 'login.html') },
    { title: 'Flowchart Animation', file: path.join(root, 'out', 'capabilities', 'portal', 'flowchart-animation.html') },
  ]);
  assert.strictEqual(sections.get('capabilities/batteries').length, 2);
  assert.strictEqual(collection.pages[0].sections.length, 2);
  const categories = {};
  for (const article of collection.articles) {
    categories[article.title] = article.category;
  }
  assert.deepStrictEqual(categories, {
    Login: 'Portal',
    'Flowchart Animation': 'Portal',
    Hidden: 'Portal',
    Special: 'Special Case',
    Storage: 'Batteries',
  });
}
test('the articles of a section are the published undated articles that are not hidden, by order', articlesOfSections);

/**
 * A placeholder that is not in the lists of the settings stays as it is.
 *
 * @returns {void}
 */
function fillingByHand() {
  const settings = generator.resolveOptions({ rootDir: '/site' });
  settings.sectionLists.set('a/b', { page: 'a', sections: ['b'] });
  settings.sectionArticles.set('a/b', [{ title: 'T', file: path.join('/site', 'public', 'a', 'b', 't.html') }]);
  assert.strictEqual(
    generator.fillSectionLists('x{{sections:a/b}}y{{sections:a/c}}z', path.join('/site', 'public', 'a.html'), settings),
    'x<li class="capability-section" id="b">B</li>\n<li class="capability-article"><a href="a/b/t.html">T</a></li>y{{sections:a/c}}z'
  );
}
test('a list is filled from the lists and the articles of the settings', fillingByHand);

// ---------------------------------------------------------------------------
// Multilingual and encrypted sites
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
 * A bilingual site.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeBilingualSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html lang="{{lang}}"><body>{{categories}}</body></html>',
    'templates/article.html': '<html lang="{{lang}}"><body>{{title}}{{content}}</body></html>',
    'content/energy/de-energie.md': '---\npublish: true\ntitle: Energie\n---\n',
    'content/energy/en-energy.md': '---\npublish: true\ntitle: Energy\n---\n',
    'content/energy/grid/de-netz.md': '---\npublish: true\ntitle: Netz\n---\nNetz.',
    'content/energy/grid/en-grid.md': '---\npublish: true\ntitle: Grid\n---\nGrid.',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * A multilingual site has no two-level sections: it says so, before the build directory is touched.
 *
 * @returns {void}
 */
function multilingualRefusal() {
  const root = makeBilingualSite({ 'content/energy/storage/cell/de-zelle.md': '---\npublish: true\ntitle: Zelle\n---\nZelle.' });
  assertStops(root, [
    'Two-level sections are not available in a multilingual site: content/energy/storage/ is a section folder.',
  ], { languages: LANGUAGES });
}
test('a multilingual site refuses a section folder before the build directory is touched', multilingualRefusal);

/**
 * A template of a multilingual site cannot name a section either: it has none.
 *
 * @returns {void}
 */
function multilingualList() {
  const root = makeBilingualSite({ 'templates/index.html': '{{sections:energy/grid}}' });
  assertStops(root, ['{{sections:energy/grid}} in templates/index.html names the section grid'], { languages: LANGUAGES });
  const fine = makeBilingualSite();
  generator.generateSite({ rootDir: fine, siteUrl: 'https://example.com', logger: fixtures.recordingLogger(), languages: LANGUAGES });
  assert.ok(fs.existsSync(path.join(fine, 'public', 'english', 'energy', 'grid.html')));
}
test('a template of a multilingual site cannot list sections', multilingualList);

/**
 * An encrypted site encrypts the pages of two-level articles, their assets and the page with the list like any other.
 *
 * @returns {void}
 */
function encryptedSite() {
  const root = fixtures.makeTechnologySite();
  const files = {};
  for (const file of Object.keys(FILES)) {
    if (file.startsWith('content/') || file === 'templates/capabilities.html') {
      files[file] = FILES[file];
    }
  }
  fixtures.writeFiles(root, files);
  fixtures.writeFiles(root, { 'generator.yaml': fixtures.EXAMPLE_SETTINGS });
  generator.generateSite({
    rootDir: root,
    siteUrl: 'https://example.com',
    logger: fixtures.recordingLogger(),
    environment: { GENERATOR_SECRET: fixtures.EXAMPLE_SECRET },
  });
  for (const file of ['capabilities.html', 'capabilities/portal/flowchart-animation.html', 'capabilities/portal/login.html']) {
    const page = built(root, file);
    assert.ok(page.includes('noindex'), file);
    assert.strictEqual(page.includes('Flowchart Animation'), false, file);
    assert.strictEqual(page.includes('Login'), false, file);
  }
  const image = fs.readFileSync(path.join(root, 'public', 'capabilities', 'portal', 'flowchart-animation', 'images', 'chart.png'));
  assert.strictEqual(image.includes(Buffer.from('IHDR')), false);
}
test('an encrypted site encrypts the pages and the assets of two-level articles', encryptedSite);
