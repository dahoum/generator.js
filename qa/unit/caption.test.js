'use strict';

/**
 * @file Tests for `caption:`, the caption of the title image of an article, and
 * for the errors of its old name `explanation:` in the frontmatter and
 * `{{explanation}}` in the article template.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');
const sister = require('../helpers/sister.js');

/**
 * The languages of the multilingual test sites.
 * @type {Array<{code: string, path: string}>}
 */
const LANGUAGES = [
  { code: 'de', path: '' },
  { code: 'en', path: 'english' },
];

/**
 * Whether a function throws an error with exactly the given message.
 *
 * @param {Function} action - The function to call.
 * @param {Array<*>} args - Its arguments.
 * @param {string} message - The message of the error.
 * @returns {void}
 */
function assertFails(action, args, message) {
  /**
   * Run the function.
   *
   * @returns {void}
   */
  function run() {
    action.apply(null, args);
  }
  assert.throws(run, { message: message });
}

/**
 * Build a site.
 *
 * @param {string} root - The root directory.
 * @param {(Array<{code: string, path: string}>|null)} languages - The languages of a multilingual site, or null for a single-language site.
 * @returns {void}
 */
function build(root, languages) {
  const options = { rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger() };
  if (languages !== null) {
    options.languages = languages;
  }
  generator.generateSite(options);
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
 * A small multilingual site: the templates of the example site, a section and one article in two languages.
 *
 * @param {string} germanArticle - The source of the German article.
 * @returns {string} The site's root directory.
 */
function makeBilingualSite(germanArticle) {
  const root = fixtures.makeSite();
  sister.removeByList(path.join(root, 'content'));
  fixtures.writeFiles(root, {
    'content/cat/de-kategorie.md': '---\npublish: true\ntitle: Kategorie\n---\n',
    'content/cat/en-category.md': '---\npublish: true\ntitle: Category\n---\n',
    'content/cat/a/de-a.md': germanArticle,
    'content/cat/a/en-a.md': '---\npublish: true\ntitle: A\ncaption: In English\n---\nBody',
  });
  return root;
}

/**
 * Both parsers read `caption:`.
 *
 * @returns {void}
 */
function captionIsRead() {
  const single = generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\ncaption: A "c"\n---\nx', 'f.md', '');
  assert.strictEqual(single.article.caption, 'A "c"');
  const translation = generator.parseTranslationSource('---\npublish: true\ntitle: T\ncaption: B\n---\nx', 'f.md', 'de');
  assert.strictEqual(translation.article.caption, 'B');
  assert.strictEqual(generator.parseTranslationSource('---\npublish: true\ntitle: T\n---\nx', 'f.md', 'de').article.caption, '');
}
test('caption: is read by both parsers, and is empty when absent', captionIsRead);

/**
 * `explanation:` stops the parsers with an error that names the file, also beside `caption:` and when empty.
 *
 * @returns {void}
 */
function explanationIsRefused() {
  const message = '/c/a.md: explanation: is no longer read. Write caption: instead, with the same text.';
  assertFails(generator.parseArticleSource, ['---\npublish: true\ncategory: C\ntitle: T\nexplanation: E\n---\nx', '/c/a.md', ''], message);
  assertFails(generator.parseTranslationSource, ['---\npublish: true\ntitle: T\nexplanation: E\n---\nx', '/c/a.md', 'de'], message);
  assertFails(generator.parseTranslationSource, ['---\npublish: true\ntitle: T\ncaption: C\nexplanation:\n---\nx', '/c/a.md', 'de'], message);
}
test('explanation: stops the parsers and says to write caption:', explanationIsRefused);

/**
 * A draft is not read, so its `explanation:` does not stop the build; it stops the build once the draft is published.
 *
 * @returns {void}
 */
function draftIsNotRead() {
  assert.deepStrictEqual(generator.parseTranslationSource('---\ntitle: T\nexplanation: E\ndraft: true\n---\n', 'f.md', 'de'), {
    article: null,
    draft: true,
    skipReason: 'draft',
    marked: ['draft'],
  });
  assert.strictEqual(generator.parseArticleSource('---\ncategory: C\ntitle: T\nexplanation: E\ndraft: true\n---\n', 'f.md', '').draft, true);
}
test('a draft with explanation: is skipped as a draft', draftIsNotRead);

/**
 * The build of a single-language site stops on an article with `explanation:`, and names the file.
 *
 * @returns {void}
 */
function singleLanguageBuildStops() {
  const root = fixtures.makeSite();
  const file = path.join(root, 'content', 'cat', 'b-second', 'b.md');
  fixtures.writeFiles(root, { 'content/cat/b-second/b.md': '---\npublish: true\ncategory: Cat\ntitle: Second\nexplanation: Old\n---\nBody' });
  assertFails(build, [root, null], file + ': explanation: is no longer read. Write caption: instead, with the same text.');
}
test('a single-language build stops on explanation: and names the file', singleLanguageBuildStops);

/**
 * The build of a multilingual site stops on an article with `explanation:`, and names the file.
 *
 * @returns {void}
 */
function multilingualBuildStops() {
  const root = makeBilingualSite('---\npublish: true\ntitle: A\nexplanation: Alt\n---\nText');
  const file = path.join(root, 'content', 'cat', 'a', 'de-a.md');
  assertFails(build, [root, LANGUAGES], file + ': explanation: is no longer read. Write caption: instead, with the same text.');
}
test('a multilingual build stops on explanation: and names the file', multilingualBuildStops);

/**
 * A multilingual article writes its caption below the image, as alt text and as description; without it the lines go.
 *
 * @returns {void}
 */
function multilingualCaption() {
  const root = makeBilingualSite('---\npublish: true\ntitle: A\nimage: images/p.jpg\ncaption: Auf Deutsch\n---\nText');
  fixtures.writeFiles(root, { 'content/cat/a/images/p.jpg': fixtures.cameraJpeg(1) });
  build(root, LANGUAGES);
  const german = built(root, 'kategorie/a.html');
  assert.ok(german.includes('<p class="article-caption">Auf Deutsch</p>'), german);
  assert.ok(german.includes('<meta property="og:description" content="Auf Deutsch">'), german);
  assert.ok(built(root, 'english/category/a.html').includes('<meta name="twitter:description" content="In English">'));
  const plain = makeBilingualSite('---\npublish: true\ntitle: A\n---\nText');
  build(plain, LANGUAGES);
  const page = built(plain, 'kategorie/a.html');
  assert.ok(!page.includes('article-caption'), page);
  assert.ok(!page.includes('description'), page);
  assert.ok(!page.includes('{{caption}}'), page);
}
test('multilingual: caption: fills the caption and the description, and its lines go without it', multilingualCaption);

/**
 * An article template that still uses `{{explanation}}` stops the build and is named.
 *
 * @returns {void}
 */
function explanationPlaceholderIsRefused() {
  const root = fixtures.makeSite();
  const templates = path.join(root, 'templates');
  fixtures.writeFiles(root, { 'templates/article.html': '<h1>{{title}}</h1>\n<p class="article-explanation">{{explanation}}</p>\n{{content}}' });
  const message = 'templates/article.html uses {{explanation}}, which is no longer filled. Write {{caption}} instead.';
  assertFails(generator.loadTemplates, [templates, ''], message);
  assertFails(build, [root, null], message);
}
test('an article template with {{explanation}} stops the build', explanationPlaceholderIsRefused);

/**
 * `{{explanation}}` in another template is not filled either, but only the article template is checked: it is the template the placeholder belonged to.
 *
 * @returns {void}
 */
function otherTemplatesAreNotChecked() {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, { 'templates/footer.html': '<footer>{{explanation}}</footer>' });
  const templates = generator.loadTemplates(path.join(root, 'templates'), '');
  assert.strictEqual(templates.footer, '<footer>{{explanation}}</footer>');
}
test('only the article template is checked for {{explanation}}', otherTemplatesAreNotChecked);
