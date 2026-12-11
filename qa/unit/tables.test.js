'use strict';

/**
 * @file Tests for the Markdown tables: the cells, the stars, the row Total and the score of an article.
 */

const assert = require('node:assert');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;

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
 * The HTML of the stars of a cell.
 *
 * @param {number} count - Stars shown, one to five.
 * @returns {string} HTML.
 */
function stars(count) {
  return '<span class="stars" title="' + String(count) + ' of 5"><span class="stars-on">' + '★'.repeat(count) +
    '</span><span class="stars-off">' + '☆'.repeat(5 - count) + '</span></span>';
}

/**
 * A table of one header row and some body rows, as the renderer writes it.
 *
 * @param {Array<string>} rows - The rows, each already `<tr>…</tr>`.
 * @returns {string} HTML.
 */
function table(rows) {
  return '<div class="table-wrap"><table>\n' + rows.join('\n') + '\n</table></div>';
}

/**
 * A table with a header, an alignment row, inline Markdown, links resolved like everywhere else and an escaped pipe.
 *
 * @returns {void}
 */
function simpleTable() {
  assert.strictEqual(
    render('| A | *B* |\n| :--- | ---: |\n| `x \\| y` | [doc](pdfs/a.pdf) **z** |'),
    table([
      '<tr><th>A</th><th><em>B</em></th></tr>',
      '<tr><td><code>x | y</code></td><td><a href="article/pdfs/a.pdf">doc</a> <strong>z</strong></td></tr>',
    ])
  );
}
test('a table renders its header, its rows and the inline Markdown of its cells', simpleTable);

/**
 * Pipes at the start and at the end of a row are optional; an escaped pipe at the end stays in the cell.
 *
 * @returns {void}
 */
function optionalPipes() {
  assert.strictEqual(
    render('A | B\n:-: | -\na | b \\|'),
    table(['<tr><th>A</th><th>B</th></tr>', '<tr><td>a</td><td>b |</td></tr>'])
  );
  assert.strictEqual(
    render('| A |\n| --- |\n| a |'),
    table(['<tr><th>A</th></tr>', '<tr><td>a</td></tr>'])
  );
}
test('a table needs no pipes at the ends of its rows', optionalPipes);

/**
 * A row with fewer cells gets empty cells; extra cells are dropped.
 *
 * @returns {void}
 */
function missingAndExtraCells() {
  assert.strictEqual(
    render('| A | B | C |\n|---|---|---|\n| a |\n| a | b | c | d | e |'),
    table([
      '<tr><th>A</th><th>B</th><th>C</th></tr>',
      '<tr><td>a</td><td></td><td></td></tr>',
      '<tr><td>a</td><td>b</td><td>c</td></tr>',
    ])
  );
}
test('a row with fewer cells is filled with empty cells, and extra cells are dropped', missingAndExtraCells);

/**
 * A table ends at the first line that is no row: an empty line or a line without a pipe.
 *
 * @returns {void}
 */
function tableEnds() {
  assert.strictEqual(
    render('Before\n| A |\n| - |\n| a |\nAfter \\| here\n\n| B |\n| - |\n\n| c |'),
    '<p>Before</p>\n' + table(['<tr><th>A</th></tr>', '<tr><td>a</td></tr>']) + '\n<p>After \\| here</p>\n' +
      table(['<tr><th>B</th></tr>']) + '\n<p>| c |</p>'
  );
}
test('a table ends at the first line that is no row', tableEnds);

/**
 * A table on the last lines of a body, and a table without rows.
 *
 * @returns {void}
 */
function tableAtTheEnd() {
  assert.strictEqual(render('| A | B |\n|--|--|'), table(['<tr><th>A</th><th>B</th></tr>']));
  assert.strictEqual(render('- item\n| A |\n|---|\n| a |'), '<ul>\n<li>item</li>\n</ul>\n' + table(['<tr><th>A</th></tr>', '<tr><td>a</td></tr>']));
}
test('a table at the end of the body, and a table after a list, render', tableAtTheEnd);

/**
 * Lines that are no table: a row without delimiter row, a delimiter row with another number of cells or other
 * characters, a line without pipe, and a row on the last line.
 *
 * @returns {void}
 */
