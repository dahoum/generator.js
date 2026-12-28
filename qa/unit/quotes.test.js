'use strict';

/**
 * @file Tests for quotes: consecutive lines that begin with `>` are one
 * `<blockquote>`, whose text is Markdown like the text of the article; and no
 * other reader of an article body shows the `>`.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');

/**
 * Render a body for a page in `/site/public/cat` whose article lives in `cat/article`.
 *
 * @param {string} markdown - Article body.
 * @returns {string} HTML.
 */
function render(markdown) {
  return generator.markdownToHtml(markdown, '/site/public/cat', 'cat/article');
}

/**
 * HTML of a quote, as the renderer writes it.
 *
 * @param {Array<string>} blocks - The blocks inside the quote, one per line.
 * @returns {string} HTML.
 */
function quote(blocks) {
  return '<blockquote>\n' + blocks.join('\n') + '\n</blockquote>';
}

/**
 * Build a site.
 *
 * @param {string} root - The root directory.
 * @returns {Array<string>} The warnings of the build.
 */
function build(root) {
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger });
  return logger.warnings;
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
 * Consecutive lines are one quote and one paragraph; a line with `>` alone begins the next paragraph.
 *
 * @returns {void}
 */
function consecutiveLines() {
  assert.strictEqual(render('> One line'), quote(['<p>One line</p>']));
  assert.strictEqual(render('> First\n> Second'), quote(['<p>First<br>Second</p>']));
  assert.strictEqual(
    render('> First line\n>\n> Second line with **bold**'),
    '<blockquote>\n<p>First line</p>\n<p>Second line with <strong>bold</strong></p>\n</blockquote>'
  );
  assert.strictEqual(render('>\n> \n> Text\n>   \n>'), quote(['<p>Text</p>']));
}
test('consecutive > lines are one blockquote and one paragraph', consecutiveLines);

/**
 * A quote of two blocks, its text and its source: the lines of a block stay together, on GitHub with two spaces at
 * their end, and the empty lines between the blocks count as one.
 *
 * @returns {void}
 */
function twoBlocks() {
  const expected = quote(['<p>One<br>two<br>three</p>', '<p>Jane Doe<br><em>The Book</em></p>']);
  assert.strictEqual(render('> One  \n> two  \n> three\n>\n> Jane Doe  \n> _The Book_'), expected);
  assert.strictEqual(render('> One\n> two\n> three\n>\n> \n>\n> Jane Doe\n> _The Book_'), expected);
  assert.strictEqual(render('> __O__ne\n> two'), quote(['<p class="drop-cap">One<br>two</p>']));
}
test('a quote has blocks of lines, with an empty > line between them', twoBlocks);

/**
 * Only lines of text are joined: not a heading, a list item, an image or a quote in the quote, nor the text after them.
 *
 * @returns {void}
 */
function onlyTextIsJoined() {
  assert.strictEqual(
    render('> ## Title\n> a\n> b\n> - one\n> c\n> ![](images/d.jpg)\n> e\n> > f\n> > g\n> h'),
    quote([
      '<h2>Title</h2>', '<p>a<br>b</p>', '<ul>', '<li>one</li>', '</ul>', '<p>c</p>',
      '<p><img src="article/images/d.jpg" alt="" class="article-inline-image"></p>', '<p>e</p>', quote(['<p>f<br>g</p>']), '<p>h</p>',
    ])
  );
}
test('only lines of text are joined in a quote', onlyTextIsJoined);

/**
 * The space after `>` is optional, spaces and tabs before it are ignored, and so are Windows line ends.
 *
 * @returns {void}
 */
function markForms() {
  const expected = quote(['<p>a<br>b<br>c<br>d</p>']);
  assert.strictEqual(render('> a\n>b\n   > c\n\t>\td  '), expected);
  assert.strictEqual(render('> a\r\n>b\r\n>    c\r\n> d\r\n'), expected);
}
test('> text, >text and spaces before > are the same', markForms);

/**
 * An empty line and a line without `>` end the quote.
 *
 * @returns {void}
 */
function endOfQuote() {
  assert.strictEqual(render('> a\n\n> b'), quote(['<p>a</p>']) + '\n' + quote(['<p>b</p>']));
  assert.strictEqual(render('> a\n   \n\n> b'), quote(['<p>a</p>']) + '\n' + quote(['<p>b</p>']));
  assert.strictEqual(
    render('Before\n> a\nBetween\n> b\nAfter'),
    ['<p>Before</p>', quote(['<p>a</p>']), '<p>Between</p>', quote(['<p>b</p>']), '<p>After</p>'].join('\n')
  );
  assert.strictEqual(render('# H\n> a\n## I'), ['<h1>H</h1>', quote(['<p>a</p>']), '<h2>I</h2>'].join('\n'));
  assert.strictEqual(
    render('> a\n![](b.jpg)'),
    quote(['<p>a</p>']) + '\n<p><img src="article/images/b.jpg" alt="" class="article-inline-image"></p>'
  );
}
test('an empty line, or a line without >, ends the quote', endOfQuote);

