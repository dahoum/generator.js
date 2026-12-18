'use strict';

/**
 * @file Tests for dated content: `content/<section>/<yyyy>/<mm>/<dd>/<article>/`,
 * the `updated:` field, the date placeholders of the article template and the
 * list `{{dated:section}}`, in single-language and in multilingual sites.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const generator = require('../helpers/subject.js').generator;
const fixtures = require('../helpers/fixtures.js');

/**
 * The days of the months of a year that is no leap year.
 * @type {Array<number>}
 */
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Whether a function throws an error whose message holds every given text.
 *
 * @param {Function} action - The function to call.
 * @param {Array<*>} args - Its arguments.
 * @param {Array<string>} texts - Texts the message must hold.
 * @returns {void}
 */
function assertFails(action, args, texts) {
  /**
   * Run the function.
   *
   * @returns {void}
   */
  function run() {
    action.apply(null, args);
  }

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

  assert.throws(run, check);
}

/**
 * A content directory in a temporary site, with the given files.
 *
 * @param {Object<string, string>} files - Paths below `content/` with their contents.
 * @returns {string} The content directory.
 */
function contentWith(files) {
  const root = fixtures.tempDir();
  const prefixed = {};
  for (const name of Object.keys(files)) {
    prefixed[path.join('content', name)] = files[name];
  }
  fixtures.writeFiles(root, prefixed);
  return path.join(root, 'content');
}

// ---------------------------------------------------------------------------
// The calendar
// ---------------------------------------------------------------------------

/**
 * Leap years follow the Gregorian rule.
 *
 * @returns {void}
 */
function leapYears() {
  assert.strictEqual(generator.isLeapYear(2024), true);
  assert.strictEqual(generator.isLeapYear(2023), false);
  assert.strictEqual(generator.isLeapYear(1900), false);
  assert.strictEqual(generator.isLeapYear(2000), true);
  assert.strictEqual(generator.isLeapYear(2100), false);
}
test('isLeapYear follows the Gregorian rule', leapYears);

/**
 * Every month has its days, February depends on the year.
 *
 * @returns {void}
 */
function monthLengths() {
  for (let month = 1; month <= 12; month += 1) {
    assert.strictEqual(generator.daysInMonth(2023, month), MONTH_LENGTHS[month - 1], String(month));
  }
  assert.strictEqual(generator.daysInMonth(2024, 2), 29);
  assert.strictEqual(generator.daysInMonth(2024, 1), 31);
}
test('daysInMonth knows every month and the leap day', monthLengths);

/**
 * Only real dates are dates: the last day of each month, and not the day after.
 *
 * @returns {void}
 */
function calendarDates() {
  for (let month = 1; month <= 12; month += 1) {
    assert.strictEqual(generator.isCalendarDate(2023, month, MONTH_LENGTHS[month - 1]), true, String(month));
    assert.strictEqual(generator.isCalendarDate(2023, month, MONTH_LENGTHS[month - 1] + 1), false, String(month));
    assert.strictEqual(generator.isCalendarDate(2023, month, 1), true, String(month));
    assert.strictEqual(generator.isCalendarDate(2023, month, 0), false, String(month));
  }
  assert.strictEqual(generator.isCalendarDate(2024, 2, 29), true);
  assert.strictEqual(generator.isCalendarDate(2023, 2, 29), false);
  assert.strictEqual(generator.isCalendarDate(2023, 0, 1), false);
  assert.strictEqual(generator.isCalendarDate(2023, 13, 1), false);
}
test('isCalendarDate accepts real dates only', calendarDates);

// ---------------------------------------------------------------------------
// updated:
// ---------------------------------------------------------------------------

/**
 * The field `updated:` is a date written `yyyy-mm-dd`, or empty.
 *
 * @returns {void}
 */
function updatedField() {
  assert.strictEqual(generator.parseUpdated('', 'a.md'), '');
  assert.strictEqual(generator.parseUpdated('2026-12-06', 'a.md'), '2026-12-06');
  assert.strictEqual(generator.parseUpdated('2024-02-29', 'a.md'), '2024-02-29');
  for (const bad of ['2023-02-29', '2026-13-01', '2026-00-10', '2026-12-32', '2026-1-06', '26-12-06', '2026-12-06x', 'x2026-12-06', '6 December 2026', '2026/12/06']) {
    assertFails(generator.parseUpdated, [bad, '/c/a.md'], ['/c/a.md', 'updated: "' + bad + '" is not a date', 'yyyy-mm-dd']);
  }
}
test('parseUpdated accepts a real date as yyyy-mm-dd and names the file otherwise', updatedField);

/**
 * Both kinds of articles read `updated:`; an invalid value stops the build, a draft is not read that far.
 *
 * @returns {void}
 */
function updatedInArticles() {
  const single = generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\nupdated: 2026-12-08\n---\nBody', '/c/a.md', '');
  assert.strictEqual(single.article.updated, '2026-12-08');
  assert.strictEqual(single.article.date, '');
  assert.strictEqual(generator.parseArticleSource('---\npublish: true\ncategory: C\ntitle: T\n---\nBody', '/c/a.md', '').article.updated, '');
  const translation = generator.parseTranslationSource('---\npublish: true\ntitle: T\nupdated: 2026-12-08\n---\nBody', '/c/de-a.md', 'de');
  assert.strictEqual(translation.article.updated, '2026-12-08');
  assert.strictEqual(generator.parseTranslationSource('---\npublish: true\ntitle: T\n---\n', '/c/de-a.md', 'de').article.updated, '');
  assertFails(generator.parseArticleSource, ['---\npublish: true\ncategory: C\ntitle: T\nupdated: soon\n---\n', '/c/a.md', ''], ['/c/a.md', 'updated: "soon"']);
  assertFails(generator.parseTranslationSource, ['---\npublish: true\ntitle: T\nupdated: 2026-02-30\n---\n', '/c/de-a.md', 'de'], ['/c/de-a.md', 'updated: "2026-02-30"']);
  assert.strictEqual(generator.parseArticleSource('---\ncategory: C\ntitle: T\nupdated: soon\ndraft: true\n---\n', '/c/a.md', '').draft, true);
}
test('articles read updated:, and an invalid value stops the build', updatedInArticles);

