'use strict';

/**
 * @file Tests for `c:`, the copyright note of an article: plain text at the end
 * of the article, in `<p class="article-copyright">`.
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
 * The note of `c: © A & B <x>`, as the page shows it.
 * @type {string}
 */
const NOTE = '<p class="article-copyright">© A &amp; B &lt;x&gt;</p>';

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
 * The page of one article in the single-language example site.
 *
 * @param {string} frontmatter - The frontmatter lines after `publish: true`, `category:` and `title:`, each ending in a new line.
 * @param {string} body - The Markdown body.
 * @returns {string} The built page of the article.
 */
function singlePage(frontmatter, body) {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'content/cat/c-third/c.md': '---\npublish: true\ncategory: Cat\ntitle: C\n' + frontmatter + '---\n' + body,
    'content/cat/c-third/images/p.jpg': fixtures.cameraJpeg(1),
  });
  build(root, null);
  return built(root, 'cat/c-third.html');
}

/**
 * The text of a page after its content: the footer and the end of the page of the example template.
 * @type {string}
 */
const PAGE_END = '\n<footer><a href="../legal/impressum.html">Impressum</a></footer></body></html>';

/**
 * A small multilingual site: the templates of the example site, a section and one article in two languages.
 *
 * @param {Object<string, string>} files - The section and article files, by path below the root.
 * @returns {string} The site's root directory.
 */
function makeBilingualSite(files) {
  const root = fixtures.makeSite();
  sister.removeByList(path.join(root, 'content'));
  fixtures.writeFiles(root, files);
  return root;
}

/**
 * Both parsers read `c:`; it is empty when absent, empty, or only spaces.
 *
 * @returns {void}
 */
function copyrightIsRead() {
  const single = generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\nc: © Jane "D" <x>\n---\nx', 'f.md', '');
  assert.strictEqual(single.article.copyright, '© Jane "D" <x>');
  const translation = generator.parseTranslationSource('---\npublish: true\ntitle: T\nc: © B\n---\nx', 'f.md', 'de');
  assert.strictEqual(translation.article.copyright, '© B');
  assert.strictEqual(generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\n---\nx', 'f.md', '').article.copyright, '');
  assert.strictEqual(generator.parseTranslationSource('---\npublish: true\ntitle: T\nc:\n---\nx', 'f.md', 'de').article.copyright, '');
  assert.strictEqual(generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\nc:    \n---\nx', 'f.md', '').article.copyright, '');
}
test('c: is read by both parsers, and is empty when absent, empty or only spaces', copyrightIsRead);

/**
 * The note goes after the content, escaped as plain text; without a note the content stays as it is.
 *
 * @returns {void}
 */
function noteAfterContent() {
  assert.strictEqual(generator.withCopyrightNote('<p>x</p>', ''), '<p>x</p>');
  assert.strictEqual(generator.withCopyrightNote('', ''), '');
  assert.strictEqual(generator.withCopyrightNote('<p>x</p>', '© A & B <x>'), '<p>x</p>\n' + NOTE);
  assert.strictEqual(generator.withCopyrightNote('', '© A'), '<p class="article-copyright">© A</p>');
  assert.strictEqual(generator.withCopyrightNote('<p>x</p>', 'a "b" &laquo; [l](u) _e_'), '<p>x</p>\n<p class="article-copyright">a &quot;b&quot; &amp;laquo; [l](u) _e_</p>');
}
test('withCopyrightNote puts the escaped note after the content', noteAfterContent);

/**
 * In a single-language site the note is the last element of the article, after the last paragraph, with and without image and caption.
 *
 * @returns {void}
 */
function singleLanguageNote() {
  const plain = singlePage('c: © A & B <x>\n', 'One.\n\nLast paragraph.');
  assert.ok(plain.endsWith('<p>One.</p>\n<p>Last paragraph.</p>\n' + NOTE + PAGE_END), plain);
  assert.ok(!plain.includes('article-caption'), plain);
  const withImage = singlePage('image: images/p.jpg\ncaption: The "photo"\nc: © A & B <x>\n', 'Last paragraph.');
  assert.ok(withImage.includes('<p class="article-caption">The &quot;photo&quot;</p>'), withImage);
  assert.ok(withImage.endsWith('<p>Last paragraph.</p>\n' + NOTE + PAGE_END), withImage);
  const imageOnly = singlePage('image: images/p.jpg\nc: © A & B <x>\n', 'Last paragraph.');
  assert.ok(imageOnly.endsWith('<p>Last paragraph.</p>\n' + NOTE + PAGE_END), imageOnly);
}
test('single language: the note follows the last paragraph, with and without image and caption', singleLanguageNote);

/**
 * The note also follows a body that ends with a list, a heading or footnotes, and stands alone in an empty body.
 *
 * @returns {void}
 */
function noteAfterOtherEndings() {
  const list = singlePage('c: © A & B <x>\n', 'Text.\n\n- one\n- two');
  assert.ok(list.endsWith('<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n' + NOTE + PAGE_END), list);
  const heading = singlePage('c: © A & B <x>\n', 'Text.\n\n## The end');
  assert.ok(heading.endsWith('<h2>The end</h2>\n' + NOTE + PAGE_END), heading);
  const footnotes = singlePage('c: © A & B <x>\n', 'Text.[^1]\n\n[^1]: A note.');
  assert.ok(footnotes.endsWith('</ol>\n</section>\n' + NOTE + PAGE_END), footnotes);
  const empty = singlePage('c: © A & B <x>\n', '');
  assert.ok(empty.endsWith('<h1>C</h1>\n\n' + NOTE + PAGE_END), empty);
}
test('the note follows a list, a heading and the footnotes, and stands alone in an empty body', noteAfterOtherEndings);

/**
 * Without `c:`, with an empty `c:` and with `c:` of only spaces, the page is the same, without the note.
 *
 * @returns {void}
 */
function noNoteWithoutText() {
  const without = singlePage('image: images/p.jpg\ncaption: Cap\n', 'Last paragraph.');
  assert.ok(!without.includes('article-copyright'), without);
  assert.ok(without.endsWith('<p>Last paragraph.</p>' + PAGE_END), without);
  assert.strictEqual(singlePage('image: images/p.jpg\ncaption: Cap\nc:\n', 'Last paragraph.'), without);
  assert.strictEqual(singlePage('image: images/p.jpg\ncaption: Cap\nc:   \n', 'Last paragraph.'), without);
}
test('without c:, or with c: empty or only spaces, the page has no note and stays the same', noNoteWithoutText);

/**
 * A preview shows the note; a draft is not built at all.
 *
 * @returns {void}
 */
function previewAndDraft() {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'content/cat/p-preview/p.md': '---\ndraft:  \npreview: true  \npublish:  \ncategory: Cat\ntitle: P\nc: © A & B <x>\n---\nLast paragraph.',
    'content/cat/d-draft/d.md': '---\ndraft: true  \npreview:  \npublish:  \ncategory: Cat\ntitle: D\nc: © A & B <x>\n---\nLast paragraph.',
  });
  build(root, null);
  const preview = built(root, 'cat/p-preview.html');
  assert.ok(preview.includes('<meta name="robots" content="noindex, nofollow">'), preview);
  assert.ok(preview.endsWith('<p>Last paragraph.</p>\n' + NOTE + PAGE_END), preview);
  assert.ok(!fs.existsSync(path.join(root, 'public', 'cat', 'd-draft.html')));
}
test('a preview shows the note, and a draft with c: is not built', previewAndDraft);