/**
 * A list is closed before a quote, and a quote before a list, for both kinds of list.
 *
 * @returns {void}
 */
function quotesAndLists() {
  assert.strictEqual(
    render('- one\n> a\n- two\n1. three\n> b\n2. four'),
    [
      '<ul>', '<li>one</li>', '</ul>',
      quote(['<p>a</p>']),
      '<ul>', '<li>two</li>', '</ul>',
      '<ol>', '<li>three</li>', '</ol>',
      quote(['<p>b</p>']),
      '<ol>', '<li>four</li>', '</ol>',
    ].join('\n')
  );
}
test('a list is closed before a quote, and a quote before a list', quotesAndLists);

/**
 * Bold, italic, code, links, addresses, HTML and escaping work in a quote as in a paragraph.
 *
 * @returns {void}
 */
function inlineMarkdown() {
  const lines = [
    '**bold** __strong__ *em* _it_ and snake_case_word',
    '`a > b <c> & d`',
    '[Doc](pdfs/a.pdf) and [Site](https://example.com/a_b)',
    'See https://example.com/x_y.',
    'A <b>bold</b> word &amp; "quotes", 3 > 2',
  ];
  assert.strictEqual(
    render('> ' + lines.join('\n>\n> ')),
    quote([
      '<p><strong>bold</strong> <strong>strong</strong> <em>em</em> <em>it</em> and snake_case_word</p>',
      '<p><code>a &gt; b &lt;c&gt; &amp; d</code></p>',
      '<p><a href="article/pdfs/a.pdf">Doc</a> and <a href="https://example.com/a_b">Site</a></p>',
      '<p>See <a href="https://example.com/x_y">https://example.com/x_y</a>.</p>',
      '<p>A <b>bold</b> word &amp; "quotes", 3 > 2</p>',
    ])
  );
  assert.strictEqual(render('> ' + lines.join('\n>\n> ')), quote([render(lines.join('\n'))]));
}
test('inline Markdown works in a quote as in a paragraph', inlineMarkdown);

/**
 * Headings, lists and images in a quote; a list in it is closed with it, and is not continued by a list after it.
 *
 * @returns {void}
 */
function blocksInQuote() {
  assert.strictEqual(
    render('> ## Title\n> - one\n> - two\n>\n> 1. three\n> ![A _b_](images/c.jpg)\n> - last\n- outside'),
    [
      quote([
        '<h2>Title</h2>',
        '<ul>', '<li>one</li>', '<li>two</li>', '</ul>',
        '<ol>', '<li>three</li>', '</ol>',
        '<p><img src="article/images/c.jpg" alt="A _b_" class="article-inline-image"></p>',
        '<p class="article-caption">A <em>b</em></p>',
        '<ul>', '<li>last</li>', '</ul>',
      ]),
      '<ul>', '<li>outside</li>', '</ul>',
    ].join('\n')
  );
}
test('headings, lists and images work in a quote', blocksInQuote);

/**
 * A quote in a quote has a space between its marks; marks that touch, `>>`, name the author, also of the inner quote.
 *
 * @returns {void}
 */
function nestedQuotes() {
  assert.strictEqual(render('> > inner'), quote([quote(['<p>inner</p>'])]));
  assert.strictEqual(render('> > > inner'), quote([quote([quote(['<p>inner</p>'])])]));
  assert.strictEqual(
    render('> a\n> > b\n> >> c\n> >\n> d\ne'),
    [quote(['<p>a</p>', quote(['<p>b</p>', '<p class="quote-author">c</p>']), '<p>d</p>']), '<p>e</p>'].join('\n')
  );
}
test('> > is a quote in a quote', nestedQuotes);

/**
 * The author stands below the text, above it, or between two parts of it.
 *
 * @returns {void}
 */
function authorOfQuote() {
  const author = '<p class="quote-author">Leslie Lamport</p>';
  assert.strictEqual(render('> Text.\n>> Leslie Lamport'), quote(['<p>Text.</p>', author]));
  assert.strictEqual(render('>> Leslie Lamport\n> Text.'), quote([author, '<p>Text.</p>']));
  assert.strictEqual(render('> One.\n>> Leslie Lamport\n> Two.'), quote(['<p>One.</p>', author, '<p>Two.</p>']));
  assert.strictEqual(render('> Text.\n>\n  >>Leslie Lamport  '), quote(['<p>Text.</p>', author]));
}

test('>> is the author of a quote, above or below its text', authorOfQuote);

/**
 * Two paragraphs are text, both of them, as long as none begins with `>>`.
 *
 * @returns {void}
 */
