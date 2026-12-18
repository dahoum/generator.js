'use strict';

/**
 * @file Tests for the three publication states of an article: `draft: true`, `preview: true` and `publish: true`.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const subject = require('../helpers/subject.js');
const fixtures = require('../helpers/fixtures.js');

const generator = subject.generator;

/**
 * The frontmatter of an article as the author writes it: the three lines one
 * under the other, each ending in two spaces, only the chosen one `true`.
 *
 * @param {string} chosen - `draft`, `preview` or `publish`, or an empty string for none.
 * @returns {string} The three lines, with a line end after each.
 */
function stateLines(chosen) {
  let lines = '';
  for (const state of ['draft', 'preview', 'publish']) {
    let value = '';
    if (state === chosen) {
      value = ' true';
    }
    lines += state + ':' + value + '  \n';
  }
  return lines;
}

/**
 * Read a built file.
 *
 * @param {string} root - Site root.
 * @param {string} relative - Path inside the build directory.
 * @returns {string} Contents.
 */
function built(root, relative) {
  return fs.readFileSync(path.join(root, 'public', relative), 'utf8');
}

/**
 * Whether a file exists in the build directory.
 *
 * @param {string} root - Site root.
 * @param {string} relative - Path inside the build directory.
 * @returns {boolean} True when the file exists.
 */
function isBuilt(root, relative) {
  return fs.existsSync(path.join(root, 'public', relative));
}

// ---------------------------------------------------------------------------
// The frontmatter
// ---------------------------------------------------------------------------

/**
 * The three lines with two spaces at their end and empty values: an empty value is no state, and only `true` sets one.
 *
 * @returns {void}
 */
function threeLines() {
  const fields = generator.parseFrontmatter(stateLines('publish') + 'title: T  ');
  assert.strictEqual(fields.draft, '');
  assert.strictEqual(fields.preview, '');
  assert.strictEqual(fields.publish, 'true');
  assert.strictEqual(fields.title, 'T');
  assert.deepStrictEqual(generator.markedStates(fields), ['publish']);
  assert.deepStrictEqual(generator.markedStates(generator.parseFrontmatter(stateLines(''))), []);
  assert.deepStrictEqual(generator.markedStates({ draft: 'yes', preview: 'false', publish: 'True' }), []);
  assert.deepStrictEqual(generator.markedStates({ publish: 'true', preview: 'true', draft: 'true' }), ['draft', 'preview', 'publish']);
  assert.deepStrictEqual(generator.markedStates({ publish: 'true', preview: 'true' }), ['preview', 'publish']);
  assert.deepStrictEqual(generator.PUBLICATION_STATES, ['draft', 'preview', 'publish']);
}
test('the three lines end in two spaces, an empty value sets no state, and only true sets one', threeLines);

/**
 * A draft is a file whose least public state is `draft`, or a file without a state.
 *
 * @returns {void}
 */
function drafts() {
  assert.strictEqual(generator.isDraft([]), true);
  assert.strictEqual(generator.isDraft(['draft']), true);
  assert.strictEqual(generator.isDraft(['draft', 'preview', 'publish']), true);
  assert.strictEqual(generator.isDraft(['preview', 'publish']), false);
  assert.strictEqual(generator.isDraft(['publish']), false);
  assert.deepStrictEqual(generator.draftResult(['draft']), { article: null, draft: true, skipReason: 'draft', marked: ['draft'] });
}
test('isDraft and draftResult', drafts);

/**
 * Both parsers: the three lines with exactly one `true`, none, and several; the less public state wins.
 *
 * @returns {void}
 */