// ---------------------------------------------------------------------------
// The date from the path
// ---------------------------------------------------------------------------

/**
 * Undated paths stay undated: a folder is a date only when it has exactly four digits and stands directly under a section.
 *
 * @returns {void}
 */
function undatedPaths() {
  const content = path.join('/r', 'content');
  for (const relative of [
    ['README.md'],
    ['updates', 'README.md'],
    ['updates', 'hardware', 'README.md'],
    ['2026', '12', '06', 'weekly-update', 'README.md'],
    ['updates', '202', 'README.md'],
    ['updates', '20266', 'README.md'],
    ['updates', '2026.md'],
    ['updates', 'a2026', 'x', 'README.md'],
    ['updates', '2026a', 'x', 'README.md'],
    ['updates', 'hardware', '2026', '12', '06', 'x', 'README.md'],
  ]) {
    assert.strictEqual(generator.datedPathDate(content, path.join.apply(path, [content].concat(relative))), '', relative.join('/'));
  }
}
test('datedPathDate leaves undated paths alone', undatedPaths);

/**
 * A dated path gives its date.
 *
 * @returns {void}
 */
function datedPaths() {
  const content = path.join('/r', 'content');
  assert.strictEqual(generator.datedPathDate(content, path.join(content, 'updates', '2026', '12', '06', 'weekly-update', 'README.md')), '2026-12-06');
  assert.strictEqual(generator.datedPathDate(content, path.join(content, 'u', '2024', '02', '29', 'a', 'b.md')), '2024-02-29');
}
test('datedPathDate reads the date of a dated path', datedPaths);

/**
 * A folder of four digits under a section that does not lead to a month, a day, an article folder and a file stops the build.
 *
 * @returns {void}
 */
function brokenDatedPaths() {
  const content = path.join('/r', 'content');
  for (const relative of [
    ['updates', '2026', 'README.md'],
    ['updates', '2026', '12', 'README.md'],
    ['updates', '2026', '12', '06', 'README.md'],
    ['updates', '2026', 'x', '06', 'a', 'README.md'],
    ['updates', '2026', '12', 'x', 'a', 'README.md'],
    ['updates', '2026', '1', '06', 'a', 'README.md'],
    ['updates', '2026', '12', '6', 'a', 'README.md'],
    ['updates', '2026', '123', '06', 'a', 'README.md'],
    ['updates', '2026', '12', '061', 'a', 'README.md'],
    ['updates', '2026', '12', '06', 'a', 'images', 'README.md'],
  ]) {
    assertFails(generator.datedPathDate, [content, path.join.apply(path, [content].concat(relative))], ['Dated content: content/' + relative.join('/'), 'does not fit content/<section>/<yyyy>/<mm>/<dd>/<article>/<file>.md. A folder of four digits directly under a section starts a date: a month of two digits, a day of two digits and an article folder follow.']);
  }
}
test('datedPathDate stops the build for a path that does not fit the structure', brokenDatedPaths);

/**
 * A date that is no real date stops the build, naming the folder.
 *
 * @returns {void}
 */
function impossibleDates() {
  const content = path.join('/r', 'content');
  for (const date of [['2026', '13', '06'], ['2026', '00', '06'], ['2026', '02', '30'], ['2023', '02', '29'], ['2026', '12', '00'], ['2026', '12', '32']]) {
    assertFails(generator.datedPathDate, [content, path.join(content, 'updates', date[0], date[1], date[2], 'a', 'README.md')], ['Dated content: content/updates/' + date.join('/') + '/ is not a calendar date.']);
  }
}
test('datedPathDate stops the build for a date that is not on the calendar', impossibleDates);

/**
 * The messages name the content directory as it is called, and use forward slashes.
 *
 * @returns {void}
 */
function contentPaths() {
  assert.strictEqual(generator.contentPath(path.join('/r', 'content'), path.join('/r', 'content', 'a', 'b')), 'content/a/b');
  assert.strictEqual(generator.contentPath(path.join('/r', 'texts'), path.join('/r', 'texts', 'a')), 'texts/a');
  assert.strictEqual(generator.dateFolders('2026-12-06'), '2026/12/06');
  assert.strictEqual(generator.dateFolders(''), '');
}
test('contentPath names a path of the content directory', contentPaths);

/**
 * The article folders of dated content in a multilingual site: months, days and articles, in order.
 *
 * @returns {void}
 */
function datedFoldersOfASection() {
  const content = contentWith({
    'updates/2026/12/06/b/de-b.md': 'x',
    'updates/2026/12/06/a/de-a.md': 'x',
    'updates/2026/11/04/c/de-c.md': 'x',
    'updates/2026/12/06/ignored.txt': 'x',
    'updates/2026/.DS_Store': 'x',
    'updates/2026/12/.DS_Store': 'x',
  });
  const sectionDir = path.join(content, 'updates');
  const found = generator.datedArticleFolders(content, sectionDir, '2026');
  assert.deepStrictEqual(found, [
    { date: '2026-11-04', name: 'c', dir: path.join(sectionDir, '2026', '11', '04', 'c'), path: '2026/11/04' },
    { date: '2026-12-06', name: 'a', dir: path.join(sectionDir, '2026', '12', '06', 'a'), path: '2026/12/06' },
    { date: '2026-12-06', name: 'b', dir: path.join(sectionDir, '2026', '12', '06', 'b'), path: '2026/12/06' },
  ]);
}
test('datedArticleFolders lists the articles of every day, in order', datedFoldersOfASection);

/**
 * Anything that does not fit the structure stops the build, at every level.
 *
 * @returns {void}
 */
