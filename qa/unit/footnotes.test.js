'use strict';

/**
 * @file Tests for footnotes: `[^name]` references and `[^name]: text`
 * definitions, rendered as superscript links and a footnotes section at the
 * end of the article.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');

/**
 * Back link arrow, shown as text (not as an emoji) by the variation selector.
 * @type {string}
 */
const ARROW = '&#8617;&#65038;';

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
 * HTML of a reference, as the renderer writes it.
 *
 * @param {string} name - Footnote name.
 * @param {string} id - Id of the reference.
 * @param {number} number - Shown number.
 * @returns {string} HTML.
 */
function reference(name, id, number) {
  return '<sup><a href="#fn-' + name + '" id="' + id + '" class="footnote-ref">' + String(number) + '</a></sup>';
}

/**
 * HTML of a back link, as the renderer writes it.
 *
 * @param {string} id - Id of the reference it leads back to.
 * @param {string} label - Text of the link.
 * @returns {string} HTML.
 */
function backLink(id, label) {
  return '<a href="#' + id + '" class="footnote-backref" role="doc-backlink">' + label + '</a>';
}

/**
 * HTML of the footnotes section around its list items.
 *
 * @param {Array<string>} items - The `<li>` elements.
 * @returns {string} HTML.
 */
function section(items) {
  return ['<section class="footnotes" role="doc-endnotes">', '<hr>', '<ol>'].concat(items, ['</ol>', '</section>']).join('\n');
}

/**
 * A link resolver that records every target it is asked for (a spy).
 *
 * @returns {{calls: Array<string>, resolve: (href: string) => string}} The spy.
 */
function linkSpy() {
  const spy = { calls: [], resolve: null };

  /**
   * Record the target and mark it as resolved.
   *
   * @param {string} href - Link target.
   * @returns {string} The target with a `resolved:` prefix.
   */
  function resolve(href) {
    spy.calls.push(href);
    return 'resolved:' + href;
  }

  spy.resolve = resolve;
  return spy;
}

/**
 * Every `id="..."` in a page.
 *
 * @param {string} html - Page.
 * @returns {Array<string>} The ids, in order.
 */
function idsIn(html) {
  const ids = [];
  for (const match of html.matchAll(/ id="([^"]*)"/g)) {
    ids.push(match[1]);
  }
  return ids;
}

/**
 * References get numbers in the order of their first reference, not of their
 * definitions; the section lists them in that order, after the text.
 *
 * @returns {void}
 */
function numbersInOrderOfReference() {
  assert.strictEqual(
    render('Grid[^grid] and storage[^storage].\n\n[^storage]: Batteries.\n[^grid]: The *public* grid.'),
    [
      '<p>Grid' + reference('grid', 'fnref-grid', 1) + ' and storage' + reference('storage', 'fnref-storage', 2) + '.</p>',
      section([
        '<li id="fn-grid">The <em>public</em> grid. ' + backLink('fnref-grid', ARROW) + '</li>',
        '<li id="fn-storage">Batteries. ' + backLink('fnref-storage', ARROW) + '</li>',
      ]),
    ].join('\n')
  );
}
test('footnotes are numbered in order of first reference and listed at the end', numbersInOrderOfReference);

/**
 * A footnote referenced three times keeps its number; each reference has its
 * own id and its own back link.
 *
 * @returns {void}
 */
function repeatedReferences() {
  assert.strictEqual(
    render('A[^a] B[^b] C[^a]\nD[^a]\n[^a]: Note a.\n[^b]: Note b.'),
    [
      '<p>A' + reference('a', 'fnref-a', 1) + ' B' + reference('b', 'fnref-b', 2) + ' C' + reference('a', 'fnref-a.2', 1) + '</p>',
      '<p>D' + reference('a', 'fnref-a.3', 1) + '</p>',
      section([
        '<li id="fn-a">Note a. ' +
          backLink('fnref-a', ARROW) + ' ' + backLink('fnref-a.2', ARROW + '<sup>2</sup>') + ' ' + backLink('fnref-a.3', ARROW + '<sup>3</sup>') + '</li>',
        '<li id="fn-b">Note b. ' + backLink('fnref-b', ARROW) + '</li>',
      ]),
    ].join('\n')
  );
}
test('repeated references share the number and get one back link each', repeatedReferences);

/**
 * A reference without definition stays as written, untouched by emphasis;
 * a definition without reference is left out; nothing referenced, no section.
 *
 * @returns {void}
 */