function quoteWithoutAuthor() {
  assert.strictEqual(render('> One.\n>\n> Two.'), quote(['<p>One.</p>', '<p>Two.</p>']));
}

test('a quote without >> has no author', quoteWithoutAuthor);

/**
 * The author is Markdown; a quote may consist of its author alone; `>>` without a name is no author.
 *
 * @returns {void}
 */
function authorForms() {
  assert.strictEqual(render('> Text.\n>> [Name](https://example.com), *Book*'), quote(['<p>Text.</p>', '<p class="quote-author"><a href="https://example.com">Name</a>, <em>Book</em></p>']));
  assert.strictEqual(render('>> Name'), quote(['<p class="quote-author">Name</p>']));
  assert.strictEqual(render('> Text.\n>>'), quote(['<p>Text.</p>']));
  assert.strictEqual(render('> Text.\n>>> Deep'), quote(['<p>Text.</p>', '<blockquote>', '<p class="quote-author">Deep</p>', '</blockquote>']));
}

test('the author is Markdown, and >> alone is no author', authorForms);

/**
 * A quote without text leaves nothing, also as a quote in a quote; the text around it stays.
 *
 * @returns {void}
 */
function emptyQuotes() {
  assert.strictEqual(render('>'), '');
  assert.strictEqual(render('> \n>\n> > '), '');
  assert.strictEqual(render('a\n>\nb'), '<p>a</p>\n<p>b</p>');
  assert.strictEqual(render('> a\n>>\n> b'), quote(['<p>a</p>', '<p>b</p>']));
}
test('a quote without text leaves nothing on the page', emptyQuotes);

/**
 * `>` that does not begin a line, HTML lines and `&gt;` stay as they are.
 *
 * @returns {void}
 */
function otherSigns() {
  assert.strictEqual(render('a > b'), '<p>a > b</p>');
  assert.strictEqual(render('- > item'), '<ul>\n<li>> item</li>\n</ul>');
  assert.strictEqual(render('# > title'), '<h1>> title</h1>');
  assert.strictEqual(render('&gt; text'), '<p>&gt; text</p>');
  assert.strictEqual(render('<table>\n<tr><td>a > b</td></tr>\n</table>'), '<p><table></p>\n<p><tr><td>a > b</td></tr></p>\n<p></table></p>');
  assert.strictEqual(render('<blockquote>By hand</blockquote>'), '<p><blockquote>By hand</blockquote></p>');
}
test('> inside a line, HTML lines and &gt; stay as they are', otherSigns);

/**
 * References in a quote are numbered with those around it, in the order of the text; a definition in a quote counts
 * and is taken out of it, and a definition between two quotes ends the first.
 *
 * @returns {void}
 */
function footnotesInQuotes() {
  const html = render('One[^a]\n> Two[^b] and `[^a]` and [^none]\n\nThree[^c]\n\n[^a]: > A\n> [^b]: B\n> > [^c]: C');
  assert.ok(
    html.startsWith(
      '<p>One<sup><a href="#fn-a" id="fnref-a" class="footnote-ref">1</a></sup></p>\n' +
        quote(['<p>Two<sup><a href="#fn-b" id="fnref-b" class="footnote-ref">2</a></sup> and <code>[^a]</code> and [^none]</p>']) +
        '\n<p>Three<sup><a href="#fn-c" id="fnref-c" class="footnote-ref">3</a></sup></p>\n<section class="footnotes" role="doc-endnotes">\n'
    ),
    html
  );
  assert.ok(html.includes('\n<li id="fn-a">> A <a '), html);
  assert.ok(html.includes('\n<li id="fn-b">B <a '), html);
  assert.ok(html.includes('\n<li id="fn-c">C <a '), html);
  assert.strictEqual(render('> a\n[^x]: X\n> b'), quote(['<p>a</p>']) + '\n' + quote(['<p>b</p>']));
  assert.ok(render('> Last[^a]\n> [^a]: A').startsWith('<blockquote>\n<p>Last<sup>'));
  assert.ok(render('> Last[^a]\n> [^a]: A').includes('</p>\n</blockquote>\n<section class="footnotes"'));
}
test('footnotes work in a quote, references and definitions', footnotesInQuotes);

/**
 * closeQuote renders the open quote once, and does nothing without one.
 *
 * @returns {void}
 */
function closesQuotes() {
  const context = { outputDir: '/out', articleDir: '/out/a', linkHref: String, footnotes: generator.noFootnotes() };
  const state = { html: [], openList: '', openQuote: [' a', '', '- b'] };
  generator.closeQuote(state, context);
  generator.closeQuote(state, context);
  assert.deepStrictEqual(state, { html: [quote(['<p>a</p>', '<ul>', '<li>b</li>', '</ul>'])], openList: '', openQuote: [] });
  assert.strictEqual(generator.renderBlocks([], context), '');
  assert.strictEqual(generator.renderBlocks(['', '> a'], context), quote(['<p>a</p>']));
}
test('closeQuote closes an open quote exactly once', closesQuotes);

