'use strict';

/**
 * @file Tests for the em dash: two hyphens that stand alone in a text, `Star Wars -- in a world`, are an em dash on
 * every page, and hyphens anywhere else stay as written.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');

/**
 * The languages of the multilingual test site.
 * @type {Array<{code: string, path: string}>}
 */
const LANGUAGES = [
  { code: 'de', path: '' },
  { code: 'en', path: 'english' },
];

/**
 * Two hyphens in any form that is not part of an HTML comment or a longer run of hyphens.
 * @type {RegExp}
 */
const HYPHENS_LEFT = /(?<![-!])--(?![->])/;

/**
 * Check that texts stay exactly as they are written.
 *
 * @param {Array<string>} texts - The texts.
 * @returns {void}
 */
function assertStay(texts) {
  for (const text of texts) {
    assert.strictEqual(generator.withEmDashes(text), text);
  }
}

/**
 * The HTML of an article body, read from a file as in a build.
 *
 * @param {string} body - Markdown.
 * @returns {string} HTML.
 */
function render(body) {
  const article = generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\n---\n' + body, 'f.md', '').article;
  return generator.markdownToHtml(article.body, '/site/public/cat', 'cat/article');
}

/**
 * Read a page of a built site.
 *
 * @param {string} root - Site root.
 * @param {string} relative - Path inside the build directory, with forward slashes.
 * @returns {string} The page.
 */
function built(root, relative) {
  return fs.readFileSync(path.join(root, 'public', relative), 'utf8');
}

/**
 * Two hyphens between words are an em dash, and the spaces around them stay as typed.
 *
 * @returns {void}
 */
function betweenWords() {
  assert.strictEqual(generator.withEmDashes('Star Wars -- in a world'), 'Star Wars — in a world');
  assert.strictEqual(generator.withEmDashes('one  --  two\t--\tthree'), 'one  —  two\t—\tthree');
  assert.strictEqual(generator.withEmDashes('un mot\u00a0-- un autre'), 'un mot\u00a0— un autre');
  assert.strictEqual(generator.withEmDashes('**Luke** -- `R2` -- [Leia](a.html) -- "Han" -- (Chewie) -- 5 -- -5'), '**Luke** — `R2` — [Leia](a.html) — "Han" — (Chewie) — 5 — -5');
}
test('two hyphens between words are an em dash', betweenWords);

/**
 * At the end and at the beginning of a line, where the text goes on in the line after or comes from the line before.
 *
 * @returns {void}
 */
function atTheEdgeOfALine() {
  assert.strictEqual(generator.withEmDashes('Star Wars --\nin a world'), 'Star Wars —\nin a world');
  assert.strictEqual(generator.withEmDashes('Star Wars --  \nin a world'), 'Star Wars —  \nin a world');
  assert.strictEqual(generator.withEmDashes('Star Wars\n-- in a world'), 'Star Wars\n— in a world');
  assert.strictEqual(generator.withEmDashes('> Be first.\n>\n> -- John Tuld'), '> Be first.\n>\n> — John Tuld');
  assert.strictEqual(generator.withEmDashes('But I thought --'), 'But I thought —');
  assert.strictEqual(generator.withEmDashes('It was cold --\n-forty'), 'It was cold —\n-forty');
}
test('two hyphens at the edge of a line are an em dash', atTheEdgeOfALine);

/**
 * Hyphens that touch a word, longer runs, and options of a command stay.
 *
 * @returns {void}
 */
function otherHyphensStay() {
  assertStay(['word--word', 'word-- word', 'word --word', 'a - b', 'a --- b', 'a ---- b']);
  assertStay(['Call it with --all', '--all', 'npm test -- --all', 'npm test -- -v', '--colour: red; --size : 2px;']);
  assertStay(['https://example.com/a--b', 'https://example.com/?q=--', 'xn--mnchen-3ya.de', 'C:\\--x']);
}
test('two hyphens that do not stand alone stay', otherHyphensStay);

