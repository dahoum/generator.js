'use strict';

/**
 * @file Tests for `background: true`, the title on a background of its own:
 * `{{background}}` in the article template becomes the class `title-background`.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');
const sister = require('../helpers/sister.js');

/**
 * An article template that shows where the class stands.
 * @type {string}
 */
const TEMPLATE = '<html><head></head><body><header class="hero {{background}}">{{title}}</header>{{content}}</body></html>';

/**
 * Build a site and read one of its pages.
 *
 * @param {string} root - The root directory.
 * @param {(Array<{code: string, path: string}>|null)} languages - The languages of a multilingual site, or null for a single-language site.
 * @param {string} page - The page inside the build directory, with forward slashes.
 * @returns {string} The built page.
 */
function buildPage(root, languages, page) {
  const options = { rootDir: root, siteUrl: 'https://example.com', logger: fixtures.recordingLogger() };
  if (languages !== null) {
    options.languages = languages;
  }
  generator.generateSite(options);
  return fs.readFileSync(path.join(root, 'public', page), 'utf8');
}

/**
 * The page of one article in the single-language example site.
 *
 * @param {string} line - The frontmatter line to test, ending in a new line, or an empty string for none.
 * @returns {string} The built page of the article.
 */
function singlePage(line) {
  const root = fixtures.makeSite();
  fixtures.writeFiles(root, {
    'templates/article.html': TEMPLATE,
    'content/cat/c-third/c.md': '---\npublish: true\ncategory: Cat\ntitle: C\n' + line + '---\nText.\n',
  });
  return buildPage(root, null, 'cat/c-third.html');
}

/**
 * The class of an article with `background: true`.
 *
 * @returns {void}
 */
function classIsFilled() {
  assert.ok(singlePage('background: true\n').includes('<header class="hero title-background">C</header>'));
}
test('background: true puts the class title-background into the template', classIsFilled);

/**
 * Only `true` sets the background.
 *
 * @returns {void}
 */
function classIsEmpty() {
  for (const line of ['', 'background:\n', 'background: false\n', 'background: yes\n', 'background: True\n']) {
    assert.ok(singlePage(line).includes('<header class="hero ">C</header>'), line);
  }
}
test('an article without background: true has no class', classIsEmpty);

/**
 * Each translation has its own background.
 *
 * @returns {void}
 */
function classInTranslations() {
  const root = fixtures.makeSite();
  sister.removeByList(path.join(root, 'content'));
  fixtures.writeFiles(root, {
    'templates/article.html': TEMPLATE,
    'content/cat/de-kat.md': '---\ntitle: Kat\n---\n',
    'content/cat/en-cat.md': '---\ntitle: Cat\n---\n',
    'content/cat/one/de-eins.md': '---\npublish: true\ntitle: Eins\nbackground: true\n---\nText.\n',
    'content/cat/one/en-one.md': '---\npublish: true\ntitle: One\n---\nText.\n',
  });
  const languages = [{ code: 'de', path: '' }, { code: 'en', path: 'english' }];
  assert.ok(buildPage(root, languages, 'kat/eins.html').includes('<header class="hero title-background">Eins</header>'));
  assert.ok(fs.readFileSync(path.join(root, 'public', 'english/cat/one.html'), 'utf8').includes('<header class="hero ">One</header>'));
}
test('a multilingual site reads background: in each translation', classInTranslations);