function parsersChooseTheState() {
  /**
   * Parse an article of a single-language site.
   *
   * @param {string} lines - The state lines of the frontmatter.
   * @returns {Object} The parse result.
   */
  function single(lines) {
    return generator.parseArticleSource('---\n' + lines + 'category: C  \ntitle: T  \n---\nBody', 'f.md', '');
  }

  /**
   * Parse a translation of a multilingual site.
   *
   * @param {string} lines - The state lines of the frontmatter.
   * @returns {Object} The parse result.
   */
  function multilingual(lines) {
    return generator.parseTranslationSource('---\n' + lines + 'title: T  \n---\nBody', 'f.md', 'de');
  }
  const parsers = [single, multilingual];
  for (const parse of parsers) {
    const published = parse(stateLines('publish'));
    assert.strictEqual(published.article.preview, false);
    assert.strictEqual(published.article.title, 'T');
    assert.deepStrictEqual(published.marked, ['publish']);

    const preview = parse(stateLines('preview'));
    assert.strictEqual(preview.article.preview, true);
    assert.deepStrictEqual(preview.marked, ['preview']);

    assert.deepStrictEqual(parse(stateLines('draft')), { article: null, draft: true, skipReason: 'draft', marked: ['draft'] });
    assert.deepStrictEqual(parse(stateLines('')), { article: null, draft: true, skipReason: 'draft', marked: [] });
    assert.deepStrictEqual(parse(''), { article: null, draft: true, skipReason: 'draft', marked: [] });

    const all = parse('draft: true  \npreview: true  \npublish: true  \n');
    assert.deepStrictEqual(all, { article: null, draft: true, skipReason: 'draft', marked: ['draft', 'preview', 'publish'] });
    assert.strictEqual(parse('draft: true\npublish: true\n').draft, true);

    const previewAndPublish = parse('draft:  \npreview: true  \npublish: true  \n');
    assert.strictEqual(previewAndPublish.article.preview, true);
    assert.deepStrictEqual(previewAndPublish.marked, ['preview', 'publish']);
  }
}
test('both parsers: publish alone publishes, preview wins over publish, draft wins over both, none is a draft', parsersChooseTheState);

/**
 * The collection notes a draft, a file without a state, a file with several states and a file that cannot be published.
 *
 * @returns {void}
 */