function brokenDatedFolders() {
  const cases = [
    ['updates/2026/december/a/de-a.md', 'content/updates/2026/december does not fit'],
    ['updates/2026/12/sixth/a/de-a.md', 'content/updates/2026/12/sixth does not fit'],
    ['updates/2026/notes.md', 'content/updates/2026/notes.md does not fit'],
    ['updates/2026/12/notes.md', 'content/updates/2026/12/notes.md does not fit'],
    ['updates/2026/12/06/notes.md', 'content/updates/2026/12/06/notes.md does not fit'],
    ['updates/2026/13/06/a/de-a.md', 'content/updates/2026/13/06/ is not a calendar date.'],
    ['updates/2026/02/29/a/de-a.md', 'content/updates/2026/02/29/ is not a calendar date.'],
  ];
  for (const entry of cases) {
    const content = contentWith({ [entry[0]]: 'x' });
    assertFails(generator.collectMultilingual, [content, ['de', 'en']], ['Dated content: ' + entry[1]]);
  }
}
test('collectMultilingual stops the build for dated folders that do not fit', brokenDatedFolders);

// ---------------------------------------------------------------------------
// The words of a date
// ---------------------------------------------------------------------------

/**
 * A date is written in the language of the page; English the British way.
 *
 * @returns {void}
 */
function displayedDates() {
  assert.strictEqual(generator.displayDate('2026-12-06', 'en'), '6 December 2026');
  assert.strictEqual(generator.displayDate('2026-01-01', 'en'), '1 January 2026');
  assert.strictEqual(generator.displayDate('2026-12-31', 'en'), '31 December 2026');
  assert.strictEqual(generator.displayDate('2026-12-06', 'de'), '6. Dezember 2026');
  assert.strictEqual(generator.displayDate('2026-12-06', 'fr'), '6 décembre 2026');
  assert.strictEqual(generator.displayDate('0099-03-01', 'en'), '1 March 99');
}
test('displayDate writes a date in the language of the page', displayedDates);

/**
 * A code that is no language falls back to British English, whatever the language of the computer.
 *
 * @returns {void}
 */
function unknownLanguages() {
  assert.strictEqual(generator.displayDate('2026-12-06', 'de_DE'), '6 December 2026');
  assert.strictEqual(generator.displayDate('2026-12-06', ''), '6 December 2026');
  assert.strictEqual(generator.displayDate('2026-12-06', 'zz'), '6 December 2026');
  assert.strictEqual(generator.dateLocale('en'), 'en-GB');
  assert.strictEqual(generator.dateLocale('de'), 'de');
  assert.strictEqual(generator.dateFormatter('de_DE', { month: 'short' }).format(new Date('2026-12-06')), 'Dec');
  assert.strictEqual(generator.dateFormatter('de', { month: 'short' }).format(new Date('2026-12-06')), 'Dez');
}
test('dateFormatter falls back to British English', unknownLanguages);

/**
 * The formatter reads the date in UTC, so the day never moves with the time zone of the computer.
 *
 * @returns {void}
 */
function formatterZone() {
  const formatter = generator.dateFormatter('en', { day: 'numeric', timeZone: 'Pacific/Kiritimati' });
  assert.strictEqual(formatter.format(new Date('2026-12-06')), '6');
  assert.strictEqual(generator.dateFormatter('en', { day: 'numeric' }).resolvedOptions().timeZone, 'UTC');
}
test('dateFormatter formats in UTC unless asked otherwise', formatterZone);

/**
 * The template lines of a date field are filled, or removed without a trace.
 *
 * @returns {void}
 */
function dateFields() {
  const template = 'a\n<time datetime="{{dateIso}}">{{date}}</time>\nb {{title}}\n<p>Corrected {{updated}}</p>\n<i>{{updatedIso}}</i>\nc';
  assert.strictEqual(
    generator.fillDateFields(template, 'date', '2026-12-06', 'en'),
    'a\n<time datetime="2026-12-06">6 December 2026</time>\nb {{title}}\n<p>Corrected {{updated}}</p>\n<i>{{updatedIso}}</i>\nc'
  );
  assert.strictEqual(generator.fillDateFields(template, 'date', '', 'en'), 'a\nb {{title}}\n<p>Corrected {{updated}}</p>\n<i>{{updatedIso}}</i>\nc');
  assert.strictEqual(generator.fillDateFields(template, 'updated', '', 'en'), 'a\n<time datetime="{{dateIso}}">{{date}}</time>\nb {{title}}\nc');
  assert.strictEqual(
    generator.fillDateFields('{{updated}} and {{updatedIso}}', 'updated', '2026-12-08', 'de'),
    '8. Dezember 2026 and 2026-12-08'
  );
  assert.strictEqual(generator.fillDateFields('x\n{{date}}', 'date', '', 'en'), 'x\n');
  assert.strictEqual(generator.fillDateFields('{{date}}\nx', 'date', '', 'en'), 'x');
  assert.strictEqual(generator.fillDateFields('x\n{{dateIso}}\ny', 'date', '', 'en'), 'x\ny');
  assert.strictEqual(generator.fillDateFields('no placeholders', 'date', '', 'en'), 'no placeholders');
}
test('fillDateFields fills the placeholders of a date or removes their lines', dateFields);

// ---------------------------------------------------------------------------
// A single-language site
// ---------------------------------------------------------------------------

/**
 * The home page of the example site: the list of the updates in a list, and the table of contents.
 * @type {string}
 */
const INDEX = '<html lang="{{lang}}"><body><ul class="home-updates-list">\n{{dated:updates}}\n</ul>\n{{categories}}\n</body></html>';

/**
 * The article template of the example site: the date, the day of the correction and the list of the updates.
 * @type {string}
 */
const ARTICLE = [
  '<html lang="{{lang}}"><head>',
  '<link rel="stylesheet" href="{{root}}style.css"></head><body>',
  '<h1>{{title}}</h1>',
  '<time class="article-date" datetime="{{dateIso}}">{{date}}</time>',
  '<time class="article-updated" datetime="{{updatedIso}}">Corrected {{updated}}</time>',
  '{{content}}',
  '<ul>{{dated:updates}}</ul>',
  '</body></html>',
  '',
].join('\n');

/**
 * The list item of one dated article.
 *
 * @param {string} date - The date, `yyyy-mm-dd`.
 * @param {string} month - The month as shown.
 * @param {string} href - The link.
 * @param {string} title - The title.
 * @returns {string} The `<li>` element.
 */
