'use strict';

/**
 * @file Tests for the drop cap: a paragraph whose first letter stands in two
 * underscores, `__W__hile`, gets the class `drop-cap`.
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
 * One letter in two underscores, of any alphabet, and alone as a word.
 *
 * @returns {void}
 */
function letterIsDropCap() {
  assert.strictEqual(render('__W__hile _some_ sleep'), '<p class="drop-cap">While <em>some</em> sleep</p>');
  assert.strictEqual(render('__Ü__ber'), '<p class="drop-cap">Über</p>');
  assert.strictEqual(render('__I__ am mad'), '<p class="drop-cap">I am mad</p>');
  assert.strictEqual(render('One\n\n__T__wo\n\nThree'), '<p>One</p>\n<p class="drop-cap">Two</p>\n<p>Three</p>');
}
test('a first letter in two underscores is a drop cap', letterIsDropCap);

/**
 * Everything else stays as it was.
 *
 * @returns {void}
 */
function otherTextStays() {
  assert.strictEqual(render('__While__ some'), '<p><strong>While</strong> some</p>');
  assert.strictEqual(render('**W**hile'), '<p><strong>W</strong>hile</p>');
  assert.strictEqual(render('a __W__hile'), '<p>a __W__hile</p>');
  assert.strictEqual(render('__1__st'), '<p>__1__st</p>');
  assert.strictEqual(render('## __W__hile'), '<h2>__W__hile</h2>');
}
test('two underscores anywhere else are no drop cap', otherTextStays);

/**
 * A paragraph in a quote is a paragraph too.
 *
 * @returns {void}
 */
function quoteHasDropCap() {
  assert.strictEqual(render('> __T__he power'), '<blockquote>\n<p class="drop-cap">The power</p>\n</blockquote>');
}
test('a paragraph in a quote can have a drop cap', quoteHasDropCap);

/**
 * The home page and the preview of a dated article show the letter without its underscores.
 *
 * @returns {void}
 */
function plainElsewhere() {
  assert.strictEqual(generator.introOfBody('__W__hile some'), 'While some');
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'templates/index.html': '<html><head></head><body><p>{{homeParagraph1}}</p></body></html>',
    'content/home/home.md': '---\npublish: true\ncategory: Home\ntitle: Home\n---\n__W__hile some\n',
  });
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger() });
  assert.ok(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8').includes('<p>While some</p>'));
}
test('the home page and the preview of a dated article show no underscores', plainElsewhere);