/**
 * In a multilingual site each language shows its own note; a section file with `c:` shows none.
 *
 * @returns {void}
 */
function multilingualNotes() {
  const root = makeBilingualSite({
    'content/cat/de-kategorie.md': '---\npublish: true\ntitle: Kategorie\nc: © Section\n---\nEinleitung',
    'content/cat/en-category.md': '---\npublish: true\ntitle: Category\nc: © Section\n---\nIntroduction',
    'content/cat/a/de-a.md': '---\npublish: true\ntitle: A\nc: © Deutsch & Co\n---\nText',
    'content/cat/a/en-a.md': '---\npublish: true\ntitle: A\nc: © English <Ltd>\n---\nBody',
    'content/cat/b/de-b.md': '---\npublish: true\ntitle: B\n---\nOhne',
  });
  build(root, LANGUAGES);
  const german = built(root, 'kategorie/a.html');
  assert.ok(german.includes('<p>Text</p>\n<p class="article-copyright">© Deutsch &amp; Co</p>\n'), german);
  assert.ok(!german.includes('English'), german);
  const english = built(root, 'english/category/a.html');
  assert.ok(english.includes('<p>Body</p>\n<p class="article-copyright">© English &lt;Ltd&gt;</p>\n'), english);
  assert.ok(!english.includes('Deutsch'), english);
  assert.ok(!built(root, 'kategorie/b.html').includes('article-copyright'));
  for (const home of ['index.html', 'english/index.html']) {
    const page = built(root, home);
    assert.ok(!page.includes('© Section'), page);
    assert.ok(!page.includes('article-copyright'), page);
  }
}
test('multilingual: each language has its own note, and a section file with c: shows none', multilingualNotes);