function item(date, month, href, title) {
  return '<li class="home-update"><time class="home-update-date" datetime="' + date + '"><span class="home-update-month">' + month +
    '</span><span class="home-update-day">' + String(Number(date.slice(8))) + '</span></time><a class="home-update-name" href="' + href + '">' + title + '</a></li>';
}

/**
 * A single-language site with dated updates and an undated section.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeUpdatesSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': INDEX,
    'templates/article.html': ARTICLE,
    'content/updates/2026/12/06/weekly-update/README.md': '---\npublish: true\ncategory: Updates\ntitle: Weekly Update\nupdated: 2026-12-08\nimage: images/p.jpg\n---\nThis week.',
    'content/updates/2026/12/06/weekly-update/images/p.jpg': fixtures.cameraJpeg(1),
    'content/updates/2026/12/06/weekly-update/pdfs/a.pdf': 'pdf',
    'content/updates/2026/12/06/another/README.md': '---\npublish: true\ncategory: Updates\ntitle: Another\n---\nSame day.',
    'content/updates/2026/11/04/weekly-update/README.md': '---\npublish: true\ncategory: Updates\ntitle: Older Update\n---\nLast month.',
    'content/updates/2025/12/31/year-end/README.md': '---\npublish: true\ncategory: Updates\ntitle: Year End\n---\nLast year.',
    'content/updates/2025/12/30/draft/README.md': '---\ncategory: Updates\ntitle: Draft\ndraft: true\n---\nNot yet.',
    'content/guides/setup/README.md': '---\npublish: true\ncategory: Guides\ntitle: Setup\n---\nSet up.',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * Build a single-language site.
 *
 * @param {string} root - The root directory.
 * @returns {{logger: Object, result: Object}} The log and the result.
 */
function build(root) {
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger });
  return { logger: logger, result: result };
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
 * A dated article is published under the same path below its section, so two articles of the same name on two days never clash.
 *
 * @returns {void}
 */
function singleLanguagePaths() {
  const root = makeUpdatesSite();
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, []);
  const page = built(root, 'updates/2026/12/06/weekly-update.html');
  assert.ok(page.includes('<h1>Weekly Update</h1>'));
  assert.ok(built(root, 'updates/2026/11/04/weekly-update.html').includes('<h1>Older Update</h1>'));
  assert.ok(built(root, 'updates/2026/12/06/another.html').includes('<h1>Another</h1>'));
  assert.ok(built(root, 'updates/2025/12/31/year-end.html').includes('<h1>Year End</h1>'));
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'updates', '2025', '12', '30', 'draft.html')), false);
  assert.ok(built(root, 'guides/setup.html').includes('<h1>Setup</h1>'));
  assert.strictEqual(fs.readFileSync(path.join(root, 'public', 'updates', '2026', '12', '06', 'weekly-update', 'pdfs', 'a.pdf'), 'utf8'), 'pdf');
  assert.ok(fs.existsSync(path.join(root, 'public', 'updates', '2026', '12', '06', 'weekly-update', 'images', 'p.jpg')));
  assert.strictEqual(done.result.articles.length, 5);
}
test('a dated article is published under its date, with its images and PDFs', singleLanguagePaths);

/**
 * The date placeholders: display text and ISO, for the date and for the correction; an undated article shows no date line.
 *
 * @returns {void}
 */
function singleLanguagePlaceholders() {
  const root = makeUpdatesSite();
  const done = build(root);
  const page = built(root, 'updates/2026/12/06/weekly-update.html');
  assert.ok(page.includes('<time class="article-date" datetime="2026-12-06">6 December 2026</time>\n'));
  assert.ok(page.includes('<time class="article-updated" datetime="2026-12-08">Corrected 8 December 2026</time>\n'));
  const plain = built(root, 'updates/2026/12/06/another.html');
  assert.ok(plain.includes('<time class="article-date" datetime="2026-12-06">6 December 2026</time>\n'));
  assert.strictEqual(plain.includes('article-updated'), false);
  assert.strictEqual(plain.includes('{{'), false);
  const undated = built(root, 'guides/setup.html');
  assert.strictEqual(undated.includes('article-date'), false);
  assert.strictEqual(undated.includes('article-updated'), false);
  assert.ok(undated.includes('<h1>Setup</h1>\n<p>Set up.</p>\n'));
  assert.deepStrictEqual(done.logger.warnings, []);
}
test('the placeholders date, dateIso, updated and updatedIso fill their lines; empty fields remove them', singleLanguagePlaceholders);

/**
 * An undated article may have a correction date too.
 *
 * @returns {void}
 */
function undatedWithUpdated() {
  const root = makeUpdatesSite({ 'content/guides/setup/README.md': '---\npublish: true\ncategory: Guides\ntitle: Setup\nupdated: 2026-01-02\n---\nSet up.' });
  build(root);
  const page = built(root, 'guides/setup.html');
  assert.strictEqual(page.includes('article-date'), false);
  assert.ok(page.includes('<time class="article-updated" datetime="2026-01-02">Corrected 2 January 2026</time>\n'));
}
test('an undated article can have an updated date', undatedWithUpdated);

/**
 * The list of the dated articles of a section: newest first, a heading per year, links relative to the page.
 *
 * @returns {void}
 */
function singleLanguageList() {
  const root = makeUpdatesSite();
  build(root);
  const expected = [
    '<li class="home-updates-year">2026</li>',
    item('2026-12-06', 'Dec', 'updates/2026/12/06/another.html', 'Another'),
    item('2026-12-06', 'Dec', 'updates/2026/12/06/weekly-update.html', 'Weekly Update'),
    item('2026-11-04', 'Nov', 'updates/2026/11/04/weekly-update.html', 'Older Update'),
    '<li class="home-updates-year">2025</li>',
    item('2025-12-31', 'Dec', 'updates/2025/12/31/year-end.html', 'Year End'),
  ];
  assert.ok(built(root, 'index.html').includes('<ul class="home-updates-list">\n' + expected.join('\n') + '\n</ul>\n'));
  const article = built(root, 'updates/2026/11/04/weekly-update.html');
  assert.ok(article.includes('<ul>' + [
    '<li class="home-updates-year">2026</li>',
    item('2026-12-06', 'Dec', '../../12/06/another.html', 'Another'),
    item('2026-12-06', 'Dec', '../../12/06/weekly-update.html', 'Weekly Update'),
    item('2026-11-04', 'Nov', 'weekly-update.html', 'Older Update'),
    '<li class="home-updates-year">2025</li>',
    item('2025-12-31', 'Dec', '../../../2025/12/31/year-end.html', 'Year End'),
  ].join('\n') + '</ul>'));
}
test('{{dated:updates}} lists the dated articles, newest first, with a heading per year', singleLanguageList);