function undefinedAndUnusedFootnotes() {
  assert.strictEqual(render('Text[^missing] and _x[^a_b]y_.\n[^unused]: Never shown.'), '<p>Text[^missing] and <em>x[^a_b]y</em>.</p>');
  assert.strictEqual(render('[^unused]: Only a definition.'), '');
  assert.strictEqual(
    render('One[^used]\n[^unused]: Not listed.\n[^used]: Listed.'),
    '<p>One' + reference('used', 'fnref-used', 1) + '</p>\n' + section(['<li id="fn-used">Listed. ' + backLink('fnref-used', ARROW) + '</li>'])
  );
}
test('undefined references stay as text and unused definitions are left out', undefinedAndUnusedFootnotes);

/**
 * Names are made of letters, digits, underscores and dashes; anything else is
 * not a footnote. The name becomes part of the ids as written.
 *
 * @returns {void}
 */
function footnoteNames() {
  assert.strictEqual(
    render('X[^Note-2_b]\n[^Note-2_b]: Named.'),
    '<p>X' + reference('Note-2_b', 'fnref-Note-2_b', 1) + '</p>\n' + section(['<li id="fn-Note-2_b">Named. ' + backLink('fnref-Note-2_b', ARROW) + '</li>'])
  );
  assert.strictEqual(
    render('A[^a b] B[^] C[^ä] D[^"x"]\n[^a b]: no\n[^]: no\n[^ä]: no'),
    '<p>A[^a b] B[^] C[^ä] D[^"x"]</p>\n<p>[^a b]: no</p>\n<p>[^]: no</p>\n<p>[^ä]: no</p>'
  );
}
test('footnote names are letters, digits, underscores and dashes', footnoteNames);

/**
 * Definitions carry inline Markdown: links (resolved like any other link,
 * `pdfs/` included), emphasis, code and bare URLs; a code span keeps `[^a]` literal.
 *
 * @returns {void}
 */
function inlineMarkdownInDefinitions() {
  assert.strictEqual(
    render('See[^src] and `[^src]`.\n[^src]: **Brooks**, [the PDF](pdfs/b.pdf), `a<b`, https://x.org/b.'),
    [
      '<p>See' + reference('src', 'fnref-src', 1) + ' and <code>[^src]</code>.</p>',
      section([
        '<li id="fn-src"><strong>Brooks</strong>, <a href="article/pdfs/b.pdf">the PDF</a>, <code>a&lt;b</code>, ' +
          '<a href="https://x.org/b">https://x.org/b</a>. ' + backLink('fnref-src', ARROW) + '</li>',
      ]),
    ].join('\n')
  );
}
test('definitions render inline Markdown and code spans protect references', inlineMarkdownInDefinitions);

/**
 * The first definition of a name counts; definitions may stand anywhere, be
 * indented or empty, and do not interrupt a list.
 *
 * @returns {void}
 */
function definitionPlacement() {
  assert.strictEqual(
    render('[^a]: First.\n- one[^a]\n   [^a]: Second.\n- two[^e]\n[^e]:'),
    [
      '<ul>',
      '<li>one' + reference('a', 'fnref-a', 1) + '</li>',
      '<li>two' + reference('e', 'fnref-e', 2) + '</li>',
      '</ul>',
      section(['<li id="fn-a">First. ' + backLink('fnref-a', ARROW) + '</li>', '<li id="fn-e"> ' + backLink('fnref-e', ARROW) + '</li>']),
    ].join('\n')
  );
  assert.deepStrictEqual(
    generator.collectFootnoteDefinitions(['[^a]: First.', '  [^b]:Tight  ', '[^a]: Second.', 'text [^c]: inline', '[^d] : spaced']),
    new Map([['a', 'First.'], ['b', 'Tight']])
  );
}
test('footnote definitions: first wins, any position, indented, empty', definitionPlacement);

/**
 * References in headings, list items and in other definitions; image captions
 * cannot hold `]`, so a reference there is not a footnote.
 * A footnote referenced only from another definition is numbered after it,
 * and a reference back to an earlier footnote adds a back link there.
 *
 * @returns {void}
 */