function notingResults() {
  const collection = { articles: [], drafts: [], unmarked: [], conflicts: [], skipped: [] };
  generator.noteParseResult(collection, 'a.md', { article: null, draft: true, skipReason: 'draft', marked: ['draft'] });
  generator.noteParseResult(collection, 'b.md', { article: null, draft: true, skipReason: 'draft', marked: [] });
  generator.noteParseResult(collection, 'c.md', { article: null, draft: true, skipReason: 'draft', marked: ['draft', 'publish'] });
  generator.noteParseResult(collection, 'd.md', { article: null, draft: false, skipReason: 'why', marked: ['publish'] });
  generator.noteParseResult(collection, 'e.md', { article: generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\n---\n', 'e.md', '').article, draft: false, skipReason: '', marked: ['preview', 'publish'] });
  generator.noteParseResult(collection, 'f.md', { article: generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\n---\n', 'f.md', '').article, draft: false, skipReason: '', marked: ['publish'] });
  assert.deepStrictEqual(collection, {
    articles: [],
    drafts: ['a.md', 'c.md'],
    unmarked: ['b.md'],
    conflicts: [
      { file: 'c.md', marked: ['draft', 'publish'] },
      { file: 'e.md', marked: ['preview', 'publish'] },
    ],
    skipped: [{ file: 'd.md', reason: 'why' }],
  });
}
test('noteParseResult sorts drafts, files without a state, files with several and files that cannot be published', notingResults);

/**
 * The build warns about files without a state and about files with several, and names each file.
 *
 * @returns {void}
 */
function reportingStates() {
  const logger = fixtures.recordingLogger();
  generator.reportCollection(
    {
      articles: [],
      drafts: [],
      unmarked: [path.join('/site', 'content', 'a', 'x.md'), path.join('/site', 'content', 'b', 'y.md')],
      conflicts: [
        { file: path.join('/site', 'content', 'c', 'z.md'), marked: ['draft', 'preview', 'publish'] },
        { file: path.join('/site', 'content', 'd', 'w.md'), marked: ['preview', 'publish'] },
      ],
      skipped: [],
    },
    { contentDir: path.join('/site', 'content'), logger: logger }
  );
  assert.deepStrictEqual(logger.logs, []);
  assert.deepStrictEqual(logger.warnings, [
    'WARNING: Skipped 2 file(s) without draft: true, preview: true or publish: true, which are drafts:',
    '  - ' + path.join('a', 'x.md'),
    '  - ' + path.join('b', 'y.md'),
    'WARNING: ' + path.join('c', 'z.md') + ' sets draft: true and preview: true and publish: true; the least public counts: draft.',
    'WARNING: ' + path.join('d', 'w.md') + ' sets preview: true and publish: true; the least public counts: preview.',
  ]);
}
test('reportCollection warns about files without a state and files with several', reportingStates);

// ---------------------------------------------------------------------------
// The preview page and the list of previews
// ---------------------------------------------------------------------------

/**
 * The robots line goes right after the start tag of the head, or at the top of a page without head.
 *
 * @returns {void}
 */
function robotsLine() {
  assert.strictEqual(generator.PREVIEW_ROBOTS, '<meta name="robots" content="noindex, nofollow">');
  assert.strictEqual(
    generator.previewPage('<html><HEAD lang="de"><title>T</title></HEAD></html>'),
    '<html><HEAD lang="de">\n<meta name="robots" content="noindex, nofollow"><title>T</title></HEAD></html>'
  );
  assert.strictEqual(generator.previewPage('<p>No head</p>'), '<meta name="robots" content="noindex, nofollow">\n<p>No head</p>');
}
test('previewPage puts the robots line into the head, or on top of a page without head', robotsLine);

/**
 * The addresses of the previews, one per line after a heading; nothing without previews.
 *
 * @returns {void}
 */
function listingPreviews() {
  const quiet = fixtures.recordingLogger();
  generator.reportPreviews([], quiet);
  assert.deepStrictEqual(quiet.logs, []);
  const logger = fixtures.recordingLogger();
  generator.reportPreviews(['https://example.com/a.html', 'https://example.com/b/c.html'], logger);
  assert.deepStrictEqual(logger.logs, [
    '2 preview page(s), listed nowhere and not indexed:',
    'https://example.com/a.html',
    'https://example.com/b/c.html',
  ]);
  assert.deepStrictEqual(logger.warnings, []);
}
test('reportPreviews prints the address of every preview, one per line', listingPreviews);

// ---------------------------------------------------------------------------
// A single-language site
// ---------------------------------------------------------------------------

/**
 * A single-language site with a published article and a preview in every place that lists articles: the table of
 * contents, a list of sections, a list of dated articles, the newest dated article, and the home article.
 *
 * @returns {string} The site's root directory.
 */
function makeSingleLanguageSite() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': fixtures.INDEX_TEMPLATE + '\n{{latest:updates}}\n<ul>\n{{dated:updates}}\n</ul>',
    'templates/article.html': fixtures.ARTICLE_TEMPLATE,
    'templates/capabilities.html': '<html><head><title>C</title></head><body>{{categories}}<ul>\n{{sections:capabilities/portal}}\n</ul></body></html>',
    'content/home/start/README.md': '---\n' + stateLines('preview') + 'category: Home\ntitle: Welcome\ntoc: false\n---\nHello.',
    'content/cat/public/README.md': '---\n' + stateLines('publish') + 'category: Cat\ntitle: Public\n---\nText',
    'content/cat/secret/README.md': '---\n' + stateLines('preview') + 'category: Cat\ntitle: Secret\n---\nNot yet listed',
    'content/hidden/only/README.md': '---\n' + stateLines('preview') + 'category: Hidden\ntitle: Only preview\n---\nAlone',
    'content/cat/old/README.md': '---\ncategory: Cat\ntitle: Old\n---\nNo state',
    'content/cat/both/README.md': '---\ndraft:  \npreview: true  \npublish: true  \ncategory: Cat\ntitle: Both\n---\nPreview',
    'content/capabilities/portal/login/README.md': '---\n' + stateLines('publish') + 'title: Login\n---\nLogin',
    'content/capabilities/portal/coming/README.md': '---\n' + stateLines('preview') + 'title: Coming\n---\nSoon',
    'content/updates/2026/12/01/first/README.md': '---\n' + stateLines('publish') + 'title: First\n---\nThe first update.',
    'content/updates/2026/12/10/second/README.md': '---\n' + stateLines('preview') + 'title: Second\n---\nThe second update.',
  });
  return root;
}

/**
 * A preview is built at its address with the robots line, and listed nowhere; the build prints its address at the end.
 *
 * @returns {void}
 */
function singleLanguagePreviews() {
  const root = makeSingleLanguageSite();
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger });

  const secret = built(root, 'cat/secret.html');
  assert.match(secret, /<head>\n<meta name="robots" content="noindex, nofollow">\n/);
  assert.match(secret, /<h1>Secret<\/h1>/);
  assert.match(built(root, 'cat/both.html'), /noindex, nofollow/);
  assert.match(built(root, 'home/start.html'), /noindex, nofollow/);
  assert.match(built(root, 'capabilities/portal/coming.html'), /noindex, nofollow/);
  assert.match(built(root, 'updates/2026/12/10/second.html'), /noindex, nofollow/);
  assert.doesNotMatch(built(root, 'cat/public.html'), /robots/);
  assert.doesNotMatch(built(root, 'updates/2026/12/01/first.html'), /robots/);
  assert.strictEqual(isBuilt(root, 'cat/old.html'), false);

  const index = built(root, 'index.html');
  assert.match(index, /<a href="cat\/public.html">Public<\/a>/);
  assert.doesNotMatch(index, /secret|both|Hidden|Welcome|Hello|Second|second/);
  assert.match(index, /<a class="update-preview" href="updates\/2026\/12\/01\/first.html">/);
  assert.match(index, /<a class="home-update-name" href="updates\/2026\/12\/01\/first.html">First<\/a>/);

  const capabilities = built(root, 'capabilities.html');
  assert.match(capabilities, /<a href="capabilities\/portal\/login.html">Login<\/a>/);
  assert.match(capabilities, /<a href="cat\/public.html">Public<\/a>/);
  assert.doesNotMatch(capabilities, /coming|Coming|secret|Hidden/);

  const titles = [];
  for (const article of result.articles) {
    titles.push(article.title);
  }
  assert.deepStrictEqual(titles.sort(), ['Both', 'Coming', 'First', 'Login', 'Only preview', 'Public', 'Second', 'Secret', 'Welcome']);
  assert.deepStrictEqual(result.previews, [
    'https://example.com/capabilities/portal/coming.html',
    'https://example.com/cat/both.html',
    'https://example.com/cat/secret.html',
    'https://example.com/hidden/only.html',
    'https://example.com/home/start.html',
    'https://example.com/updates/2026/12/10/second.html',
  ]);
  const heading = logger.logs.indexOf('6 preview page(s), listed nowhere and not indexed:');
  assert.strictEqual(heading, logger.logs.length - 7);
  assert.deepStrictEqual(logger.logs.slice(heading + 1), result.previews);
  assert.ok(logger.warnings.includes('WARNING: ' + path.join('cat', 'both', 'README.md') + ' sets preview: true and publish: true; the least public counts: preview.'));
  assert.ok(logger.warnings.includes('  - ' + path.join('cat', 'old', 'README.md')));
}
test('single-language site: a preview is built with the robots line, listed nowhere, and its address printed at the end', singleLanguagePreviews);