/**
 * The titles of the list are the titles of the table of contents, and the dates of the list follow the language of the site.
 *
 * @returns {void}
 */
function singleLanguageListInGerman() {
  const root = makeUpdatesSite();
  const logger = fixtures.recordingLogger();
  generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, defaultLang: 'de' });
  const index = built(root, 'index.html');
  assert.ok(index.includes('<span class="home-update-month">Dez</span><span class="home-update-day">6</span>'));
  assert.ok(built(root, 'updates/2026/12/06/weekly-update.html').includes('6. Dezember 2026'));
}
test('the dates of a single-language site follow defaultLang', singleLanguageListInGerman);

/**
 * An article with a `lang:` of its own shows its dates in that language.
 *
 * @returns {void}
 */
function singleLanguageArticleLanguage() {
  const root = makeUpdatesSite({
    'content/updates/2026/12/06/weekly-update/README.md': '---\npublish: true\ncategory: Updates\ntitle: Wochenupdate\nlang: de\n---\nDiese Woche.',
  });
  build(root);
  const page = built(root, 'updates/2026/12/06/weekly-update.html');
  assert.ok(page.includes('>6. Dezember 2026</time>'));
  assert.ok(page.includes('<span class="home-update-month">Dez</span>'));
  assert.ok(built(root, 'updates/2026/12/06/another.html').includes('>6 December 2026</time>'));
}
test('an article with lang: shows its dates and its list in that language', singleLanguageArticleLanguage);

/**
 * A list of a section without dated articles is empty; a list of an unknown section stops the build.
 *
 * @returns {void}
 */
function singleLanguageEmptyAndUnknown() {
  const root = makeUpdatesSite({ 'templates/index.html': '<ul>{{dated:empty}}</ul>', 'content/empty/.keep': '' });
  fs.rmSync(path.join(root, 'templates', 'article.html'));
  fs.writeFileSync(path.join(root, 'templates', 'article.html'), '{{title}}{{content}}');
  build(root);
  assert.strictEqual(built(root, 'index.html'), '<ul></ul>');
  const missing = makeUpdatesSite({ 'templates/index.html': '{{dated:news}}' });
  assertFails(build, [missing], ['The list news expects dated content; content/news/ is not a section of the site.']);
}
test('a list of a section without articles is empty; an unknown section stops the build', singleLanguageEmptyAndUnknown);

/**
 * A list that expects dated content stops the build when its section holds undated content, and says where.
 *
 * @returns {void}
 */
function singleLanguageUndated() {
  const root = makeUpdatesSite({ 'content/updates/hardware/README.md': '---\npublish: true\ncategory: Updates\ntitle: Hardware\n---\nBoards.' });
  assertFails(build, [root], ['The list updates expects dated content; content/updates/hardware/ is undated.']);
  const direct = makeUpdatesSite({ 'content/updates/README.md': '---\npublish: true\ncategory: Updates\ntitle: Updates\n---\nAll.' });
  assertFails(build, [direct], ['The list updates expects dated content; content/updates/ is undated.']);
  const fine = makeUpdatesSite({
    'content/updates/draft/README.md': '---\ncategory: Updates\ntitle: Hardware\ndraft: true\n---\nBoards.',
    'content/README.md': '---\npublish: true\ncategory: Top\ntitle: Top\n---\nNot in a section.',
    'content/updates/notes/README.md': 'no frontmatter',
  });
  assert.deepStrictEqual(build(fine).logger.errors, []);
}
test('a list stops the build when its section holds undated content', singleLanguageUndated);

/**
 * A dated path that does not fit, or a date that does not exist, stops the build.
 *
 * @returns {void}
 */
function singleLanguageBrokenPaths() {
  const impossible = makeUpdatesSite({ 'content/updates/2026/02/30/a/README.md': '---\npublish: true\ncategory: Updates\ntitle: A\n---\n' });
  assertFails(build, [impossible], ['Dated content: content/updates/2026/02/30/ is not a calendar date.']);
  const short = makeUpdatesSite({ 'content/updates/2026/12/a/README.md': '---\npublish: true\ncategory: Updates\ntitle: A\n---\n' });
  assertFails(build, [short], ['Dated content: content/updates/2026/12/a/README.md does not fit']);
  const notes = makeUpdatesSite({ 'content/updates/2026/12/06/notes.md': 'a note' });
  assertFails(build, [notes], ['Dated content: content/updates/2026/12/06/notes.md does not fit']);
  const badUpdated = makeUpdatesSite({ 'content/guides/setup/README.md': '---\npublish: true\ncategory: Guides\ntitle: Setup\nupdated: 2026-02-30\n---\n' });
  assertFails(build, [badUpdated], ['README.md', 'updated: "2026-02-30" is not a date']);
}
test('a broken date path or an invalid updated: stops the build', singleLanguageBrokenPaths);

/**
 * A dated article without a list in the templates builds without any trace of the list, and the table of contents lists it.
 *
 * @returns {void}
 */
function singleLanguageNoList() {
  const root = makeUpdatesSite({ 'templates/index.html': '{{categories}}', 'templates/article.html': '{{title}}{{content}}' });
  const done = build(root);
  assert.deepStrictEqual(done.logger.warnings, []);
  assert.ok(built(root, 'index.html').includes('<a href="updates/2026/12/06/weekly-update.html">Weekly Update</a>'));
}
test('dated articles are in the table of contents', singleLanguageNoList);

/**
 * The sections of a single-language site, with the dated and the undated articles.
 *
 * @returns {void}
 */