function referencesEverywhere() {
  const html = render('# Title[^h]\n![Photo[^c]](images/p.jpg)\n[^h]: Heading note[^inner].\n[^c]: Caption note.\n[^inner]: Inner note[^h].');
  assert.strictEqual(
    html,
    [
      '<h1>Title' + reference('h', 'fnref-h', 1) + '</h1>',
      '<p>![Photo' + reference('c', 'fnref-c', 2) + '](images/p.jpg)</p>',
      section([
        '<li id="fn-h">Heading note' + reference('inner', 'fnref-inner', 3) + '. ' +
          backLink('fnref-h', ARROW) + ' ' + backLink('fnref-h.2', ARROW + '<sup>2</sup>') + '</li>',
        '<li id="fn-c">Caption note. ' + backLink('fnref-c', ARROW) + '</li>',
        '<li id="fn-inner">Inner note' + reference('h', 'fnref-h.2', 1) + '. ' + backLink('fnref-inner', ARROW) + '</li>',
      ]),
    ].join('\n')
  );
  assert.deepStrictEqual(idsIn(html), ['fnref-h', 'fnref-c', 'fn-h', 'fnref-inner', 'fn-c', 'fn-inner', 'fnref-h.2']);
}
test('references work in headings, paragraphs and definitions, with unique ids', referencesEverywhere);

/**
 * A body without footnotes renders exactly as before: no section, no change.
 *
 * @returns {void}
 */
function unchangedWithoutFootnotes() {
  assert.strictEqual(
    render('# A\nText [link](pdfs/a.pdf) and [1] and [^] here.\n- item\n\n1. one'),
    '<h1>A</h1>\n<p>Text <a href="article/pdfs/a.pdf">link</a> and [1] and [^] here.</p>\n<ul>\n<li>item</li>\n</ul>\n<ol>\n<li>one</li>\n</ol>'
  );
}
test('bodies without footnotes are unchanged', unchangedWithoutFootnotes);

/**
 * The link resolver (a spy) is asked for the links of the text and of the
 * referenced definitions only, in that order.
 *
 * @returns {void}
 */
function resolverSeesReferencedDefinitions() {
  const spy = linkSpy();
  const footnotes = generator.createFootnotes(new Map([['a', '[A](a.pdf)'], ['b', '[B](b.pdf)']]));
  assert.strictEqual(generator.inline('[T](t.pdf)[^a]', spy.resolve, footnotes), '<a href="resolved:t.pdf">T</a>' + reference('a', 'fnref-a', 1));
  assert.strictEqual(
    generator.renderFootnotes(footnotes, spy.resolve),
    section(['<li id="fn-a"><a href="resolved:a.pdf">A</a> ' + backLink('fnref-a', ARROW) + '</li>'])
  );
  assert.deepStrictEqual(spy.calls, ['t.pdf', 'a.pdf']);
}
test('only referenced definitions are rendered, through the link resolver', resolverSeesReferencedDefinitions);

/**
 * The building blocks: ids, recording references, an empty section.
 *
 * @returns {void}
 */
function buildingBlocks() {
  assert.strictEqual(generator.footnoteReferenceId('n', 1), 'fnref-n');
  assert.strictEqual(generator.footnoteReferenceId('n', 2), 'fnref-n.2');
  assert.strictEqual(generator.footnoteReferenceId('n', 10), 'fnref-n.10');

  const footnotes = generator.createFootnotes(new Map([['x', 'X'], ['y', 'Y']]));
  assert.deepStrictEqual(footnotes, { definitions: new Map([['x', 'X'], ['y', 'Y']]), referenced: new Map() });
  assert.strictEqual(generator.renderFootnotes(footnotes, String), '');
  assert.strictEqual(generator.referenceFootnote(footnotes, 'y'), reference('y', 'fnref-y', 1));
  assert.strictEqual(generator.referenceFootnote(footnotes, 'x'), reference('x', 'fnref-x', 2));
  assert.strictEqual(generator.referenceFootnote(footnotes, 'y'), reference('y', 'fnref-y.2', 1));
  assert.deepStrictEqual(footnotes.referenced, new Map([['y', { number: 1, references: 2 }], ['x', { number: 2, references: 1 }]]));
}
test('footnote ids, reference counting and the empty section', buildingBlocks);

/**
 * Home page paragraphs and section introductions have no footnotes section,
 * so references there stay as written.
 *
 * @returns {void}
 */
function noFootnotesOutsideArticles() {
  const home = { title: 'H', image: '', body: 'Hi[^a]\n[^a]: Note' };
  assert.strictEqual(generator.fillHomeArticle('{{homeParagraph1}}', home, '/out', '/out/home'), 'Hi[^a] [^a]: Note');
  assert.strictEqual(generator.sectionText('---\npublish: true\ntitle: S\n---\nIntro[^a]\n\n[^a]: Note'), '<p class="section-text">Intro[^a]</p>\n<p class="section-text">[^a]: Note</p>');
}
test('home paragraphs and section texts leave footnote syntax as text', noFootnotesOutsideArticles);

/**
 * Simulator: an end-to-end build of a small single-language site. The article
 * with footnotes gets its section; the other pages are exactly as before.
 *
 * @returns {void}
 */