/**
 * Lines without a word stay: horizontal rules, lines that separate the header of a table, and two hyphens alone.
 *
 * @returns {void}
 */
function linesWithoutWordStay() {
  assertStay(['---', '- - -', 'a\n\n---\n\nb', 'Title\n--', '> --', '- --']);
  assertStay(['| a | b |\n|---|---|\n| c | d |', '| a | b |\n| -- | :-- |\n| c | d |', 'a | b\n-- | --\nc | d', '> | -- | -- |']);
}
test('a line without a word stays', linesWithoutWordStay);

/**
 * Code stays: spans, also over the end of a line, blocks, and elements that hold code or CSS.
 *
 * @returns {void}
 */
function codeStays() {
  assertStay(['`a -- b`', '`a\nb -- c`', '```\na -- b\n\nc -- d\n```', '```sh\ngit checkout -- file\n```']);
  assertStay(['<code>a -- b</code>', '<pre>\na <code>b</code> -- c\n\nd -- e\n</pre>', '<PRE class="x">a -- b</PRE>']);
  assertStay(['<style>\n:root { --a: 1; }\n/* a -- b */\n</style>', '<script>\n// a -- b\n</script>']);
  assert.strictEqual(generator.withEmDashes('`a -- b` -- `c`'), '`a -- b` — `c`');
  assert.strictEqual(generator.withEmDashes('<code>a -- b</code> -- <b>c -- d</b>'), '<code>a -- b</code> — <b>c — d</b>');
  assert.strictEqual(generator.withEmDashes('<preface> a -- b </preface> <pre>c -- d</pre>'), '<preface> a — b </preface> <pre>c -- d</pre>');
}
test('two hyphens in code stay', codeStays);

/**
 * A backtick or a `<` without its end does not keep the paragraphs after it from having em dashes.
 *
 * @returns {void}
 */
function unclosedMarksEndWithTheParagraph() {
  assert.strictEqual(generator.withEmDashes('a ` b\n\nc -- d\n\ne ` f'), 'a ` b\n\nc — d\n\ne ` f');
  assert.strictEqual(generator.withEmDashes('a <b\n \nc -- d\n\n> e'), 'a <b\n \nc — d\n\n> e');
  assert.strictEqual(generator.withEmDashes('a ``` b -- c'), 'a ``` b — c');
  assert.strictEqual(generator.withEmDashes('1 < 2 -- 3 > 2'), '1 < 2 — 3 > 2');
}
test('a mark without its end keeps nothing after its paragraph', unclosedMarksEndWithTheParagraph);

/**
 * HTML comments, tags with their attributes, and the targets of links and images stay; the text of a link does not.
 *
 * @returns {void}
 */
function markupStays() {
  assertStay(['<!-- a -- b -->', '<!-- -->', '<!--\na -- b\n\nc -- d\n-->', '<img alt="a -- b" src="x -- y.png">', '<a title="a\n-- b">x</a>', '<br -- />']);
  assert.strictEqual(generator.withEmDashes('<!-- a -- b --> c -- d'), '<!-- a -- b --> c — d');
  assert.strictEqual(generator.withEmDashes('[a -- b](pdfs/a -- b.pdf) -- c'), '[a — b](pdfs/a -- b.pdf) — c');
  assert.strictEqual(generator.withEmDashes('![a -- b](images/a -- b.png)'), '![a — b](images/a -- b.png)');
}
test('two hyphens in comments, tags and link targets stay', markupStays);

/**
 * A backslash before two hyphens that stand alone keeps them, and is not shown.
 *
 * @returns {void}
 */
function backslashKeepsHyphens() {
  assert.strictEqual(generator.withEmDashes('a \\-- b'), 'a -- b');
  assert.strictEqual(generator.withEmDashes('\\-- b -- c \\--'), '-- b — c --');
  assertStay(['`a \\-- b`', 'a \\--b', 'a \\--- b', 'a \\\\-- b']);
}
test('a backslash keeps two hyphens', backslashKeepsHyphens);