function singleLanguageSections() {
  const root = makeUpdatesSite({ 'content/updates/hardware/README.md': '---\npublish: true\ncategory: Updates\ntitle: Hardware\n---\nBoards.', 'content/README.md': '---\npublish: true\ncategory: Top\ntitle: Top\n---\n.' });
  const settings = generator.resolveOptions({ rootDir: root });
  const collection = generator.collectArticles(settings.contentDir);
  const sections = generator.datedSectionsOfArticles(collection.articles, settings);
  assert.deepStrictEqual(Array.from(sections.keys()), ['guides', 'updates']);
  assert.deepStrictEqual(sections.get('guides'), { entries: [], undated: ['content/guides/setup/'] });
  assert.deepStrictEqual(sections.get('updates').undated, ['content/updates/hardware/']);
  const entries = [];
  for (const entry of sections.get('updates').entries) {
    entries.push(entry.date + ' ' + entry.title + ' ' + path.relative(path.join(root, 'public'), entry.file).split(path.sep).join('/') + ' [' + entry.lang + ']');
  }
  assert.deepStrictEqual(entries, [
    '2026-12-06 Another updates/2026/12/06/another.html []',
    '2026-12-06 Weekly Update updates/2026/12/06/weekly-update.html []',
    '2026-11-04 Older Update updates/2026/11/04/weekly-update.html []',
    '2025-12-31 Year End updates/2025/12/31/year-end.html []',
  ]);
  const dates = [];
  for (const article of collection.articles) {
    dates.push(article.date);
  }
  assert.deepStrictEqual(dates.sort(), ['', '', '', '2025-12-31', '2026-11-04', '2026-12-06', '2026-12-06']);
}
test('datedSectionsOfArticles sorts the entries and names the undated folders', singleLanguageSections);

/**
 * The order of the entries of a list.
 *
 * @returns {void}
 */
function entryOrder() {
  /**
   * An entry of a list.
   *
   * @param {string} date - The date.
   * @param {string} file - The page.
   * @returns {Object} The entry.
   */
  function entry(date, file) {
    return { date: date, title: '', file: file, lang: '' };
  }

  const sorted = [entry('2026-01-01', 'b'), entry('2026-12-01', 'a'), entry('2026-01-01', 'a'), entry('2025-12-31', 'z'), entry('2026-12-01', 'b')];
  sorted.sort(generator.compareDatedEntries);
  const text = [];
  for (const each of sorted) {
    text.push(each.date + each.file);
  }
  assert.deepStrictEqual(text, ['2026-12-01a', '2026-12-01b', '2026-01-01a', '2026-01-01b', '2025-12-31z']);
  assert.strictEqual(generator.compareDatedEntries(entry('2026-01-01', 'a'), entry('2026-01-01', 'a')), 0);
  assert.strictEqual(generator.compareDatedEntries(entry('2026-01-02', 'a'), entry('2026-01-01', 'a')), -1);
  assert.strictEqual(generator.compareDatedEntries(entry('2026-01-01', 'a'), entry('2026-01-02', 'a')), 1);
  assert.strictEqual(generator.compareDatedEntries(entry('2026-01-01', 'a'), entry('2026-01-01', 'b')), -1);
  assert.strictEqual(generator.compareDatedEntries(entry('2026-01-01', 'b'), entry('2026-01-01', 'a')), 1);
}
test('compareDatedEntries puts the newest first, and the same day by file', entryOrder);

/**
 * A list placeholder in any page that is built; the page-level function fills every one.
 *
 * @returns {void}
 */
function fillingLists() {
  const settings = generator.resolveOptions({ rootDir: path.join('/r') });
  settings.dated = new Map([['news', { entries: [{ date: '2026-02-03', title: 'T', file: path.join('/r', 'public', 'news', 'a.html'), lang: '' }], undated: [] }]]);
  const html = generator.fillDatedLists('a {{dated:news}} b {{dated:news}} {{other}}', path.join('/r', 'public', 'index.html'), 'en', settings);
  const list = '<li class="home-updates-year">2026</li>\n' + item('2026-02-03', 'Feb', 'news/a.html', 'T');
  assert.strictEqual(html, 'a ' + list + ' b ' + list + ' {{other}}');
  assert.strictEqual(generator.fillDatedLists('no lists', 'x', 'en', settings), 'no lists');
}
test('fillDatedLists fills every list of a page', fillingLists);

// ---------------------------------------------------------------------------
// A multilingual site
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
 * A bilingual site with dated updates.
 *
 * @param {Object<string, string>} [extra] - More files, or replacements of files, below the root.
 * @returns {string} The root directory.
 */
function makeBilingualUpdatesSite(extra) {
  const root = fixtures.tempDir();
  fixtures.writeFiles(root, {
    'templates/style.css': 'body{}',
    'templates/index.html': '<html lang="{{lang}}"><body><ul>\n{{dated:updates}}\n</ul>{{categories}}\n</body></html>',
    'templates/article.html': [
      '<html lang="{{lang}}"><head><link rel="stylesheet" href="{{root}}style.css"></head><body>',
      '<h1>{{title}}</h1>',
      '<time datetime="{{dateIso}}">{{date}}</time>',
      '<time datetime="{{updatedIso}}">{{updated}}</time>',
      '{{content}}',
      '<ul>{{dated:updates}}</ul>',
      '</body></html>',
      '',
    ].join('\n'),
    'templates/texts/de.json': '{}',
    'templates/texts/en.json': '{}',
    'content/updates/de-neuigkeiten.md': '---\npublish: true\ntitle: Neuigkeiten\n---\n',
    'content/updates/en-news.md': '---\npublish: true\ntitle: News\n---\n',
    'content/updates/2026/12/06/weekly-update/de-wochenupdate.md': '---\npublish: true\ntitle: Wochenupdate\nupdated: 2026-12-08\nimage: images/p.jpg\n---\nDiese Woche. [PDF](pdfs/a.pdf) {{link:updates/2026/11/04/weekly-update}}',
    'content/updates/2026/12/06/weekly-update/en-weekly-update.md': '---\npublish: true\ntitle: Weekly Update\nimage: images/p.jpg\n---\nThis week. {{link:updates/2025/12/31/year-end}}',
    'content/updates/2026/12/06/weekly-update/images/p.jpg': fixtures.cameraJpeg(1),
    'content/updates/2026/12/06/weekly-update/pdfs/a.pdf': 'pdf',
    'content/updates/2026/12/06/weekly-update/notes.md': 'a note',
    'content/updates/2026/11/04/weekly-update/de-wochenupdate.md': '---\npublish: true\ntitle: Älteres Update\n---\nVorher.',
    'content/updates/2025/12/31/year-end/en-year-end.md': '---\npublish: true\ntitle: Year End\n---\nOnly in English.',
    'content/updates/2025/12/30/draft/en-draft.md': '---\ntitle: Draft\ndraft: true\n---\nNot yet.',
    'content/home/de-start.md': '---\npublish: true\ntitle: Start\n---\n',
    'content/home/en-start.md': '---\npublish: true\ntitle: Start\n---\n',
    'content/home/start/de-start.md': '---\npublish: true\ntitle: Start\nhome: true\n---\nHallo',
    'content/home/start/en-start.md': '---\npublish: true\ntitle: Start\nhome: true\n---\nHello',
  });
  if (extra !== undefined) {
    fixtures.writeFiles(root, extra);
  }
  return root;
}