function buildsSiteWithFootnotes() {
  const root = fixtures.makeSite();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger() });
  const unchanged = ['index.html', 'cat/a-first.html', 'cat/b-second.html', 'home/start.html'];
  const snapshot = new Map();
  for (const page of unchanged) {
    snapshot.set(page, fs.readFileSync(path.join(root, 'public', page)).toString());
  }

  fixtures.writeFiles(root, {
    'content/cat/c-notes/c.md': '---\npublish: true\ncategory: Cat\ntitle: Notes\n---\nBrooks counted lines.[^brooks] Again.[^brooks]\n\n[^brooks]: Frederick P. Brooks Jr., *The Mythical Man-Month*, [PDF](pdfs/mmm.pdf).',
    'content/cat/c-notes/pdfs/mmm.pdf': 'pdf',
  });
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger });

  for (const page of unchanged) {
    if (page === 'index.html') {
      assert.ok(fs.readFileSync(path.join(root, 'public', page)).toString().includes('<a href="cat/c-notes.html">Notes</a>'));
    } else {
      assert.strictEqual(fs.readFileSync(path.join(root, 'public', page)).toString(), snapshot.get(page));
    }
  }
  const notes = fs.readFileSync(path.join(root, 'public', 'cat', 'c-notes.html')).toString();
  assert.ok(notes.includes('<p>Brooks counted lines.' + reference('brooks', 'fnref-brooks', 1) + ' Again.' + reference('brooks', 'fnref-brooks.2', 1) + '</p>\n'));
  assert.ok(notes.includes(section([
    '<li id="fn-brooks">Frederick P. Brooks Jr., <em>The Mythical Man-Month</em>, <a href="c-notes/pdfs/mmm.pdf">PDF</a>. ' +
      backLink('fnref-brooks', ARROW) + ' ' + backLink('fnref-brooks.2', ARROW + '<sup>2</sup>') + '</li>',
  ]) + '\n<footer>'));
  assert.deepStrictEqual(idsIn(notes), ['fnref-brooks', 'fnref-brooks.2', 'fn-brooks']);
  assert.deepStrictEqual(logger.warnings, [
    'WARNING: Skipped 1 file(s):',
    '  - ' + path.join('cat', 'notes', 'n.md') + ': no frontmatter (--- block at the top of the file)',
  ]);
}
test('simulator: a single-language site builds with footnotes, other pages unchanged', buildsSiteWithFootnotes);

/**
 * Simulator: an end-to-end build of a small bilingual site, with footnotes in
 * both languages; each page numbers its own footnotes.
 *
 * @returns {void}
 */
function buildsBilingualSiteWithFootnotes() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html lang="{{lang}}">{{languageSwitch}}{{categories}}</html>',
    'templates/article.html': '<html lang="{{lang}}"><h1>{{title}}</h1>\n{{content}}\n</html>',
    'content/energy/de-energie.md': '---\npublish: true\ntitle: Energie\n---\n',
    'content/energy/en-energy.md': '---\npublish: true\ntitle: Energy\n---\n',
    'content/energy/grid/de-das-netz.md': '---\npublish: true\ntitle: Das Netz\n---\nDas Netz[^netz].\n\n[^netz]: Das _öffentliche_ Netz.',
    'content/energy/grid/en-the-grid.md': '---\npublish: true\ntitle: The Grid\n---\nThe grid[^grid].\n\n[^grid]: The _public_ grid.',
  });
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, languages: [{ code: 'de', path: '' }, { code: 'en', path: 'english' }] });

  assert.strictEqual(
    fs.readFileSync(path.join(root, 'public', 'energie', 'das-netz.html')).toString(),
    '<html lang="de"><h1>Das Netz</h1>\n<p>Das Netz' + reference('netz', 'fnref-netz', 1) + '.</p>\n' +
      section(['<li id="fn-netz">Das <em>öffentliche</em> Netz. ' + backLink('fnref-netz', ARROW) + '</li>']) + '\n</html>'
  );
  assert.strictEqual(
    fs.readFileSync(path.join(root, 'public', 'english', 'energy', 'the-grid.html')).toString(),
    '<html lang="en"><h1>The Grid</h1>\n<p>The grid' + reference('grid', 'fnref-grid', 1) + '.</p>\n' +
      section(['<li id="fn-grid">The <em>public</em> grid. ' + backLink('fnref-grid', ARROW) + '</li>']) + '\n</html>'
  );
  assert.deepStrictEqual(logger.warnings, []);
}
test('simulator: a bilingual site builds with footnotes in both languages', buildsBilingualSiteWithFootnotes);