/**
 * The fields of the frontmatter that are text have em dashes; paths stay, so that the files are found.
 *
 * @returns {void}
 */
function frontmatterFields() {
  const block = 'title: a -- b\nauthors: a -- b\ncaption: a -- b\nc: a -- b\ncategory: a -- b\nimage: images/a -- b.jpg\ncard: images/a -- b.png';
  assert.deepStrictEqual(Object.assign({}, generator.parseFrontmatter(block)), {
    title: 'a — b',
    authors: 'a — b',
    caption: 'a — b',
    c: 'a — b',
    category: 'a — b',
    image: 'images/a -- b.jpg',
    card: 'images/a -- b.png',
  });
  assert.deepStrictEqual(Object.keys(generator.parseFrontmatter('title: a')), ['title']);
}
test('the text fields of the frontmatter have em dashes, and paths stay', frontmatterFields);

/**
 * Every kind of block of an article body.
 *
 * @returns {void}
 */
function blocksOfAnArticle() {
  assert.strictEqual(render('Star Wars -- in a world'), '<p>Star Wars — in a world</p>');
  assert.strictEqual(render('## Star Wars -- in a world'), '<h2>Star Wars — in a world</h2>');
  assert.strictEqual(render('- one -- two\n\n1. one -- two'), '<ul>\n<li>one — two</li>\n</ul>\n<ol>\n<li>one — two</li>\n</ol>');
  assert.strictEqual(render('> Star Wars --\n> in a world'), '<blockquote>\n<p>Star Wars —<br>in a world</p>\n</blockquote>');
  assert.strictEqual(render('<tr><td>one -- two</td><td title="a -- b">`--`</td></tr>'), '<p><tr><td>one — two</td><td title="a -- b"><code>--</code></td></tr></p>');
  assert.strictEqual(render('**one -- two** [three -- four](a -- b.html)'), '<p><strong>one — two</strong> <a href="a -- b.html">three — four</a></p>');
  assert.strictEqual(render('one \\-- two\n\n---'), '<p>one -- two</p>\n<p>---</p>');
  assert.strictEqual(
    render('![one -- two](images/a -- b.png)'),
    '<p><img src="article/images/a -- b.png" alt="one — two" class="article-inline-image"></p>\n<p class="article-caption">one — two</p>'
  );
  const footnote = render('One[^a]\n\n[^a]: two -- three');
  assert.ok(footnote.includes('<li id="fn-a">two — three <a'), footnote);
}
test('every block of an article has em dashes', blocksOfAnArticle);

/**
 * A single-language site shows a text in one form on every page: the article, its `<title>` and its meta tags, the
 * lists, the preview of the newest article and the home page. The addresses stay as the folders name them.
 *
 * @returns {void}
 */