/**
 * Build a multilingual site.
 *
 * @param {string} root - The root directory.
 * @returns {{logger: Object, result: Object}} The log and the result.
 */
function buildBilingual(root) {
  const logger = fixtures.recordingLogger();
  const result = generator.generateSite({ rootDir: root, siteUrl: 'https://example.com', logger: logger, languages: LANGUAGES });
  return { logger: logger, result: result };
}

/**
 * Dated articles are published below the section of their language, under their date; media next to them as for undated articles.
 *
 * @returns {void}
 */
function multilingualPaths() {
  const root = makeBilingualUpdatesSite();
  const done = buildBilingual(root);
  assert.deepStrictEqual(done.logger.warnings, [
    'WARNING: Skipped 1 file(s):',
    '  - updates' + path.sep + '2026' + path.sep + '12' + path.sep + '06' + path.sep + 'weekly-update' + path.sep + 'notes.md: file name does not start with a language code (de-, en-)',
  ]);
  assert.ok(built(root, 'neuigkeiten/2026/12/06/wochenupdate.html').includes('<h1>Wochenupdate</h1>'));
  assert.ok(built(root, 'english/news/2026/12/06/weekly-update.html').includes('<h1>Weekly Update</h1>'));
  assert.ok(built(root, 'neuigkeiten/2026/11/04/wochenupdate.html').includes('<h1>Älteres Update</h1>'));
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'english', 'news', '2026', '11', '04')), false);
  assert.ok(built(root, 'english/news/2025/12/31/year-end.html').includes('Only in English.'));
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'neuigkeiten', '2025')), false);
  assert.strictEqual(fs.existsSync(path.join(root, 'public', 'neuigkeiten', '2025', '12', '30')), false);
  assert.strictEqual(fs.readFileSync(path.join(root, 'public', 'media', 'updates', '2026', '12', '06', 'weekly-update', 'pdfs', 'a.pdf'), 'utf8'), 'pdf');
  assert.ok(fs.existsSync(path.join(root, 'public', 'media', 'updates', '2026', '12', '06', 'weekly-update', 'images', 'p.jpg')));
  assert.strictEqual(done.result.articles.length, 4);
}
test('multilingual: a dated article is published under its date below the section of its language', multilingualPaths);

/**
 * The date placeholders in a multilingual site follow the language of each page; links to dated articles work.
 *
 * @returns {void}
 */
function multilingualPlaceholders() {
  const root = makeBilingualUpdatesSite();
  buildBilingual(root);
  const german = built(root, 'neuigkeiten/2026/12/06/wochenupdate.html');
  assert.ok(german.includes('<time datetime="2026-12-06">6. Dezember 2026</time>\n<time datetime="2026-12-08">8. Dezember 2026</time>\n'));
  assert.ok(german.includes('<a href="../../../../media/updates/2026/12/06/weekly-update/pdfs/a.pdf">PDF</a>'));
  const english = built(root, 'english/news/2026/12/06/weekly-update.html');
  assert.ok(english.includes('<time datetime="2026-12-06">6 December 2026</time>\n'));
  assert.strictEqual(english.includes('2026-12-08'), false);
  assert.strictEqual(english.includes('{{'), false);
  assert.ok(english.includes('This week. ../../../2025/12/31/year-end.html'));
  assert.ok(german.includes('../../11/04/wochenupdate.html'));
}
test('multilingual: the dates of a page follow its language, and {{link:}} reaches a dated article', multilingualPlaceholders);

/**
 * The list of a language holds the pages of that language only, newest first, with links relative to the page.
 *
 * @returns {void}
 */
function multilingualList() {
  const root = makeBilingualUpdatesSite();
  const done = buildBilingual(root);
  assert.deepStrictEqual(done.logger.errors, []);
  const german = [
    '<li class="home-updates-year">2026</li>',
    item('2026-12-06', 'Dez', 'neuigkeiten/2026/12/06/wochenupdate.html', 'Wochenupdate'),
    item('2026-11-04', 'Nov', 'neuigkeiten/2026/11/04/wochenupdate.html', 'Älteres Update'),
  ].join('\n');
  assert.ok(built(root, 'index.html').includes('<ul>\n' + german + '\n</ul>'));
  const english = [
    '<li class="home-updates-year">2026</li>',
    item('2026-12-06', 'Dec', 'news/2026/12/06/weekly-update.html', 'Weekly Update'),
    '<li class="home-updates-year">2025</li>',
    item('2025-12-31', 'Dec', 'news/2025/12/31/year-end.html', 'Year End'),
  ].join('\n');
  assert.ok(built(root, 'english/index.html').includes('<ul>\n' + english + '\n</ul>'));
  assert.ok(built(root, 'english/news/2026/12/06/weekly-update.html').includes('<ul>' + [
    '<li class="home-updates-year">2026</li>',
    item('2026-12-06', 'Dec', 'weekly-update.html', 'Weekly Update'),
    '<li class="home-updates-year">2025</li>',
    item('2025-12-31', 'Dec', '../../../2025/12/31/year-end.html', 'Year End'),
  ].join('\n') + '</ul>'));
}
test('multilingual: {{dated:updates}} lists the pages of the language of the page', multilingualList);