/**
 * withoutQuoteMarks takes the marks away at the beginning of every line only, and keeps the lines.
 *
 * @returns {void}
 */
function marksRemoved() {
  assert.strictEqual(generator.withoutQuoteMarks('> a > b\n>\n  > > c\n>>d\ne > f\n\n> g'), 'a > b\n\nc\nd\ne > f\n\ng');
  assert.strictEqual(generator.withoutQuoteMarks('  a\n- > b\n&gt; c'), '  a\n- > b\n&gt; c');
  assert.strictEqual(generator.withoutQuoteMarks('a\u2028> b'), 'a\u2028> b');
  assert.strictEqual(generator.withoutQuoteMarks(''), '');
}
test('withoutQuoteMarks removes the marks at the beginning of a line only', marksRemoved);

/**
 * The intro of `{{latest:section}}` shows the text of a quote without `>`, and skips what is no paragraph in it.
 *
 * @returns {void}
 */
function introFromQuote() {
  assert.strictEqual(generator.introOfBody('> A **bold** word.[^1]\n> Second.'), 'A bold word.');
  assert.strictEqual(generator.introOfBody('>\r\n>text\r\n'), 'text');
  assert.strictEqual(generator.introOfBody('> > Inner'), 'Inner');
  assert.strictEqual(generator.introOfBody('> # Title\n> - item\n> 1. one\n> ![a](b.jpg)\n> [^n]: Note.\n>\n\nText with 3 > 2.'), 'Text with 3 > 2.');
  assert.strictEqual(generator.introOfBody('>\n> >'), '');
}
test('introOfBody gives the text of a quote without its marks', introFromQuote);

/**
 * The paragraphs of the home page and of a section introduction show the text of a quote without `>`.
 *
 * @returns {void}
 */
function plainParagraphs() {
  const root = fixtures.tempDir();
  const home = generator.parseArticleSource(
    '---\npublish: true\ncategory: Home\ntitle: W\n---\n> One _a_\n> b\n>\n> Two\n\nThree > 2\n\n> > Four',
    path.join(root, 'content', 'home', 'start', 'start.md'),
    ''
  ).article;
  assert.strictEqual(
    generator.fillHomeArticle('{{homeParagraph1}}|{{homeParagraph2}}|{{homeParagraph3}}|{{homeParagraph4}}', home, path.join(root, 'public'), root),
    'One <em>a</em> b|Two|Three > 2|Four'
  );
  assert.strictEqual(
    generator.sectionText('---\ntitle: A\n---\n> One\n> two.\n>\n> Three > 2.\n\n>\n\nFour.'),
    '<p class="section-text">One two.</p>\n<p class="section-text">Three > 2.</p>\n<p class="section-text">Four.</p>'
  );
}
test('home page paragraphs and section introductions show a quote without its marks', plainParagraphs);

/**
 * In a built site, the copyright note follows the closed quote at the end of an article.
 *
 * @returns {void}
 */
function noteAfterQuote() {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'content/cat/c-third/c.md': '---\npublish: true\ncategory: Cat\ntitle: C\nc: © Jane Doe\n---\nText.\n\n> First\n> - last',
  });
  build(root);
  const page = built(root, 'cat/c-third.html');
  const end = '<p>Text.</p>\n' + quote(['<p>First</p>', '<ul>', '<li>last</li>', '</ul>']) + '\n<p class="article-copyright">© Jane Doe</p>\n';
  assert.ok(page.includes(end), page);
}
test('the copyright note follows a quote at the end of the article', noteAfterQuote);

/**
 * In a built site, the preview of the newest dated article shows its quote as text, and its page the blockquote.
 *
 * @returns {void}
 */
function previewOfQuote() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html><body>\n{{latest:updates}}\n</body></html>',
    'templates/article.html': '<html><body><h1>{{title}}</h1>{{content}}</body></html>',
    'content/updates/2026/12/06/weekly/README.md': '---\npublish: true\ntitle: Weekly\n---\n> Said & done.\n>\n> Second line.',
  });
  assert.deepStrictEqual(build(root), []);
  const index = built(root, 'index.html');
  assert.ok(index.includes('<span class="update-preview-intro">Said &amp; done.&nbsp;<span class="update-preview-more">'), index);
  assert.ok(built(root, 'updates/2026/12/06/weekly.html').includes('<h1>Weekly</h1>' + quote(['<p>Said & done.</p>', '<p>Second line.</p>']) + '</body>'));
}
test('the preview of the newest article shows a quote as text', previewOfQuote);