/**
 * A site whose articles are all drafts or without a state builds nothing, as a site without articles.
 *
 * @returns {void}
 */
function nothingToBuild() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': fixtures.INDEX_TEMPLATE,
    'templates/article.html': fixtures.ARTICLE_TEMPLATE,
    'content/cat/a/README.md': '---\n' + stateLines('') + 'category: Cat\ntitle: A\n---\n',
    'content/cat/b/README.md': '---\n' + stateLines('draft') + 'category: Cat\ntitle: B\n---\n',
  });
  const logger = fixtures.recordingLogger();
  assert.strictEqual(generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger }), null);
  assert.strictEqual(fs.existsSync(path.join(root, 'public')), false);
  assert.deepStrictEqual(logger.logs, ['Skipped 1 draft(s):', '  - ' + path.join('cat', 'b', 'README.md'), 'No publishable .md files found in ' + path.join(root, 'content') + '/']);
}
test('a site of drafts and files without a state builds nothing', nothingToBuild);

// ---------------------------------------------------------------------------
// A multilingual site
// ---------------------------------------------------------------------------

/**
 * Article template of the multilingual tests.
 * @type {string}
 */
const MULTILINGUAL_ARTICLE = [
  '<html lang="{{lang}}"><head><title>{{title}}</title>',
  '{{alternateLinks}}</head>',
  '<body>{{languageSwitch}}{{content}}</body></html>',
].join('\n');

/**
 * Index template of the multilingual tests.
 * @type {string}
 */
const MULTILINGUAL_INDEX = [
  '<html lang="{{lang}}"><head>{{alternateLinks}}</head>',
  '<body><h1>{{homeTitle}}</h1><p>{{homeParagraph1}}</p>{{categories}}',
  '{{latest:updates}}<ul>{{dated:updates}}</ul>',
  '<a href="{{link:energy/storage}}">Storage</a></body></html>',
].join('\n');

/**
 * A bilingual site: German at the top, English in `english/`.
 *
 * @returns {string} The site's root directory.
 */