/**
 * The home article and the dated articles of one section: the groups know their date and sort by it.
 *
 * @returns {void}
 */
function multilingualGroups() {
  const root = makeBilingualUpdatesSite();
  const content = path.join(root, 'content');
  const collection = generator.collectMultilingual(content, ['de', 'en']);
  let updates = null;
  for (const section of collection.sections) {
    if (section.folder === 'updates') {
      updates = section;
    }
  }
  const summary = [];
  for (const group of updates.groups) {
    const dates = [];
    for (const translation of group.translations.values()) {
      dates.push(translation.date);
    }
    summary.push([group.id, group.folder, group.date, dates.join(',')].join(' | '));
  }
  const sep = path.sep;
  assert.deepStrictEqual(summary, [
    'updates' + sep + '2025' + sep + '12' + sep + '31' + sep + 'year-end | 2025' + sep + '12' + sep + '31' + sep + 'year-end | 2025-12-31 | 2025-12-31',
    'updates' + sep + '2026' + sep + '11' + sep + '04' + sep + 'weekly-update | 2026' + sep + '11' + sep + '04' + sep + 'weekly-update | 2026-11-04 | 2026-11-04',
    'updates' + sep + '2026' + sep + '12' + sep + '06' + sep + 'weekly-update | 2026' + sep + '12' + sep + '06' + sep + 'weekly-update | 2026-12-06 | 2026-12-06,2026-12-06',
  ]);
  assert.strictEqual(updates.groups[2].sourceDir, path.join(content, 'updates', '2026', '12', '06', 'weekly-update'));
}
test('multilingual: the groups of dated articles know their date and sort by it', multilingualGroups);

/**
 * A multilingual section with an undated article stops the build when a list expects dated content.
 *
 * @returns {void}
 */
function multilingualUndated() {
  const root = makeBilingualUpdatesSite({
    'content/updates/hardware/de-platinen.md': '---\npublish: true\ntitle: Platinen\n---\n',
    'content/updates/hardware/en-boards.md': '---\npublish: true\ntitle: Boards\n---\n',
  });
  assertFails(buildBilingual, [root], ['The list updates expects dated content; content/updates/hardware/ is undated.']);
  const unknown = makeBilingualUpdatesSite({ 'templates/index.html': '{{dated:news}}' });
  assertFails(buildBilingual, [unknown], ['The list news expects dated content; content/news/ is not a section of the site.']);
  const unpublished = makeBilingualUpdatesSite({
    'content/updates/draft/de-entwurf.md': '---\ntitle: Entwurf\ndraft: true\n---\n',
    'content/updates/fr-only/fr-seul.md': '---\npublish: true\ntitle: Seul\n---\n',
  });
  assert.deepStrictEqual(buildBilingual(unpublished).logger.errors, []);
}
test('multilingual: a list stops the build when its section holds undated articles', multilingualUndated);

/**
 * An article of a section that has no name file in its language is not published, so it does not make a list stop.
 *
 * @returns {void}
 */
function multilingualUnnamedSection() {
  const root = makeBilingualUpdatesSite({ 'content/misc/hello/de-hallo.md': '---\npublish: true\ntitle: Hallo\n---\n' });
  assert.deepStrictEqual(buildBilingual(root).logger.errors, []);
  const sectionless = makeBilingualUpdatesSite({
    'templates/index.html': '{{dated:misc}}',
    'content/misc/2026/01/02/x/de-x.md': '---\npublish: true\ntitle: X\n---\n',
  });
  const done = buildBilingual(sectionless);
  assert.strictEqual(built(sectionless, 'index.html'), '');
  assert.ok(done.logger.warnings.join('\n').includes('has no de-*.md file with the section name'));
}
test('multilingual: articles that are not published are not listed', multilingualUnnamedSection);

/**
 * The structure rules apply to multilingual sites too.
 *
 * @returns {void}
 */
function multilingualBrokenPaths() {
  const root = makeBilingualUpdatesSite({ 'content/updates/2026/02/30/a/de-a.md': '---\npublish: true\ntitle: A\n---\n' });
  assertFails(buildBilingual, [root], ['Dated content: content/updates/2026/02/30/ is not a calendar date.']);
  const updated = makeBilingualUpdatesSite({ 'content/updates/2026/12/07/b/de-b.md': '---\npublish: true\ntitle: B\nupdated: tomorrow\n---\n' });
  assertFails(buildBilingual, [updated], ['de-b.md', 'updated: "tomorrow" is not a date']);
}
test('multilingual: a broken date path or an invalid updated: stops the build', multilingualBrokenPaths);

/**
 * The sections of a multilingual site, from the plan.
 *
 * @returns {void}
 */
function multilingualSections() {
  const root = makeBilingualUpdatesSite({
    'content/updates/hardware/de-platinen.md': '---\npublish: true\ntitle: Platinen\n---\n',
  });
  const settings = generator.resolveOptions({ rootDir: root, languages: LANGUAGES });
  const collection = generator.collectMultilingual(settings.contentDir, ['de', 'en']);
  const plan = generator.planMultilingual(collection, settings);
  const sections = generator.datedSectionsOfPlan(collection, plan, settings);
  assert.deepStrictEqual(Array.from(sections.keys()).sort(), ['home', 'updates']);
  assert.deepStrictEqual(sections.get('home'), { entries: [], undated: [] });
  assert.deepStrictEqual(sections.get('updates').undated, ['content/updates/hardware/']);
  const entries = [];
  for (const entry of sections.get('updates').entries) {
    entries.push(entry.date + ' ' + entry.lang + ' ' + entry.title);
  }
  assert.deepStrictEqual(entries, [
    '2026-12-06 en Weekly Update',
    '2026-12-06 de Wochenupdate',
    '2026-11-04 de Älteres Update',
    '2025-12-31 en Year End',
  ]);
}
test('datedSectionsOfPlan lists a page per language', multilingualSections);