function singleLanguageSite() {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'templates/index.html':
      '<html><head><title>{{homeTitle}}</title></head><body><p>{{homeParagraph1}}</p>{{categories}}<ul>{{dated:news}}</ul>{{latest:news}}<ul>{{sections:films/space}}</ul></body></html>',
    'templates/article.html':
      '<html><head><title>{{title}}</title>\n<meta property="og:title" content="{{title}}">\n<meta property="og:description" content="{{caption}}">\n</head><body><h1>{{title}}</h1>\n<p class="article-authors">{{authors}}</p>\n<p class="article-caption">{{caption}}</p>\n{{content}}</body></html>',
    'content/home/start/start.md': '---\npublish: true\ncategory: Home\ntitle: Home -- here\ntoc: false\n---\nFirst --\nsecond `x\n-- y`.',
    'content/news/2026/12/27/star--wars/a.md':
      '---\npublish: true\ntitle: Star Wars -- "in a world"\nauthors: Luke -- Leia\nimage: images/p.jpg\ncaption: Droids -- friends\nc: © Han -- Solo\n---\nIntro -- text.',
    'content/news/2026/12/27/star--wars/images/p.jpg': fixtures.cameraJpeg(1),
    'content/films/space/one/a.md': '---\npublish: true\ncategory: Films -- space\ntitle: One -- two\n---\nText.',
  });
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger() });

  const article = built(root, 'news/2026/12/27/star--wars.html');
  assert.ok(article.includes('<title>Star Wars — &quot;in a world&quot;</title>'), article);
  assert.ok(article.includes('<meta property="og:title" content="Star Wars — &quot;in a world&quot;">'), article);
  assert.ok(article.includes('<h1>Star Wars — &quot;in a world&quot;</h1>'), article);
  assert.ok(article.includes('<meta property="og:description" content="Droids — friends">'), article);
  assert.ok(article.includes('<p class="article-caption">Droids — friends</p>'), article);
  assert.ok(article.includes('<p class="article-authors">Luke — Leia</p>'), article);
  assert.ok(article.includes('<p class="article-copyright">© Han — Solo</p>'), article);
  assert.ok(article.includes('<p>Intro — text.</p>'), article);
  assert.ok(!HYPHENS_LEFT.test(article.replace(/star--wars/g, '')), article);

  const index = built(root, 'index.html');
  assert.ok(index.includes('<title>Home — here</title>'), index);
  assert.ok(index.includes('<p>First — second <code>x -- y</code>.</p>'), index);
  assert.ok(index.includes('<h2>Films — space</h2>\n<p><a href="films/space/one.html">One — two</a></p>'), index);
  assert.ok(index.includes('<a class="home-update-name" href="news/2026/12/27/star--wars.html">Star Wars — "in a world"</a>'), index);
  assert.ok(index.includes('<span class="home-update-name update-preview-name">Star Wars — "in a world"</span>'), index);
  assert.ok(index.includes('alt="Droids — friends"'), index);
  assert.ok(index.includes('Intro — text.&nbsp;'), index);
  assert.ok(index.includes('<li class="capability-article"><a href="films/space/one.html">One — two</a></li>'), index);
  assert.ok(!HYPHENS_LEFT.test(index.replace('<code>x -- y</code>', '').replace(/star--wars/g, '')), index);
}
test('a single-language site shows a text in one form on every page', singleLanguageSite);

/**
 * A multilingual site: the names and the introductions of the sections, and the articles.
 *
 * @returns {void}
 */
function multilingualSite() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html><head></head><body>{{categories}}</body></html>',
    'templates/article.html': '<html><head><title>{{title}}</title></head><body>{{content}}</body></html>',
    'content/cat/de-kategorie.md': '---\ntitle: Eins -- zwei\n---\nDrei -- vier.\n',
    'content/cat/en-category.md': '---\ntitle: One -- two\n---\nThree --\nfour.\n',
    'content/cat/a/de-a.md': '---\npublish: true\ntitle: A -- B\n---\nFünf -- sechs',
    'content/cat/a/en-a.md': '---\npublish: true\ntitle: C -- D\n---\nFive -- six',
  });
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger(), languages: LANGUAGES });
  assert.ok(built(root, 'index.html').includes('<h2>Eins — zwei</h2>\n<p class="section-text">Drei — vier.</p>\n<p><a href="kategorie/a.html">A — B</a></p>'));
  assert.ok(built(root, 'english/index.html').includes('<h2>One — two</h2>\n<p class="section-text">Three — four.</p>\n<p><a href="category/a.html">C — D</a></p>'));
  assert.ok(built(root, 'kategorie/a.html').includes('<title>A — B</title></head><body><p>Fünf — sechs</p>'));
  assert.ok(built(root, 'english/category/a.html').includes('<title>C — D</title></head><body><p>Five — six</p>'));
}
test('a multilingual site shows a text in one form on every page', multilingualSite);