function makeMultilingualSite() {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': MULTILINGUAL_INDEX,
    'templates/article.html': MULTILINGUAL_ARTICLE,
    'content/energy/de-energie.md': '---\ntitle: Energie\n---\n',
    'content/energy/en-energy.md': '---\ntitle: Energy\n---\n',
    'content/energy/grid/de-das-netz.md': '---\n' + stateLines('publish') + 'title: Das Netz\n---\nDE',
    'content/energy/grid/en-the-grid.md': '---\n' + stateLines('publish') + 'title: The Grid\n---\nEN',
    'content/energy/storage/de-speicher.md': '---\n' + stateLines('publish') + 'title: Speicher\n---\nDE',
    'content/energy/storage/en-storage.md': '---\n' + stateLines('preview') + 'title: Storage\n---\nEN',
    'content/energy/storage/images/s.jpg': fixtures.cameraJpeg(1),
    'content/updates/de-neues.md': '---\ntitle: Neues\n---\n',
    'content/updates/en-news.md': '---\ntitle: News\n---\n',
    'content/updates/2026/12/01/first/en-first.md': '---\n' + stateLines('publish') + 'title: First\n---\nOne.',
    'content/updates/2026/12/10/second/en-second.md': '---\n' + stateLines('preview') + 'title: Second\n---\nTwo.',
    'content/updates/draft/en-later.md': '---\n' + stateLines('preview') + 'title: Later\n---\nUndated preview.',
    'content/home/start/de-start.md': '---\n' + stateLines('preview') + 'title: Start\nhome: true\n---\nHallo.',
    'content/home/start/en-start.md': '---\n' + stateLines('publish') + 'title: Home\nhome: true\n---\nHello.',
  });
  return root;
}

/**
 * A preview translation is built with the robots line, and named by no list, no link, no language switch and no
 * alternate link of a published page; its own language switch names the published translation.
 *
 * @returns {void}
 */
function multilingualPreviews() {
  const root = makeMultilingualSite();
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({
    rootDir: root,
    siteUrl: 'https://example.com',
    logger: logger,
    languages: [
      { code: 'de', path: '' },
      { code: 'en', path: 'english' },
    ],
  });

  const storageEn = built(root, 'english/energy/storage.html');
  assert.match(storageEn, /<head>\n<meta name="robots" content="noindex, nofollow"><title>Storage<\/title>/);
  assert.match(storageEn, /<a href="..\/..\/energie\/speicher.html" hreflang="de" lang="de">DE<\/a><span aria-current="page">EN<\/span>/);
  assert.match(storageEn, /hreflang="en" href="https:\/\/example.com\/english\/energy\/storage.html"/);

  const storageDe = built(root, 'energie/speicher.html');
  assert.doesNotMatch(storageDe, /robots|english|nav class="language-switch"|alternate/);
  const gridDe = built(root, 'energie/das-netz.html');
  assert.match(gridDe, /english\/energy\/the-grid.html/);

  const indexEn = built(root, 'english/index.html');
  assert.match(indexEn, /<h1>Home<\/h1><p>Hello.<\/p>/);
  assert.match(indexEn, /the-grid.html/);
  assert.doesNotMatch(indexEn, /storage.html|Second|second|Later/);
  assert.match(indexEn, /{{link:energy\/storage}}/);
  assert.match(indexEn, /<a class="update-preview" href="news\/2026\/12\/01\/first.html">/);

  const indexDe = built(root, 'index.html');
  assert.match(indexDe, /<h1>{{homeTitle}}<\/h1>/);
  assert.doesNotMatch(indexDe, /Hallo/);
  assert.match(indexDe, /<a href="energie\/speicher.html">Storage<\/a>/);
  assert.strictEqual(isBuilt(root, 'start.html'), false);
  assert.match(built(root, 'english/news/2026/12/10/second.html'), /noindex, nofollow/);
  assert.match(built(root, 'english/news/later.html'), /noindex, nofollow/);
  assert.strictEqual(isBuilt(root, 'media/energy/storage/images/s.jpg'), true);

  assert.deepStrictEqual(result.previews, [
    'https://example.com/english/energy/storage.html',
    'https://example.com/english/news/2026/12/10/second.html',
    'https://example.com/english/news/later.html',
  ]);
  assert.deepStrictEqual(logger.logs.slice(-4), ['3 preview page(s), listed nowhere and not indexed:'].concat(result.previews));
  assert.ok(logger.warnings.includes('  - ' + path.join('home', 'start', 'de-start.md') + ': a home article has no page of its own, and preview: true keeps it off the home page'));
}
test('multilingual site: a preview is built with the robots line and named by no published page', multilingualPreviews);