function noTable() {
  assert.strictEqual(render('a | b\nc | d'), '<p>a | b</p>\n<p>c | d</p>');
  assert.strictEqual(render('a | b\n---'), '<p>a | b</p>\n<p>---</p>');
  assert.strictEqual(render('a | b | c\n--- | ---'), '<p>a | b | c</p>\n<p>--- | ---</p>');
  assert.strictEqual(render('a | b\n--- | x'), '<p>a | b</p>\n<p>--- | x</p>');
  assert.strictEqual(render('a | b\n--- | :'), '<p>a | b</p>\n<p>--- | :</p>');
  assert.strictEqual(render('a | b\n--- | ---x'), '<p>a | b</p>\n<p>--- | ---x</p>');
  assert.strictEqual(render('a | b\n--- | x---'), '<p>a | b</p>\n<p>--- | x---</p>');
  assert.strictEqual(render('a \\| b\n--- | ---'), '<p>a \\| b</p>\n<p>--- | ---</p>');
  assert.strictEqual(render('a\n---'), '<p>a</p>\n<p>---</p>');
  assert.strictEqual(render('a\n| --- |'), '<p>a</p>\n<p>| --- |</p>');
  assert.strictEqual(render('| a |\n---'), '<p>| a |</p>\n<p>---</p>');
  assert.strictEqual(render('a | b'), '<p>a | b</p>');
  assert.strictEqual(render('a | b\n\n--- | ---'), '<p>a | b</p>\n<p>--- | ---</p>');
}
test('lines without a delimiter row of dashes and as many cells stay paragraphs', noTable);

/**
 * One and five stars, stars alone in a cell, and the row Total.
 *
 * @returns {void}
 */
function starsAndTotal() {
  assert.strictEqual(
    render('| Feature | Oliva | Competitors |\n| --- | --- | --- |\n| a | * one | ***** five *now* |\n| b | ** | x |\n| c |'),
    table([
      '<tr><th>Feature</th><th>Oliva</th><th>Competitors</th></tr>',
      '<tr><td>a</td><td>' + stars(1) + 'one</td><td>' + stars(5) + 'five <em>now</em></td></tr>',
      '<tr><td>b</td><td>' + stars(2) + '</td><td>x</td></tr>',
      '<tr><td>c</td><td></td><td></td></tr>',
      '<tr class="total"><td>Total</td><td>★ 3</td><td>★ 5</td></tr>',
    ])
  );
}
test('one to five asterisks and a space at the start of a cell show stars, and the table ends with the row Total', starsAndTotal);

/**
 * Asterisks that are no stars: six, without a space, in the middle, and in the header.
 *
 * @returns {void}
 */
function noStars() {
  assert.strictEqual(
    render('| *** H | B |\n| --- | --- |\n| ****** six | ***bold*** |\n| a *** b | **strong** |'),
    table([
      '<tr><th>*** H</th><th>B</th></tr>',
      '<tr><td>' + generator.inline('****** six', String, generator.noFootnotes()) + '</td><td><strong><em>bold</strong></em></td></tr>',
      '<tr><td>a *** b</td><td><strong>strong</strong></td></tr>',
    ])
  );
}
test('six asterisks, asterisks without a space, in the middle or in the header show no stars and no row Total', noStars);

/**
 * Stars in the first column count for the row Total, which sums only the other columns.
 *
 * @returns {void}
 */
function starsInTheFirstColumn() {
  assert.strictEqual(
    render('| A | B |\n| --- | --- |\n| *** a | b |'),
    table([
      '<tr><th>A</th><th>B</th></tr>',
      '<tr><td>' + stars(3) + 'a</td><td>b</td></tr>',
      '<tr class="total"><td>Total</td><td>★ 0</td></tr>',
    ])
  );
}
test('stars in the first column give the table its row Total', starsInTheFirstColumn);

/**
 * `{{score}}` sums the stars of two tables by header, in the order of first appearance, and escapes the headers.
 *
 * @returns {void}
 */
function scoreOfTwoTables() {
  const html = render(
    'Intro\n\n{{score}}\n\n| F | Oliva | A & B |\n| - | - | - |\n| x | **** a | * b |\n\n' +
      '| F | Others | Oliva |\n| - | - | - |\n| y | | *** c |\n\n| F | Never |\n| - | - |\n| z | w |\n\n{{score}}'
  );
  const score = '<p class="score"><span class="score-side">Oliva <strong>★ 7</strong></span>' +
    '<span class="score-side">A &amp; B <strong>★ 1</strong></span>' +
    '<span class="score-side">Others <strong>★ 0</strong></span></p>';
  assert.ok(html.startsWith('<p>Intro</p>\n' + score + '\n<div class="table-wrap">'));
  assert.ok(html.endsWith('</table></div>\n' + score));
  assert.ok(!html.includes('Never <strong>'));
}
test('{{score}} sums the stars of every star table of the article by column header', scoreOfTwoTables);

/**
 * Without star tables, `{{score}}` leaves nothing; inside a sentence it stays as written.
 *
 * @returns {void}
 */
function scoreWithoutStars() {
  assert.strictEqual(render('a\n{{score}}\n| A | B |\n| - | - |\n| x | y |'), '<p>a</p>\n' + table(['<tr><th>A</th><th>B</th></tr>', '<tr><td>x</td><td>y</td></tr>']));
  assert.strictEqual(render('{{score}}'), '');
  assert.strictEqual(render('The {{score}} here'), '<p>The {{score}} here</p>');
}
test('{{score}} without star tables becomes nothing', scoreWithoutStars);
