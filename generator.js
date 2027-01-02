'use strict';

/**
 * @file A dependency-free static site generator.
 *
 * Reads Markdown articles with a small frontmatter block from a content
 * directory, renders them into HTML templates and writes a static site into a
 * build directory. Published images are copied without privacy-relevant
 * metadata (EXIF including GPS, XMP, IPTC, comments). A site whose
 * generator.yaml says `encrypted: true` is published encrypted, readable only
 * through the personal links of its recipients.
 *
 * Code style, enforced by qa/style.test.js:
 * - no conditional (`a ? b : c`), optional chaining (`?.`) or nullish (`??`) operators,
 * - no arrow functions, no `++` / `--`, no spread, destructuring or default parameters,
 * - strict equality only, braces on every block, `||` / `&&` only inside conditions,
 * - a complete JSDoc comment on every function.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Minimum width in pixels recommended for social media preview images.
 * @type {number}
 */
const MIN_IMAGE_WIDTH = 1200;

/**
 * Minimum height in pixels recommended for social media preview images.
 * @type {number}
 */
const MIN_IMAGE_HEIGHT = 627;

/**
 * Template sub-directories that are copied into the build directory as they are
 * (images are stripped of metadata on the way).
 * @type {Array<string>}
 */
const TEMPLATE_ASSET_DIRECTORIES = ['images', 'icons', 'fonts'];

/**
 * Article sub-directories that are published next to the article page.
 * @type {Array<string>}
 */
const ARTICLE_ASSET_DIRECTORIES = ['images', 'pdfs'];

/**
 * Templates that must exist in the templates directory.
 * @type {Array<string>}
 */
const REQUIRED_TEMPLATES = ['index.html', 'article.html', 'style.css'];

/**
 * The templates in `templates/` that are not pages of their own: the home page
 * is built from `index.html` with its own placeholders, `article.html` is
 * filled once per article, and `footer.html` goes into every page. Every other
 * `.html` of `templates/` is built as a page (and the recipient template of
 * generator.yaml is not).
 * @type {Array<string>}
 */
const NOT_TEMPLATE_PAGES = ['index.html', 'article.html', 'footer.html'];

/**
 * The name of the page of the unknown addresses of a multilingual site, which
 * generator.js writes itself, so that no template page may have this name.
 * @type {string}
 */
const NOT_FOUND_PAGE = '404.html';

/**
 * The eight bytes every PNG file starts with.
 * @type {Buffer}
 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * PNG chunk types that carry metadata and are removed from published images.
 * @type {Set<string>}
 */
const PNG_METADATA_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

/**
 * Inline Markdown spans that must not be touched by emphasis processing, in one
 * left-to-right pattern: `code`, [^name] footnote references, [text](url) links,
 * raw HTML tags and bare URLs.
 * @type {RegExp}
 */
const INLINE_TOKENS =
  /`([^`]+)`|\[\^([\w-]+)\]|\[([^\]]+)\]\(([^)]+)\)|<\/?[a-zA-Z][^>]*>|(?<![\w/"'=])(https?:\/\/[^\s<>"()]*[^\s<>"().,;:!?'])/g;

/**
 * The drop cap at the beginning of a paragraph: one letter in two underscores, `__W__hile`.
 * @type {RegExp}
 */
const DROP_CAP = /^__(\p{L})__/u;

/**
 * Two hyphens that stand alone, with a space or the edge of a line on each side, for an em dash: `Star Wars -- in a
 * world`; with a backslash before them, they stay two hyphens. Not before an option, `npm test -- --all`. The first
 * group is the text in which hyphens stay as written, in this order: a block of code between ```, a `code` span, an HTML
 * comment, an element that holds code or CSS, any other HTML tag, the target of a link or an image, and a line without a
 * word, such as `--` or `| -- | -- |`. A code span and a tag may go on in the next line, but not after an empty line.
 * @type {RegExp}
 */
const TWO_HYPHENS =
  /(```[\s\S]*?```|`(?:(?!\n\s*\n)[^`])+`|<!--[\s\S]*?-->|<(pre|code|script|style)\b[\s\S]*?<\/\2>|<\/?[a-z](?:(?!\n\s*\n)[^>])*>|\]\([^)\n]+\)|^[ \t>|:-]+$)|(?<!\S)(\\?)--(?!\S|[^\S\n]+--?[a-z])/gim;

/**
 * The frontmatter fields that a page shows as text. The other fields are paths, dates, numbers and settings.
 * @type {Array<string>}
 */
const TEXT_FIELDS = ['title', 'authors', 'caption', 'c', 'category'];

/**
 * A footnote definition on a line of its own: `[^name]: text`. The name is made
 * of letters, digits, `_` and `-`, the same as in a reference.
 * @type {RegExp}
 */
const FOOTNOTE_DEFINITION = /^\[\^([\w-]+)\]:\s*(.*)$/;

/**
 * The settings file of a site, in its root directory: it says whether the site
 * is encrypted, and for whom.
 * @type {string}
 */
const SITE_SETTINGS_FILE = 'generator.yaml';

/**
 * A line of generator.yaml that holds a setting: `key: value` at the top, in a
 * map below a setting (`  key: value`), or in a list (`- key: value`, then
 * `  key: value`). A key is a word, or a file name such as `index.html`.
 * Groups: the indentation, the list marker with its spaces (or undefined), the
 * key, and the value (or undefined when nothing follows the colon).
 * @type {RegExp}
 */
const SETTINGS_LINE = /^([ ]*)(-[ ]+)?(\w[\w.-]*):(?:[ ]+(.*))?$/;

/**
 * The settings of generator.yaml that hold the lines below them: a map of
 * exceptions, and the list of recipients.
 * @type {Array<string>}
 */
const SETTINGS_BLOCKS = ['exceptions', 'recipients'];

/**
 * The fields of a recipient in generator.yaml, all required; they are also
 * the placeholders of the recipient page.
 * @type {Array<string>}
 */
const RECIPIENT_FIELDS = ['name', 'family', 'mail'];

/**
 * The kinds of exceptions in generator.yaml: a `public` page is published
 * unencrypted and shows around every encrypted page; a `recipient` page is
 * made once per recipient and encrypted with the key of that recipient alone.
 * @type {Array<string>}
 */
const EXCEPTION_KINDS = ['public', 'recipient'];

/**
 * What the error of a line of generator.yaml says when the parser does not understand the line.
 * @type {string}
 */
const SETTINGS_NOT_UNDERSTOOD = 'not understood (see "Encrypted sites" in the README of generator.js).';

/**
 * The environment variable that holds the master secret of an encrypted site.
 * @type {string}
 */
const SECRET_VARIABLE = 'GENERATOR_SECRET';

/**
 * The shortest master secret accepted, in characters: a short secret could be
 * guessed, and with it every link.
 * @type {number}
 */
const MINIMUM_SECRET_LENGTH = 32;

/**
 * Put in front of the mail address of a recipient when the key of the
 * recipient is derived from the master secret. Changing it changes every link.
 * @type {string}
 */
const RECIPIENT_KEY_LABEL = 'generator.js recipient key ';

/**
 * The values of `keys:` in generator.yaml: `fixed` keys stay from build to
 * build; `monthly` keys change with the month of the build.
 * @type {Array<string>}
 */
const KEY_KINDS = ['fixed', 'monthly'];

/**
 * The environment variable that names the month of the monthly keys,
 * `YYYY-MM`, in place of the month of the build: for tests, and for links of
 * another month.
 * @type {string}
 */
const MONTH_VARIABLE = 'GENERATOR_MONTH';

/**
 * The form of a month of the monthly keys: `YYYY-MM`, with the month from 01 to 12.
 * @type {RegExp}
 */
const MONTH_FORM = /^\d{4}-(?:0[1-9]|1[0-2])$/;

/**
 * The time zone of the month of the build: the month of the monthly keys
 * begins at midnight in Berlin.
 * @type {string}
 */
const KEY_TIME_ZONE = 'Europe/Berlin';

/**
 * Files and folders at the top of the build directory that an encrypted site
 * publishes plain: the style sheet, and the fonts it refers to.
 * @type {Array<string>}
 */
const PLAIN_FILES = ['style.css', 'fonts'];

/**
 * The visible page around every encrypted page of a site without a public
 * page: an empty page, with no words of its own.
 * @type {string}
 */
const EMPTY_PAGE = [
  '<!DOCTYPE html>',
  '<html>',
  '<head>',
  '<meta charset="UTF-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
  '</head>',
  '<body>',
  '</body>',
  '</html>',
  '',
].join('\n');

/**
 * The start tag of the head of a page, with or without attributes.
 * @type {RegExp}
 */
const HEAD_START = /<head(?:\s[^>]*)?>/i;

/**
 * The three publication states of an article, from the least public to the
 * most public: the frontmatter field of each, set to `true`, chooses it. When
 * an article sets more than one, the first of this list counts; an article
 * that sets none is a draft.
 * @type {Array<string>}
 */
const PUBLICATION_STATES = ['draft', 'preview', 'publish'];

/**
 * The line that keeps a preview page out of search engines, and keeps them
 * from following its links.
 * @type {string}
 */
const PREVIEW_ROBOTS = '<meta name="robots" content="noindex, nofollow">';

/**
 * The name of a folder that begins dated content: exactly four digits.
 * @type {RegExp}
 */
const YEAR_FOLDER = /^\d{4}$/;

/**
 * The placeholder `{{sections:<page>/<section>,<section>,…}}`, with what follows `sections:` as the first group.
 * @type {RegExp}
 */
const SECTIONS_PLACEHOLDER = /{{sections:([^{}]+)}}/g;

/**
 * `{{latest:section}}`, the preview of the newest dated article of a section.
 *
 * @type {RegExp}
 */
const LATEST_PLACEHOLDER = /{{latest:([^{}]+)}}/g;

/**
 * `{{dated:section}}` and `{{dated:section:older}}`, the list of the dated articles of a section.
 *
 * @type {RegExp}
 */
const DATED_PLACEHOLDER = /{{dated:([^{}]+)}}/g;

/**
 * Both of the above, for the check of the templates.
 *
 * @type {RegExp}
 */
const DATED_OR_LATEST_PLACEHOLDER = /{{(dated|latest):([^{}]+)}}/g;

/**
 * @typedef {Object} Footnote
 * @property {number} number - Shown number: the position of the first reference among all footnotes.
 * @property {number} references - How many references to the footnote have been rendered so far.
 */

/**
 * @typedef {Object} Footnotes
 * @property {Map<string, string>} definitions - Markdown text of each definition, by name.
 * @property {Map<string, Footnote>} referenced - The footnotes referenced so far, by name, in order of first reference.
 */

/**
 * @typedef {Object} BlockContext
 * @property {string} outputDir - Directory of the page in the build directory.
 * @property {string} articleDir - Where the article's `images/` and `pdfs/` are published.
 * @property {(target: string) => string} linkHref - Resolves the target of a `[text](target)` link.
 * @property {Footnotes} footnotes - Footnotes of the page; references are recorded here.
 */

/**
 * @typedef {Object} BlockState
 * @property {Array<string>} html - The blocks rendered so far.
 * @property {string} openList - `ul` or `ol` while a list is open, otherwise empty.
 * @property {Array<string>} openQuote - The lines of the open quote, each without its first `>`; empty when no quote is open.
 */

/**
 * @typedef {Object} Logger
 * @property {(message: string) => void} log - Informational messages.
 * @property {(message: string) => void} warn - Warnings; the build continues.
 * @property {(message: string) => void} error - Errors reported by the command line interface.
 */

/**
 * @typedef {Object} SiteOptions
 * @property {string} [rootDir] - Project directory. Default: the current working directory.
 * @property {string} [contentDir] - Markdown articles. Default: `<rootDir>/content`.
 * @property {string} [templatesDir] - Templates. Default: `<rootDir>/templates`.
 * @property {string} [buildDir] - Output; deleted and rebuilt on every run. Default: `<rootDir>/public`.
 * @property {string} [siteUrl] - Base URL such as `https://example.com`, used for absolute `og:` URLs.
 * @property {boolean} [stripImageMetadata] - Remove metadata from published images. Default: true.
 * @property {string} [defaultLang] - Value of `{{lang}}` for articles without `lang:`. Default: `en`.
 * @property {Logger} [logger] - Where messages go. Default: `console`.
 * @property {string} [homeDir] - The user's home directory, which is never used as build directory. Default: `os.homedir()`.
 * @property {Array<Language>} [languages] - Two or more languages switch on the multilingual layout (see README).
 * @property {Object<string, (string|undefined)>} [environment] - Environment variables; the master secret of an encrypted site is read from them. Default: `process.env`.
 * @property {boolean} [terminal] - Whether error messages go to a terminal, which shows them in colour. Default: whether the standard error stream is one.
 */

/**
 * @typedef {Object} Settings
 * @property {string} rootDir - Project directory.
 * @property {string} contentDir - Markdown articles.
 * @property {string} templatesDir - Templates.
 * @property {string} buildDir - Output directory.
 * @property {string} siteUrl - Base URL without trailing slash, or an empty string.
 * @property {boolean} stripImageMetadata - Whether published images are stripped of metadata.
 * @property {string} defaultLang - Fallback language.
 * @property {Logger} logger - Where messages go.
 * @property {string} homeDir - The user's home directory.
 * @property {(Array<Language>|null)} languages - Languages of a multilingual site, or null.
 * @property {Object<string, (string|undefined)>} environment - Environment variables.
 * @property {boolean} terminal - Whether error messages go to a terminal.
 * @property {Map<string, DatedSection>} dated - The sections of the content directory with their dated articles, by
 *   section folder; filled by the build once the articles are known, and used for `{{dated:section}}`.
 * @property {Map<string, SectionList>} sectionLists - The lists that the templates name, by what follows `sections:` in
 *   `{{sections:…}}`; filled by the build once the templates are read.
 * @property {Map<string, Array<SectionEntry>>} sectionArticles - The undated articles of every section folder, by
 *   `<page>/<section>`; filled by the build once the articles are known, and used for `{{sections:…}}`.
 * @property {Map<string, string>} listingPages - The page that lists the articles of a section, by
 *   `sections:<page>/<section>` and `dated:<section>`; filled by the build once the templates are checked, and used for
 *   `{{back}}` (see listingPagesOfTemplates).
 */

/**
 * @typedef {Object} SectionFolder
 * @property {string} page - Name of the page folder, the first folder below the content directory.
 * @property {string} name - Name of the section folder, directly below the page folder.
 * @property {string} dir - The section folder.
 */

/**
 * @typedef {Object} PageFolder
 * @property {string} name - Name of the page folder.
 * @property {string} dir - The page folder.
 * @property {Array<SectionFolder>} sections - The section folders of the page, by name.
 * @property {string} firstArticle - The first article folder directly below the page folder, or an empty string for none.
 */

/**
 * @typedef {Object} SectionList
 * @property {string} page - Name of the page folder.
 * @property {Array<string>} sections - Names of the section folders, in the order of the placeholder.
 */

/**
 * @typedef {Object} SectionEntry
 * @property {string} title - Title of the article.
 * @property {string} file - Where the page of the article is written.
 */

/**
 * @typedef {Object} DatedEntry
 * @property {string} date - The date of the article from its path, `yyyy-mm-dd`.
 * @property {string} title - Title of the article.
 * @property {string} file - Where the page of the article is written.
 * @property {string} lang - Language of the page in a multilingual site; an empty string in a single-language site, where the entry is for every language.
 * @property {string} image - Where the image of the article (`image:` in the frontmatter) is published, or an empty string for an article without one.
 * @property {string} caption - The `caption:` of the article, or an empty string.
 * @property {string} intro - The first paragraph of the article as plain text, not escaped, or an empty string.
 */

/**
 * @typedef {Object} DatedSection
 * @property {Array<DatedEntry>} entries - The dated articles, newest first.
 * @property {Array<string>} undated - The folders of the published undated articles of the section, as `content/section/article/`.
 */

/**
 * @typedef {Object} Article
 * @property {string} category - Table of contents section: the `category:` of the frontmatter, or the section folder (`capabilities` is `Capabilities`).
 * @property {string} title - Article title (required frontmatter field).
 * @property {string} authors - Author line, or an empty string.
 * @property {string} image - Hero image path relative to the article folder, or an empty string.
 * @property {string} card - Image for link previews (`card:` in the frontmatter), relative to the article folder, or an empty string; without it the previews show `image`.
 * @property {string} caption - Caption, `alt` text and description, or an empty string.
 * @property {boolean} background - Whether the title stands on a background of its own (`background: true`), which the template draws.
 * @property {string} copyright - The copyright note of the article (`c:` in the frontmatter), shown at the end of the article, or an empty string.
 * @property {string} lang - Language code, or an empty string for the default.
 * @property {(number|null)} order - Position in the table of contents, or null.
 * @property {boolean} toc - Whether the article is listed in the table of contents.
 * @property {string} date - The date from the path of a dated article, `yyyy-mm-dd`, or an empty string for an undated article.
 * @property {string} updated - The day the article was last corrected (`updated:` in the frontmatter), `yyyy-mm-dd`, or an empty string.
 * @property {string} body - Markdown body.
 * @property {string} filePath - Path of the Markdown file.
 * @property {boolean} preview - Whether the article is a preview (`preview: true`): built at its address, listed nowhere, not indexed.
 * @property {boolean} [home] - Multilingual sites: whether the article is the home article of its language (`home: true`).
 * @property {string} [slug] - Multilingual sites: the address part of the page, from the file name (`de-das-netz.md`).
 */

/**
 * @typedef {Object} ParseResult
 * @property {(Article|null)} article - The article, or null when the file is not published.
 * @property {boolean} draft - True when the file is a draft: marked `draft: true`, or marked with none of the three states.
 * @property {string} skipReason - Why the file is not published, or an empty string.
 * @property {Array<string>} marked - The publication states the frontmatter sets to `true`, in the order of `PUBLICATION_STATES`.
 */

/**
 * @typedef {Object} ArticleCollection
 * @property {Array<Article>} articles - Articles to build, sorted: the published ones and the previews.
 * @property {Array<string>} drafts - Files marked `draft: true`.
 * @property {Array<string>} unmarked - Files with none of `draft: true`, `preview: true` and `publish: true`, which are drafts.
 * @property {Array<{file: string, marked: Array<string>}>} conflicts - Files that set more than one state to `true`.
 * @property {Array<{file: string, reason: string}>} skipped - Files that cannot be published.
 * @property {Array<PageFolder>} pages - The page folders of the content directory with their section folders.
 */

/**
 * @typedef {Object} ArticleLocation
 * @property {string} articleDir - Folder of the Markdown file.
 * @property {string} relativeDir - Folder of the output page, relative to the content directory.
 * @property {string} articleRelativePath - Article folder relative to the content directory.
 * @property {string} folderName - Name of the article folder; the page is `<folderName>.html`.
 */

/**
 * @typedef {Object} ImageSize
 * @property {number} width - Width in pixels as displayed.
 * @property {number} height - Height in pixels as displayed.
 */

/**
 * @typedef {Object} JpegSegment
 * @property {number} marker - Marker byte (the byte after 0xFF).
 * @property {number} start - Offset of the 0xFF marker prefix.
 * @property {number} end - Offset just after the segment.
 */

/**
 * @typedef {Object} JpegLayout
 * @property {Array<JpegSegment>} segments - Segments before the image data, in file order.
 * @property {number} scanStart - Offset of the Start Of Scan marker, or -1 if it was not reached.
 */

/**
 * @typedef {Object} JpegInfo
 * @property {number} width - Stored width in pixels.
 * @property {number} height - Stored height in pixels.
 * @property {number} orientation - EXIF orientation 1-8 (1 = upright).
 */

/**
 * @typedef {Object} CopyStats
 * @property {number} imagesStripped - Number of images whose metadata was removed.
 */

/**
 * @typedef {Object} Templates
 * @property {string} index - Contents of index.html.
 * @property {string} article - Contents of article.html.
 * @property {string} footer - Contents of footer.html, or an empty string.
 * @property {Array<TemplatePage>} pages - The other `.html` templates, built as pages at the top of the site, by file name.
 */

/**
 * @typedef {Object} TemplatePage
 * @property {string} name - File name of the template and of the page, such as `capabilities.html`.
 * @property {string} html - Contents of the template.
 */

/**
 * @typedef {Object} Language
 * @property {string} code - Language code such as `de`; also the prefix of content file names (`de-das-netz.md`).
 * @property {string} path - Folder of the language in the build directory; empty for the first language, which is published at the top level.
 */

/**
 * @typedef {Object} PageTarget
 * @property {string} file - Where the page is written.
 * @property {string} articleDir - Where the article's `images/` and `pdfs/` are published.
 * @property {string} sourceDir - The article's folder in the content directory.
 * @property {string} lang - Language of the page.
 * @property {string} indexFile - The home page the logo links to.
 * @property {string} backFile - The page that lists the article, which `{{back}}` links to: a template page, or the home page.
 */

/**
 * @typedef {Object} BuildResult
 * @property {Array<Article>} articles - Published articles, the previews included.
 * @property {string} outputDir - The build directory.
 * @property {Array<string>} previews - The addresses of the preview pages, in the order they are built.
 */

/**
 * @typedef {Object} Recipient
 * @property {string} name - First name of the recipient.
 * @property {string} family - Family name of the recipient.
 * @property {string} mail - Mail address of the recipient; with the master secret it gives the key of the recipient.
 * @property {number} line - Line of generator.yaml where the recipient starts.
 */

/**
 * @typedef {Object} Exception
 * @property {string} name - File name of a template, such as `index.html`.
 * @property {string} kind - `public` or `recipient`.
 * @property {number} line - Line of generator.yaml that names the template.
 */

/**
 * @typedef {Object} SiteSettings
 * @property {(boolean|null)} encrypted - The value of `encrypted:`, or null when generator.yaml does not set it.
 * @property {string} keys - The value of `keys:`, `fixed` or `monthly`; `fixed` when generator.yaml does not set it.
 * @property {Array<Exception>} exceptions - The exceptions to the encryption, at most one of each kind.
 * @property {Array<Recipient>} recipients - The recipients, in the order of generator.yaml.
 */

/**
 * @typedef {Object} Encryption
 * @property {string} secret - The master secret.
 * @property {string} month - The month of the monthly keys, `YYYY-MM`, or an empty string for fixed keys.
 * @property {Array<Recipient>} recipients - The recipients, at least one.
 * @property {Array<Exception>} exceptions - The exceptions to the encryption.
 */

/**
 * @typedef {Object} PublicPages
 * @property {Map<string, string>} shells - The visible page of the encrypted pages of each folder that has one, by
 *   folder: a public page, or the empty page; the build directory always has one.
 * @property {Set<string>} files - The public pages, which are published as they are built.
 */

/**
 * @typedef {Object} EncryptionContext
 * @property {Buffer} contentKey - The content key of the build.
 * @property {Object<string, string>} envelopes - The envelopes of the build.
 * @property {PublicPages} publics - The public pages, and the visible page of every folder.
 */

/**
 * @typedef {Object} EncryptionStats
 * @property {number} pages - Number of HTML pages encrypted.
 * @property {number} files - Number of other files encrypted.
 */

/**
 * @typedef {Object} LoaderData
 * @property {Object<string, string>} envelopes - The envelopes, in base64url, by identifier.
 * @property {Object<string, string>} welcomes - The recipient pages, each encrypted with the key of its recipient, in
 *   base64url, by identifier; only on the public page at the top of the site, empty elsewhere.
 * @property {string} page - The page encrypted with the content key, in base64url; empty on the public page.
 */

/**
 * @typedef {Object} RecipientLink
 * @property {string} name - First name of the recipient.
 * @property {string} family - Family name of the recipient.
 * @property {string} mail - Mail address of the recipient.
 * @property {string} link - The personal link: the address of the page, `#` and the key in base64url.
 */

/**
 * @typedef {Object} RecipientFields
 * @property {string} name - First name of the recipient.
 * @property {string} family - Family name of the recipient.
 * @property {string} mail - Mail address of the recipient.
 */

/**
 * The window of a page in the browser, with the globals of the page, such as
 * `Date`, `URL`, `Blob` and `TextDecoder`. The loader takes them from the
 * window, so that the tests can run the loader in a simulated browser.
 *
 * @typedef {Window & typeof globalThis} Browser
 */

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/**
 * Convert a file system path into a URL path with forward slashes.
 *
 * @param {string} filePath - Path as produced by the `path` module.
 * @param {string} separator - The separator used in `filePath`, normally `path.sep`.
 * @returns {string} The path with every separator replaced by `/`.
 */
function toPosix(filePath, separator) {
  return filePath.split(separator).join('/');
}

/**
 * Relative URL from a directory to a file, with forward slashes.
 *
 * @param {string} fromDirectory - Directory of the page that contains the link.
 * @param {string} target - File the link points to.
 * @returns {string} The relative URL.
 */
function relativeUrl(fromDirectory, target) {
  return toPosix(path.relative(fromDirectory, target), path.sep);
}

/**
 * Replace every `{{key}}` placeholder in a template. split/join is used instead
 * of String#replace so that `$&`, `$'` and `$$` in the value are inserted literally.
 *
 * @param {string} template - Text containing placeholders.
 * @param {string} key - Placeholder name without braces.
 * @param {(string|number)} value - Replacement.
 * @returns {string} The template with all occurrences replaced.
 */
function fill(template, key, value) {
  return template.split('{{' + key + '}}').join(String(value));
}

/**
 * Escape double quotes so a value can be used inside an HTML attribute.
 * Entities such as `&laquo;` are intentionally left alone.
 *
 * @param {string} text - Plain text or HTML.
 * @returns {string} The text with `"` replaced by `&quot;`.
 */
function escapeQuotes(text) {
  return text.replace(/"/g, '&quot;');
}

/**
 * Escape `&`, `<` and `>` so text is shown literally in HTML.
 *
 * @param {string} text - Plain text.
 * @returns {string} HTML-safe text.
 */
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Whether a link target is absolute (has a scheme, starts with `//`, `/` or `#`).
 *
 * @param {string} url - Link target from Markdown.
 * @returns {boolean} True for absolute targets that must not be rewritten.
 */
function isExternalUrl(url) {
  return /^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(url);
}

/**
 * Convert Windows and old Mac line endings to `\n`.
 *
 * @param {string} text - Any text.
 * @returns {string} The text with `\n` line endings only.
 */
function normalizeNewlines(text) {
  return text.replace(/\r\n|\r/g, '\n');
}

// ---------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------

/**
 * Whether a JPEG marker stands alone, without a length field (TEM and RST0-RST7).
 *
 * @param {number} marker - Marker byte.
 * @returns {boolean} True for markers without a payload.
 */
function isStandaloneJpegMarker(marker) {
  if (marker === 0x01) {
    return true;
  }
  if (marker >= 0xd0 && marker <= 0xd7) {
    return true;
  }
  return false;
}

/**
 * Whether a JPEG marker is a Start Of Frame marker, which holds the image size.
 * 0xC4 (DHT), 0xC8 (JPG) and 0xCC (DAC) share the range but are not frames.
 *
 * @param {number} marker - Marker byte.
 * @returns {boolean} True for SOF0-SOF15 except DHT, JPG and DAC.
 */
function isStartOfFrameMarker(marker) {
  if (marker < 0xc0 || marker > 0xcf) {
    return false;
  }
  if (marker === 0xc4 || marker === 0xc8 || marker === 0xcc) {
    return false;
  }
  return true;
}

/**
 * Read the segment structure of a JPEG up to the compressed image data.
 * Reading stops early (with `scanStart` -1) when the data is not a well-formed JPEG.
 *
 * @param {Buffer} buffer - File contents.
 * @returns {JpegLayout} The segments found and where the image data starts.
 */
function readJpegLayout(buffer) {
  const layout = { segments: [], scanStart: -1 };
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return layout;
  }
  let offset = 2;
  while (buffer[offset] === 0xff) {
    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      // Fill byte: markers may be preceded by any number of 0xFF bytes.
      offset += 1;
      continue;
    }
    if (isStandaloneJpegMarker(marker)) {
      layout.segments.push({ marker: marker, start: offset, end: offset + 2 });
      offset += 2;
      continue;
    }
    if (marker === 0xda) {
      layout.scanStart = offset;
      return layout;
    }
    if (marker === 0xd9) {
      return layout;
    }
    if (offset + 4 > buffer.length) {
      return layout;
    }
    const end = offset + 2 + buffer.readUInt16BE(offset + 2);
    if (end > buffer.length) {
      return layout;
    }
    layout.segments.push({ marker: marker, start: offset, end: end });
    offset = end;
  }
  return layout;
}

/**
 * Read an unsigned 16-bit integer in the given byte order.
 *
 * @param {Buffer} buffer - Data.
 * @param {number} offset - Position of the integer.
 * @param {boolean} littleEndian - True for Intel (II) byte order, false for Motorola (MM).
 * @returns {number} The integer.
 */
function readUInt16(buffer, offset, littleEndian) {
  if (littleEndian) {
    return buffer.readUInt16LE(offset);
  }
  return buffer.readUInt16BE(offset);
}

/**
 * Read an unsigned 32-bit integer in the given byte order.
 *
 * @param {Buffer} buffer - Data.
 * @param {number} offset - Position of the integer.
 * @param {boolean} littleEndian - True for Intel (II) byte order, false for Motorola (MM).
 * @returns {number} The integer.
 */
function readUInt32(buffer, offset, littleEndian) {
  if (littleEndian) {
    return buffer.readUInt32LE(offset);
  }
  return buffer.readUInt32BE(offset);
}

/**
 * Read the EXIF orientation from an APP1 segment.
 *
 * @param {Buffer} segment - The complete segment, starting with 0xFF 0xE1.
 * @returns {number} Orientation 1-8, or 1 when the segment has no valid orientation.
 */
function readExifOrientation(segment) {
  if (segment.toString('latin1', 4, 10) !== 'Exif\u0000\u0000') {
    return 1;
  }
  const tiffStart = 10;
  const littleEndian = segment.toString('latin1', tiffStart, tiffStart + 2) === 'II';
  try {
    const directoryStart = tiffStart + readUInt32(segment, tiffStart + 4, littleEndian);
    const entryCount = readUInt16(segment, directoryStart, littleEndian);
    for (let index = 0; index < entryCount; index += 1) {
      const entryStart = directoryStart + 2 + index * 12;
      if (readUInt16(segment, entryStart, littleEndian) === 0x0112) {
        const value = readUInt16(segment, entryStart + 8, littleEndian);
        if (value === 0 || value > 8) {
          return 1;
        }
        return value;
      }
    }
  } catch (error) {
    // A truncated EXIF block cannot carry a usable orientation; fall through.
  }
  return 1;
}

/**
 * Build a minimal APP1/EXIF segment that contains nothing but the orientation,
 * so that rotated photos still display upright after their metadata is removed.
 *
 * @param {number} orientation - EXIF orientation 2-8.
 * @returns {Buffer} A 36-byte JPEG segment.
 */
function exifOrientationSegment(orientation) {
  const segment = Buffer.alloc(36);
  segment.writeUInt16BE(0xffe1, 0);
  segment.writeUInt16BE(34, 2); // segment length, excluding the marker
  segment.write('Exif\u0000\u0000', 4);
  segment.write('MM', 10); // big-endian TIFF header
  segment.writeUInt16BE(42, 12);
  segment.writeUInt32BE(8, 14); // offset of the first directory
  segment.writeUInt16BE(1, 18); // one entry
  segment.writeUInt16BE(0x0112, 20); // tag: Orientation
  segment.writeUInt16BE(3, 22); // type: SHORT
  segment.writeUInt32BE(1, 24); // count
  segment.writeUInt16BE(orientation, 28);
  segment.writeUInt32BE(0, 32); // no further directory
  return segment;
}

/**
 * The orientation stored in a JPEG's EXIF segments. A later segment without an
 * orientation (for example XMP, which is also APP1) does not reset an earlier one.
 *
 * @param {Buffer} buffer - File contents.
 * @param {Array<JpegSegment>} segments - Segments of the file.
 * @returns {number} Orientation 1-8.
 */
function findJpegOrientation(buffer, segments) {
  let orientation = 1;
  for (const segment of segments) {
    if (segment.marker === 0xe1) {
      const segmentOrientation = readExifOrientation(buffer.subarray(segment.start, segment.end));
      if (segmentOrientation !== 1) {
        orientation = segmentOrientation;
      }
    }
  }
  return orientation;
}

/**
 * Stored size and orientation of a JPEG.
 *
 * @param {Buffer} buffer - File contents.
 * @returns {(JpegInfo|null)} Size and orientation, or null if no frame header was found.
 */
function getJpegInfo(buffer) {
  const layout = readJpegLayout(buffer);
  for (const segment of layout.segments) {
    if (isStartOfFrameMarker(segment.marker) && segment.end - segment.start >= 9) {
      return {
        width: buffer.readUInt16BE(segment.start + 7),
        height: buffer.readUInt16BE(segment.start + 5),
        orientation: findJpegOrientation(buffer, layout.segments),
      };
    }
  }
  return null;
}

/**
 * Whether a JPEG segment only carries metadata and is removed from published images.
 * Removed: EXIF/XMP (APP1), APP2 other than ICC profiles, APP3-APP13 (including
 * Photoshop/IPTC), APP15 and comments. Kept: everything needed to show the
 * image correctly, including JFIF (APP0), ICC profiles and Adobe (APP14).
 *
 * @param {number} marker - Marker byte.
 * @param {Buffer} segment - The complete segment.
 * @returns {boolean} True when the segment should be removed.
 */
function isJpegMetadataSegment(marker, segment) {
  if (marker === 0xe1) {
    return true;
  }
  if (marker === 0xe2) {
    return segment.toString('latin1', 4, 16) !== 'ICC_PROFILE\u0000';
  }
  if (marker >= 0xe3 && marker <= 0xed) {
    return true;
  }
  if (marker === 0xef || marker === 0xfe) {
    return true;
  }
  return false;
}

/**
 * Remove metadata from a JPEG. The image data is copied unchanged; if the photo
 * needs rotating, a minimal EXIF segment with only the orientation is added.
 *
 * @param {Buffer} buffer - File contents.
 * @returns {Buffer} The cleaned file, or the input itself if it is not a readable JPEG.
 */
function stripJpegMetadata(buffer) {
  const layout = readJpegLayout(buffer);
  if (layout.scanStart === -1) {
    return buffer;
  }
  const parts = [buffer.subarray(0, 2)];
  let jfifFirst = false;
  for (const segment of layout.segments) {
    const bytes = buffer.subarray(segment.start, segment.end);
    if (!isJpegMetadataSegment(segment.marker, bytes)) {
      if (parts.length === 1 && segment.marker === 0xe0) {
        jfifFirst = true;
      }
      parts.push(bytes);
    }
  }
  const orientation = findJpegOrientation(buffer, layout.segments);
  if (orientation !== 1) {
    // EXIF conventionally follows the start marker, or the JFIF segment if there is one.
    let position = 1;
    if (jfifFirst) {
      position = 2;
    }
    parts.splice(position, 0, exifOrientationSegment(orientation));
  }
  parts.push(buffer.subarray(layout.scanStart));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

/**
 * Whether data starts with the PNG signature.
 *
 * @param {Buffer} buffer - File contents.
 * @returns {boolean} True for PNG files.
 */
function isPng(buffer) {
  return buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

/**
 * Remove text, EXIF and timestamp chunks from a PNG.
 *
 * @param {Buffer} buffer - File contents.
 * @returns {Buffer} The cleaned file, or the input itself if it is not a readable PNG.
 */
function stripPngMetadata(buffer) {
  if (!isPng(buffer)) {
    return buffer;
  }
  const parts = [buffer.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const end = offset + 12 + buffer.readUInt32BE(offset);
    if (end > buffer.length) {
      return buffer;
    }
    if (!PNG_METADATA_CHUNKS.has(type)) {
      parts.push(buffer.subarray(offset, end));
    }
    if (type === 'IEND') {
      return Buffer.concat(parts);
    }
    offset = end;
  }
  return buffer;
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/**
 * Displayed size of a JPEG or PNG image held in memory.
 *
 * @param {Buffer} buffer - File contents.
 * @returns {(ImageSize|null)} Width and height as displayed (EXIF rotation applied), or null.
 */
function getImageSize(buffer) {
  const jpeg = getJpegInfo(buffer);
  if (jpeg !== null) {
    if (jpeg.orientation >= 5) {
      // Orientations 5-8 rotate by 90 degrees, which swaps width and height on screen.
      return { width: jpeg.height, height: jpeg.width };
    }
    return { width: jpeg.width, height: jpeg.height };
  }
  if (isPng(buffer) && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  return null;
}

/**
 * Displayed size of a JPEG or PNG file.
 *
 * @param {string} filePath - Image file.
 * @returns {(ImageSize|null)} Width and height, or null if the file cannot be read or is no JPEG/PNG.
 */
function getImageDimensions(filePath) {
  let buffer = null;
  try {
    buffer = fs.readFileSync(filePath);
  } catch (error) {
    return null;
  }
  return getImageSize(buffer);
}

/**
 * The metadata stripper for a file, chosen by its extension.
 *
 * @param {string} fileName - File name.
 * @returns {(((data: Buffer) => Buffer)|null)} The stripper, or null for files that are copied unchanged.
 */
function findMetadataStripper(fileName) {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === '.jpg' || extension === '.jpeg') {
    return stripJpegMetadata;
  }
  if (extension === '.png') {
    return stripPngMetadata;
  }
  return null;
}

/**
 * Copy a directory recursively. With `stripMetadata`, JPEG and PNG files are
 * written without metadata; all other files are copied byte for byte.
 *
 * @param {string} source - Directory to copy.
 * @param {string} destination - Target directory; created if needed.
 * @param {boolean} stripMetadata - Whether to remove image metadata.
 * @param {CopyStats} stats - Counter, updated for every image that got smaller.
 * @returns {void}
 */
function copyDirectory(source, destination, stripMetadata, stats) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      copyDirectory(from, to, stripMetadata, stats);
      continue;
    }
    let stripper = null;
    if (stripMetadata) {
      stripper = findMetadataStripper(entry.name);
    }
    if (stripper === null) {
      fs.copyFileSync(from, to);
      continue;
    }
    const input = fs.readFileSync(from);
    const output = stripper(input);
    fs.writeFileSync(to, output);
    if (output.length !== input.length) {
      stats.imagesStripped += 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/**
 * Write two hyphens that stand alone, as in `Star Wars -- in a world`, as an em dash, and `\--` as two hyphens (see
 * `TWO_HYPHENS`). Every text goes through this function once, where it is read, so that all pages show it in one form.
 *
 * @param {string} text - Markdown, or the text of a frontmatter field, with `\n` line ends.
 * @returns {string} The text with em dashes.
 */
function withEmDashes(text) {
  /**
   * What stands in the text for one match of `TWO_HYPHENS`.
   *
   * @param {string} match - The whole match.
   * @param {(string|undefined)} literal - Text in which hyphens stay as written.
   * @param {(string|undefined)} element - Name of an HTML element that holds code or CSS.
   * @param {(string|undefined)} backslash - The backslash before two hyphens, or an empty string.
   * @returns {string} The text as written, two hyphens or an em dash.
   */
  function dash(match, literal, element, backslash) {
    if (literal !== undefined) {
      return literal;
    }
    if (backslash !== '') {
      return '--';
    }
    return '—';
  }
  return text.replace(TWO_HYPHENS, dash);
}

/**
 * Apply emphasis: `__strong__`, `**strong**`, `_em_` and `*em*`. Underscores
 * only count at word boundaries, so snake_case words are left alone.
 *
 * @param {string} text - Text without code spans, links or URLs.
 * @returns {string} HTML.
 */
function emphasis(text) {
  return text
    .replace(/(?<![\w_])__(?=\S)(.+?)(?<=\S)__(?![\w_])/g, '<strong>$1</strong>')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![\w_])_(?=\S)(.+?)(?<=\S)_(?![\w_])/g, '<em>$1</em>')
    .replace(/(?<![\w*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\w*])/g, '<em>$1</em>');
}

/**
 * Footnotes of one page, before any reference is rendered.
 *
 * @param {Map<string, string>} definitions - Markdown text of each definition, by name.
 * @returns {Footnotes} The footnotes, none referenced yet.
 */
function createFootnotes(definitions) {
  return { definitions: definitions, referenced: new Map() };
}

/**
 * Footnotes of a text that cannot hold definitions (a home page paragraph, a
 * section introduction, an image caption): references in it stay as written.
 *
 * @returns {Footnotes} Footnotes without definitions.
 */
function noFootnotes() {
  return createFootnotes(new Map());
}

/**
 * Take the marks of quotes (`>`, and `> >` of a quote in a quote) away from the
 * beginning of every line. The text of the quotes stays, and so does every
 * other `>`.
 *
 * @param {string} text - Markdown, with `\n` line ends.
 * @returns {string} The text without the marks.
 */
function withoutQuoteMarks(text) {
  return text.replace(/(^|\n)[^\S\n]*(?:>[^\S\n]*)+/g, '$1');
}

/**
 * Collect the footnote definitions of an article, also those inside a quote.
 * When a name is defined twice, the first definition counts.
 *
 * @param {Array<string>} lines - Lines of the article body.
 * @returns {Map<string, string>} Markdown text of each definition, by name.
 */
function collectFootnoteDefinitions(lines) {
  const definitions = new Map();
  for (const line of lines) {
    const definition = withoutQuoteMarks(line).trim().match(FOOTNOTE_DEFINITION);
    if (definition !== null && !definitions.has(definition[1])) {
      definitions.set(definition[1], definition[2]);
    }
  }
  return definitions;
}

/**
 * The `id` of one reference to a footnote: `fnref-<name>` for the first,
 * `fnref-<name>.2`, `fnref-<name>.3` … for repeated ones. The dot cannot occur
 * in a name, so the ids of different footnotes never collide.
 *
 * @param {string} name - Footnote name.
 * @param {number} occurrence - 1 for the first reference, 2 for the second, and so on.
 * @returns {string} The id.
 */
function footnoteReferenceId(name, occurrence) {
  if (occurrence === 1) {
    return 'fnref-' + name;
  }
  return 'fnref-' + name + '.' + String(occurrence);
}

/**
 * Render a reference to a defined footnote as a superscript link to its
 * definition. The first reference to a footnote gives it the next number.
 *
 * @param {Footnotes} footnotes - Footnotes of the page; the reference is recorded here.
 * @param {string} name - Name of a defined footnote.
 * @returns {string} HTML.
 */
function referenceFootnote(footnotes, name) {
  let footnote = footnotes.referenced.get(name);
  if (footnote === undefined) {
    footnote = { number: footnotes.referenced.size + 1, references: 0 };
    footnotes.referenced.set(name, footnote);
  }
  footnote.references += 1;
  return '<sup><a href="#fn-' + name + '" id="' + footnoteReferenceId(name, footnote.references) +
    '" class="footnote-ref">' + String(footnote.number) + '</a></sup>';
}

/**
 * Render the footnotes section: one list item per referenced footnote, in
 * order of first reference, each with a back link to every reference. Empty
 * when nothing was referenced, so pages without footnotes are unchanged.
 *
 * @param {Footnotes} footnotes - Footnotes of the page, after the body was rendered.
 * @param {(target: string) => string} linkHref - Resolves link targets inside the definitions.
 * @returns {string} HTML, or an empty string.
 */
function renderFootnotes(footnotes, linkHref) {
  // A definition may reference another footnote. A Map iterator also visits
  // entries added while it runs, so such footnotes are rendered too; the back
  // links are built afterwards, when every reference has been counted.
  const texts = new Map();
  for (const name of footnotes.referenced.keys()) {
    texts.set(name, inline(footnotes.definitions.get(name), linkHref, footnotes));
  }
  if (texts.size === 0) {
    return '';
  }
  const items = [];
  for (const name of texts.keys()) {
    const backLinks = [];
    for (let occurrence = 1; occurrence <= footnotes.referenced.get(name).references; occurrence += 1) {
      let label = '&#8617;&#65038;';
      if (occurrence > 1) {
        label += '<sup>' + String(occurrence) + '</sup>';
      }
      backLinks.push('<a href="#' + footnoteReferenceId(name, occurrence) + '" class="footnote-backref" role="doc-backlink">' + label + '</a>');
    }
    items.push('<li id="fn-' + name + '">' + texts.get(name) + ' ' + backLinks.join(' ') + '</li>');
  }
  return '<section class="footnotes" role="doc-endnotes">\n<hr>\n<ol>\n' + items.join('\n') + '\n</ol>\n</section>';
}

/**
 * Convert inline Markdown to HTML: code spans, footnote references, links,
 * bare URLs and emphasis. Raw HTML tags are passed through untouched. A
 * reference to a footnote without definition stays as written.
 *
 * @param {string} text - One line or paragraph of Markdown.
 * @param {(target: string) => string} linkHref - Resolves the target of a `[text](target)` link.
 * @param {Footnotes} footnotes - Footnotes of the page; references are recorded here.
 * @returns {string} HTML.
 */
function inline(text, linkHref, footnotes) {
  const stash = new Map();

  /**
   * Replace one protected span by a placeholder and remember its HTML.
   *
   * @param {string} match - The whole match.
   * @param {(string|undefined)} code - Contents of a code span.
   * @param {(string|undefined)} footnoteName - Name in a footnote reference.
   * @param {(string|undefined)} linkText - Text of a Markdown link.
   * @param {(string|undefined)} href - Target of a Markdown link.
   * @param {(string|undefined)} url - A bare URL.
   * @returns {string} Placeholder `\u0000<index>\u0000`.
   */
  function protect(match, code, footnoteName, linkText, href, url) {
    let html = match;
    if (code !== undefined) {
      html = '<code>' + escapeHtml(code) + '</code>';
    } else if (footnoteName !== undefined) {
      if (footnotes.definitions.has(footnoteName)) {
        html = referenceFootnote(footnotes, footnoteName);
      }
    } else if (linkText !== undefined) {
      html = '<a href="' + linkHref(href.trim()) + '">' + emphasis(linkText) + '</a>';
    } else if (url !== undefined) {
      html = '<a href="' + url + '">' + url + '</a>';
    }
    const index = stash.size;
    stash.set(index, html);
    return '\u0000' + String(index) + '\u0000';
  }

  /**
   * Put the HTML of a protected span back in place of its placeholder.
   *
   * @param {string} match - The placeholder.
   * @param {string} index - Position in the stash, as digits.
   * @returns {string} The stored HTML.
   */
  function restore(match, index) {
    return stash.get(Number(index));
  }

  return emphasis(text.replace(INLINE_TOKENS, protect)).replace(/\u0000(\d+)\u0000/g, restore);
}

/**
 * Close the open list, if any.
 *
 * @param {BlockState} state - Rendering state.
 * @returns {void}
 */
function closeList(state) {
  if (state.openList !== '') {
    state.html.push('</' + state.openList + '>');
    state.openList = '';
  }
}

/**
 * Whether a line of a quote is a line of text: not empty, not a heading, a list item or an image, and not a quote in
 * the quote.
 *
 * @param {string} line - A line of a quote, trimmed and without its `>`.
 * @returns {boolean} True for a line of text.
 */
function isQuoteText(line) {
  return !line.startsWith('>') && isParagraphLine(line);
}

/**
 * Join the lines of text of a quote that follow each other directly into one line, with a `<br>` between them: they
 * are one paragraph. An empty line of the quote (`>` alone) begins the next paragraph.
 *
 * @param {Array<string>} lines - The lines of a quote, without their `>`.
 * @returns {Array<string>} The lines, each paragraph on one line.
 */
function joinQuoteLines(lines) {
  const joined = [];
  let afterText = false;
  for (const line of lines) {
    const trimmed = line.trim();
    const isText = isQuoteText(trimmed);
    if (isText && afterText) {
      joined.push(joined.pop() + '<br>' + trimmed);
    } else {
      joined.push(trimmed);
    }
    afterText = isText;
  }
  return joined;
}

/**
 * Close the open quote, if any: its lines are rendered as blocks of their own,
 * inside a `<blockquote>`. A quote without content leaves nothing.
 *
 * @param {BlockState} state - Rendering state.
 * @param {BlockContext} context - The page the quote belongs to.
 * @returns {void}
 */
function closeQuote(state, context) {
  if (state.openQuote.length > 0) {
    const content = renderBlocks(joinQuoteLines(state.openQuote), context);
    if (content !== '') {
      state.html.push('<blockquote>\n' + content + '\n</blockquote>');
    }
    state.openQuote = [];
  }
}

/**
 * Render a Markdown image line. Local paths are resolved to the article's
 * `images` folder; a non-empty alt text is also shown as a caption.
 *
 * @param {string} alt - Alt text.
 * @param {string} source - Image path or URL.
 * @param {string} outputDir - Directory of the page.
 * @param {string} articleImagesDir - The article's `images` folder in the build directory.
 * @param {(target: string) => string} linkHref - Link resolver for the caption.
 * @returns {string} HTML.
 */
function renderImage(alt, source, outputDir, articleImagesDir, linkHref) {
  let src = source;
  if (!isExternalUrl(source)) {
    let fileName = source;
    if (fileName.startsWith('images/')) {
      fileName = fileName.substring(7);
    }
    src = relativeUrl(outputDir, path.join(articleImagesDir, fileName));
  }
  let html = '<p><img src="' + src + '" alt="' + escapeQuotes(alt) + '" class="article-inline-image"></p>';
  if (alt !== '') {
    html += '\n<p class="article-caption">' + inline(alt, linkHref, noFootnotes()) + '</p>';
  }
  return html;
}

/**
 * Convert an article body from Markdown to HTML (single-language layout).
 *
 * @param {string} markdown - Article body.
 * @param {string} outputDir - Directory of the page in the build directory.
 * @param {string} articleRelativePath - Article folder relative to the content directory.
 * @returns {string} HTML.
 */
function markdownToHtml(markdown, outputDir, articleRelativePath) {
  return renderMarkdown(markdown, outputDir, path.join(path.dirname(outputDir), articleRelativePath));
}

/**
 * The opening tag of a paragraph: with the class `drop-cap` when its first letter stands in two underscores,
 * `__W__hile`.
 *
 * @param {string} text - Markdown text of the paragraph.
 * @returns {string} The opening `<p>`.
 */
function paragraphStart(text) {
  if (DROP_CAP.test(text)) {
    return '<p class="drop-cap">';
  }
  return '<p>';
}

/**
 * The text of a paragraph without the underscores of its drop cap: `__W__hile` is `While`.
 *
 * @param {string} text - Markdown text of a paragraph.
 * @returns {string} The text.
 */
function withoutDropCap(text) {
  return text.replace(DROP_CAP, '$1');
}

/**
 * Render lines of Markdown as blocks. Every non-empty line is a block: a
 * heading, a list item, an image or a paragraph. Consecutive lines that begin
 * with `>` are one quote, whose text is rendered in the same way. Footnote
 * definitions are left out.
 *
 * @param {Array<string>} lines - Lines of an article body, or of a quote in it.
 * @param {BlockContext} context - The page the lines belong to.
 * @returns {string} HTML, or an empty string when the lines hold no block.
 */
function renderBlocks(lines, context) {
  const state = { html: [], openList: '', openQuote: [] };
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('>')) {
      closeList(state);
      state.openQuote.push(trimmed.substring(1));
      continue;
    }

    closeQuote(state, context);

    if (trimmed === '') {
      closeList(state);
      continue;
    }

    if (FOOTNOTE_DEFINITION.test(trimmed)) {
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.*)/);
    if (heading !== null) {
      closeList(state);
      const level = String(heading[1].length);
      state.html.push('<h' + level + '>' + inline(heading[2], context.linkHref, context.footnotes) + '</h' + level + '>');
      continue;
    }

    const bullet = trimmed.match(/^[-*]\s+(.*)/);
    const numbered = trimmed.match(/^\d+[.)]\s+(.*)/);
    if (bullet !== null || numbered !== null) {
      let listType = 'ol';
      let item = numbered;
      if (bullet !== null) {
        listType = 'ul';
        item = bullet;
      }
      if (state.openList !== listType) {
        closeList(state);
        state.html.push('<' + listType + '>');
        state.openList = listType;
      }
      state.html.push('<li>' + inline(item[1], context.linkHref, context.footnotes) + '</li>');
      continue;
    }

    closeList(state);

    const image = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (image !== null) {
      state.html.push(renderImage(image[1], image[2].trim(), context.outputDir, path.join(context.articleDir, 'images'), context.linkHref));
      continue;
    }

    state.html.push(paragraphStart(trimmed) + inline(withoutDropCap(trimmed), context.linkHref, context.footnotes) + '</p>');
  }
  closeList(state);
  closeQuote(state, context);
  return state.html.join('\n');
}

/**
 * Convert an article body from Markdown to HTML: its blocks (see
 * `renderBlocks`), then the footnote definitions as a footnotes section at the
 * end.
 *
 * @param {string} markdown - Article body.
 * @param {string} outputDir - Directory of the page in the build directory.
 * @param {string} articleDir - Where the article's `images/` and `pdfs/` are published.
 * @returns {string} HTML.
 */
function renderMarkdown(markdown, outputDir, articleDir) {

  /**
   * Resolve `pdfs/...` link targets to the article's PDF folder.
   *
   * @param {string} href - Link target from Markdown.
   * @returns {string} The target to use in HTML.
   */
  function linkHref(href) {
    if (href.startsWith('pdfs/')) {
      return relativeUrl(outputDir, path.join(articleDir, 'pdfs', href.substring(5)));
    }
    return href;
  }

  const lines = normalizeNewlines(markdown).split('\n');
  const footnotes = createFootnotes(collectFootnoteDefinitions(lines));
  const blocks = renderBlocks(lines, { outputDir: outputDir, articleDir: articleDir, linkHref: linkHref, footnotes: footnotes });
  const footnotesSection = renderFootnotes(footnotes, linkHref);
  if (footnotesSection !== '') {
    return blocks + '\n' + footnotesSection;
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

/**
 * Parse `key: value` lines of a frontmatter block.
 *
 * @param {string} block - Lines between the `---` markers.
 * @returns {Object<string, string>} Field values, trimmed; the fields that are text with em dashes.
 */
function parseFrontmatter(block) {
  const fields = Object.create(null);
  for (const line of block.split('\n')) {
    const match = line.match(/^(\w+):\s*(.*)/);
    if (match !== null) {
      fields[match[1]] = match[2].trim();
    }
  }
  for (const name of TEXT_FIELDS) {
    if (name in fields) {
      fields[name] = withEmDashes(fields[name]);
    }
  }
  return fields;
}

/**
 * Value of a frontmatter field.
 *
 * @param {Object<string, string>} fields - Parsed frontmatter.
 * @param {string} name - Field name.
 * @returns {string} The value, or an empty string if the field is absent.
 */
function fieldOrEmpty(fields, name) {
  if (name in fields) {
    return fields[name];
  }
  return '';
}

/**
 * The publication states that a frontmatter sets to `true`: `draft`, `preview`
 * and `publish`, in this order. An empty value, or any value but `true`, does
 * not set a state.
 *
 * @param {Object<string, string>} fields - Parsed frontmatter.
 * @returns {Array<string>} The states set, the least public first; empty when none is set.
 */
function markedStates(fields) {
  const marked = [];
  for (const state of PUBLICATION_STATES) {
    if (fieldOrEmpty(fields, state) === 'true') {
      marked.push(state);
    }
  }
  return marked;
}

/**
 * The result for a file that is not built because it is a draft: marked
 * `draft: true`, or marked with no state at all.
 *
 * @param {Array<string>} marked - The states the frontmatter sets, from markedStates.
 * @returns {ParseResult} The result, without article.
 */
function draftResult(marked) {
  return { article: null, draft: true, skipReason: 'draft', marked: marked };
}

/**
 * Whether a file is a draft: the least public state it sets is `draft`, or it sets none.
 *
 * @param {Array<string>} marked - The states the frontmatter sets, from markedStates.
 * @returns {boolean} True for a draft.
 */
function isDraft(marked) {
  return marked.length === 0 || marked[0] === 'draft';
}

/**
 * The `caption:` of an article. The field was once named `explanation:`; an
 * article that still has `explanation:` stops the build, so that its caption
 * is not lost without a word.
 *
 * @param {Object<string, string>} fields - Parsed frontmatter.
 * @param {string} filePath - Path of the file, named in the error.
 * @returns {string} The caption, or an empty string if the field is absent.
 * @throws {Error} When the frontmatter has `explanation:`.
 */
function captionField(fields, filePath) {
  if ('explanation' in fields) {
    throw new Error(filePath + ': explanation: is no longer read. Write caption: instead, with the same text.');
  }
  return fieldOrEmpty(fields, 'caption');
}

/**
 * Parse the `order:` field.
 *
 * @param {string} text - Field value.
 * @returns {(number|null)} The number, or null when the field is empty or not a finite number.
 */
function parseOrder(text) {
  if (text === '') {
    return null;
  }
  const value = Number(text);
  if (Number.isFinite(value)) {
    return value;
  }
  return null;
}

/**
 * Whether a year is a leap year of the Gregorian calendar.
 *
 * @param {number} year - The year.
 * @returns {boolean} True for 2024 and 2000, false for 2023 and 1900.
 */
function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * How many days a month has.
 *
 * @param {number} year - The year, for February.
 * @param {number} month - The month, 1 to 12.
 * @returns {number} 28 to 31.
 */
function daysInMonth(year, month) {
  if (month === 2) {
    if (isLeapYear(year)) {
      return 29;
    }
    return 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

/**
 * Whether three numbers are a real date of the calendar.
 *
 * @param {number} year - The year.
 * @param {number} month - The month, 1 to 12.
 * @param {number} day - The day of the month.
 * @returns {boolean} False for month 13, for day 0 and for 30 February.
 */
function isCalendarDate(year, month, day) {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/**
 * Parse the `updated:` field: the day an article was last corrected.
 *
 * @param {string} text - Field value; empty when the field is absent.
 * @param {string} filePath - The file, named in the error.
 * @returns {string} The date as written, `yyyy-mm-dd`, or an empty string when there is none.
 * @throws {Error} When the value is not a real date written as `yyyy-mm-dd`.
 */
function parseUpdated(text, filePath) {
  if (text === '') {
    return '';
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match === null || !isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
    throw new Error(filePath + ': updated: "' + text + '" is not a date. Write updated: yyyy-mm-dd, for example updated: 2026-12-06.');
  }
  return text;
}

/**
 * A path in the content directory as the errors name it: `content/updates/2026/`.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} target - A file or folder in the content directory.
 * @returns {string} The name of the content directory and the path in it, with forward slashes, without a slash at the end.
 */
function contentPath(contentDir, target) {
  return path.basename(contentDir) + '/' + toPosix(path.relative(contentDir, target), path.sep);
}

/**
 * The error for a path of dated content that does not fit the structure.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} target - The file or folder, named in the error.
 * @returns {Error} The error.
 */
function datedStructureError(contentDir, target) {
  return new Error(
    'Dated content: ' + contentPath(contentDir, target) + ' does not fit ' + path.basename(contentDir) +
      '/<section>/<yyyy>/<mm>/<dd>/<article>/<file>.md. A folder of four digits directly under a section starts a date: ' +
      'a month of two digits, a day of two digits and an article folder follow.'
  );
}

/**
 * The date of a dated folder, checked against the calendar.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} dayDir - The folder of the day, `content/<section>/<yyyy>/<mm>/<dd>`.
 * @param {Array<string>} parts - The year, the month and the day, as written in the folders.
 * @returns {string} The date, `yyyy-mm-dd`.
 * @throws {Error} Naming the folder, when the three are not a real date.
 */
function datedFolderDate(contentDir, dayDir, parts) {
  if (!isCalendarDate(Number(parts[0]), Number(parts[1]), Number(parts[2]))) {
    throw new Error('Dated content: ' + contentPath(contentDir, dayDir) + '/ is not a calendar date.');
  }
  return parts.join('-');
}

/**
 * The date of a Markdown file from its path, for a single-language site:
 * `content/<section>/<yyyy>/<mm>/<dd>/<article>/<file>.md` is dated, a folder of
 * exactly four digits directly under the section starts the date.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} filePath - The Markdown file.
 * @returns {string} The date, `yyyy-mm-dd`, or an empty string for an undated file.
 * @throws {Error} When a folder of four digits under a section does not lead to a real date and an article folder.
 */
function datedPathDate(contentDir, filePath) {
  const parts = path.relative(contentDir, filePath).split(path.sep);
  if (!/^\d{4}$/.test(parts[1])) {
    return '';
  }
  if (parts.length !== 6 || !/^\d{2}$/.test(parts[2]) || !/^\d{2}$/.test(parts[3])) {
    throw datedStructureError(contentDir, filePath);
  }
  return datedFolderDate(contentDir, path.join(contentDir, parts[0], parts[1], parts[2], parts[3]), [parts[1], parts[2], parts[3]]);
}

/**
 * The folders of dated content in a folder: the months of a year, the days of
 * a month, or the articles of a day.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} directory - The folder of the year, of the month or of the day.
 * @param {RegExp} pattern - What the name of a folder must look like.
 * @returns {Array<string>} The names of the folders, sorted.
 * @throws {Error} When a folder does not look like the pattern, or a Markdown file stands in the folder.
 */
function datedFolders(contentDir, directory, pattern) {
  const names = [];
  for (const name of fs.readdirSync(directory).sort()) {
    const entry = path.join(directory, name);
    if (fs.statSync(entry).isDirectory()) {
      if (!pattern.test(name)) {
        throw datedStructureError(contentDir, entry);
      }
      names.push(name);
    } else if (name.endsWith('.md')) {
      throw datedStructureError(contentDir, entry);
    }
  }
  return names;
}

/**
 * The article folders of a section in dated content: every folder of
 * `<section>/<yyyy>/<mm>/<dd>/` with its date.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} sectionDir - The section folder.
 * @param {string} year - The folder of the year, four digits, directly under the section.
 * @returns {Array<{date: string, name: string, dir: string, path: string}>} The article folders in the order of their
 *   dates, with the date, the name of the folder, the folder and the date as a path (`2026/12/06`).
 * @throws {Error} When the folders do not fit the structure or a date is not real.
 */
function datedArticleFolders(contentDir, sectionDir, year) {
  const found = [];
  const yearDir = path.join(sectionDir, year);
  for (const month of datedFolders(contentDir, yearDir, /^\d{2}$/)) {
    const monthDir = path.join(yearDir, month);
    for (const day of datedFolders(contentDir, monthDir, /^\d{2}$/)) {
      const dayDir = path.join(monthDir, day);
      const date = datedFolderDate(contentDir, dayDir, [year, month, day]);
      for (const name of datedFolders(contentDir, dayDir, /./)) {
        found.push({ date: date, name: name, dir: path.join(dayDir, name), path: [year, month, day].join('/') });
      }
    }
  }
  return found;
}

/**
 * The folders of a date as part of a path: `2026-12-06` is `2026/12/06`.
 *
 * @param {string} date - The date, `yyyy-mm-dd`, or an empty string.
 * @returns {string} The folders, or an empty string for no date.
 */
function dateFolders(date) {
  return date.split('-').join('/');
}

/**
 * The locale for the dates of a language: English is written the British way,
 * `6 December 2026`.
 *
 * @param {string} lang - Language code of the page.
 * @returns {string} The locale.
 */
function dateLocale(lang) {
  if (lang === 'en') {
    return 'en-GB';
  }
  return lang;
}

/**
 * A date formatter for a language. A code that is not a language falls back to British English.
 *
 * @param {string} lang - Language code of the page.
 * @param {Object<string, string>} options - Options of Intl.DateTimeFormat, without the time zone.
 * @returns {Intl.DateTimeFormat} The formatter, set to UTC so that the day never shifts.
 */
function dateFormatter(lang, options) {
  const settings = Object.assign({ timeZone: 'UTC' }, options);
  try {
    return new Intl.DateTimeFormat([dateLocale(lang), 'en-GB'], settings);
  } catch (error) {
    return new Intl.DateTimeFormat('en-GB', settings);
  }
}

/**
 * A date as text for readers.
 *
 * @param {string} date - The date, `yyyy-mm-dd`.
 * @param {string} lang - Language code of the page.
 * @returns {string} For English `6 December 2026`, for German `6. Dezember 2026`.
 */
function displayDate(date, lang) {
  return dateFormatter(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(date));
}

/**
 * The short name of the month of a date. Every month name has the same width
 * in the list of the dated articles, so September is written with three
 * letters: `Intl.DateTimeFormat` writes `Sept` in British English, and `sept`
 * or `sept.` in other languages (French, Spanish, Romanian, Estonian); those
 * become `Sep` and `sep`. Every other name stays as `Intl.DateTimeFormat` writes it.
 *
 * @param {Intl.DateTimeFormat} formatter - A formatter for the short month, from `dateFormatter`.
 * @param {string} date - The date, `yyyy-mm-dd`.
 * @returns {string} The short name of the month.
 */
function shortMonthName(formatter, date) {
  const name = formatter.format(new Date(date));
  if (/^sept\.?$/i.test(name)) {
    return name.slice(0, 3);
  }
  return name;
}

/**
 * Fill the placeholders of a date field of the article template, or remove
 * the template lines that hold them when the article has no such date.
 *
 * @param {string} html - The article template, partly filled.
 * @param {string} name - `date` or `updated`: the placeholders are `{{name}}`, the text, and `{{nameIso}}`, `yyyy-mm-dd`.
 * @param {string} date - The date, `yyyy-mm-dd`, or an empty string.
 * @param {string} lang - Language code of the page.
 * @returns {string} The template with the placeholders filled, or without their lines.
 */
function fillDateFields(html, name, date, lang) {
  if (date === '') {
    return html.replace(new RegExp('^[^\\n]*{{' + name + '(?:Iso)?}}[^\\n]*\\n?', 'gm'), '');
  }
  return fill(fill(html, name, displayDate(date, lang)), name + 'Iso', date);
}

/**
 * The ending of the name in `{{dated:section:older}}`: the list without the newest article.
 *
 * @type {string}
 */
const OLDER_ENDING = ':older';

/**
 * Why a name in `{{dated:name}}` or `{{latest:name}}` is not a section of dated content.
 *
 * @param {string} name - Section folder.
 * @param {Settings} settings - Build settings, with the dated sections.
 * @returns {string} The message of the error, or an empty string when the section is fine.
 */
function datedSectionProblem(name, settings) {
  const section = settings.dated.get(name);
  const folder = path.basename(settings.contentDir) + '/' + name + '/';
  if (section === undefined) {
    return 'The list ' + name + ' expects dated content; ' + folder + ' is not a section of the site.';
  }
  if (section.undated.length > 0) {
    return 'The list ' + name + ' expects dated content; ' + section.undated[0] + ' is undated.';
  }
  return '';
}

/**
 * The dated articles of a section for a page: the articles of the language of the page, newest first.
 *
 * @param {string} name - Section folder.
 * @param {string} lang - Language of the page.
 * @param {Settings} settings - Build settings, with the dated sections.
 * @returns {Array<DatedEntry>} The entries; none for a section without dated articles.
 * @throws {Error} When the section does not exist or holds undated articles.
 */
function datedEntriesOfPage(name, lang, settings) {
  const problem = datedSectionProblem(name, settings);
  if (problem !== '') {
    throw new Error(problem);
  }
  const entries = [];
  for (const entry of settings.dated.get(name).entries) {
    if (entry.lang === '' || entry.lang === lang) {
      entries.push(entry);
    }
  }
  return entries;
}

/**
 * The date box of an article: the `<time>` element with the short month and the day.
 *
 * @param {DatedEntry} entry - The article.
 * @param {Intl.DateTimeFormat} monthNames - Formatter for the short month, from `dateFormatter`.
 * @returns {string} HTML.
 */
function dateBoxHtml(entry, monthNames) {
  return '<time class="home-update-date" datetime="' + entry.date + '">' +
    '<span class="home-update-month">' + shortMonthName(monthNames, entry.date) + '</span>' +
    '<span class="home-update-day">' + String(Number(entry.date.slice(8))) + '</span></time>';
}

/**
 * The list of dated articles of a section: the `<li>` elements for the `<ul>`
 * of the template, newest first, with a heading `<li>` for every year.
 *
 * @param {string} name - What stands after `dated:`: the section folder, or the section folder and `:older` for the list without the newest article.
 * @param {string} pageFile - Where the page with the placeholder is written.
 * @param {string} lang - Language of that page.
 * @param {Settings} settings - Build settings, with the dated sections.
 * @returns {string} HTML, one `<li>` per line; empty for a section without dated articles.
 * @throws {Error} When the section does not exist or holds undated articles.
 */
function datedListHtml(name, pageFile, lang, settings) {
  let entries;
  if (name.endsWith(OLDER_ENDING)) {
    entries = datedEntriesOfPage(name.slice(0, -OLDER_ENDING.length), lang, settings).slice(1);
  } else {
    entries = datedEntriesOfPage(name, lang, settings);
  }
  const monthNames = dateFormatter(lang, { month: 'short' });
  const lines = [];
  let year;
  for (const entry of entries) {
    if (entry.date.slice(0, 4) !== year) {
      year = entry.date.slice(0, 4);
      lines.push('<li class="home-updates-year">' + year + '</li>');
    }
    lines.push(
      '<li class="home-update">' + dateBoxHtml(entry, monthNames) +
        '<a class="home-update-name" href="' + relativeUrl(path.dirname(pageFile), entry.file) + '">' + entry.title + '</a></li>'
    );
  }
  return lines.join('\n');
}

/**
 * The preview of the newest dated article of a section: a link with the date
 * box and the title, the image of the article and its intro.
 *
 * @param {string} name - Section folder, as written in `{{latest:name}}`.
 * @param {string} pageFile - Where the page with the placeholder is written.
 * @param {string} lang - Language of that page.
 * @param {Settings} settings - Build settings, with the dated sections.
 * @returns {string} HTML, one element per line; empty for a section without dated articles in the language of the page.
 * @throws {Error} When the section does not exist or holds undated articles.
 */
function latestPreviewHtml(name, pageFile, lang, settings) {
  const entries = datedEntriesOfPage(name, lang, settings);
  if (entries.length === 0) {
    return '';
  }
  const entry = entries[0];
  const pageDirectory = path.dirname(pageFile);
  const lines = [
    '<a class="update-preview" href="' + relativeUrl(pageDirectory, entry.file) + '">',
    '<span class="home-update update-preview-header">' + dateBoxHtml(entry, dateFormatter(lang, { month: 'short' })) +
      '<span class="home-update-name update-preview-name">' + entry.title + '</span></span>',
  ];
  if (entry.image !== '') {
    let alt = entry.caption;
    if (alt === '') {
      alt = entry.title;
    }
    lines.push(
      '<img class="update-preview-image" src="' + relativeUrl(pageDirectory, entry.image) + '" alt="' + escapeQuotes(escapeHtml(alt)) + '">'
    );
  }
  let intro = escapeHtml(entry.intro);
  if (intro !== '') {
    intro += '&nbsp;';
  }
  lines.push('<span class="update-preview-intro">' + intro + '<span class="update-preview-more">&rarr;</span></span>');
  lines.push('</a>');
  return lines.join('\n');
}

/**
 * Fill every `{{latest:section}}` and `{{dated:section}}` of a page: the preview of the newest dated article of
 * the section, and the list of its dated articles.
 *
 * @param {string} html - The page.
 * @param {string} pageFile - Where the page is written.
 * @param {string} lang - Language of the page.
 * @param {Settings} settings - Build settings, with the dated sections.
 * @returns {string} The page with the previews and the lists filled in.
 * @throws {Error} When a placeholder names a section that does not exist or holds undated articles.
 */
function fillDatedLists(html, pageFile, lang, settings) {
  /**
   * The preview for one placeholder.
   *
   * @param {string} match - The placeholder.
   * @param {string} name - The section after `latest:`.
   * @returns {string} The preview.
   */
  function preview(match, name) {
    return latestPreviewHtml(name, pageFile, lang, settings);
  }

  /**
   * The list for one placeholder.
   *
   * @param {string} match - The placeholder.
   * @param {string} name - The section after `dated:`, with `:older` or without.
   * @returns {string} The list.
   */
  function list(match, name) {
    return datedListHtml(name, pageFile, lang, settings);
  }
  return html.replace(LATEST_PLACEHOLDER, preview).replace(DATED_PLACEHOLDER, list);
}

/**
 * The section that a `{{dated:…}}` or `{{latest:…}}` placeholder names: what follows `dated:` without the ending
 * `:older`, or what follows `latest:`.
 *
 * @param {RegExpMatchArray} match - A match of DATED_OR_LATEST_PLACEHOLDER.
 * @returns {string} The section folder.
 */
function datedSectionOfPlaceholder(match) {
  let name = match[2];
  if (match[1] === 'dated' && name.endsWith(OLDER_ENDING)) {
    name = name.slice(0, -OLDER_ENDING.length);
  }
  return name;
}

/**
 * Check the lists and previews of dated articles that the templates name,
 * before anything is built: every section must be a section folder of the
 * content directory and hold dated articles only.
 *
 * @param {Templates} templates - The templates: `index.html`, `article.html` and the template pages are searched.
 * @param {Settings} settings - Build settings, with the dated sections.
 * @returns {void}
 * @throws {Error} Naming the template: a section that does not exist or holds undated articles.
 */
function checkDatedLists(templates, settings) {
  for (const template of searchedTemplates(templates)) {
    for (const match of template.html.matchAll(DATED_OR_LATEST_PLACEHOLDER)) {
      const name = datedSectionOfPlaceholder(match);
      const problem = datedSectionProblem(name, settings);
      if (problem !== '') {
        throw new Error(problem + ' It is named in ' + path.basename(settings.templatesDir) + '/' + template.name + '.');
      }
    }
  }
}

/**
 * Put the dated entries in the order of a list: the newest first, the same day by file.
 *
 * @param {DatedEntry} first - One entry.
 * @param {DatedEntry} second - Another entry.
 * @returns {number} Negative, zero or positive, as Array#sort expects.
 */
function compareDatedEntries(first, second) {
  if (first.date > second.date) {
    return -1;
  }
  if (first.date < second.date) {
    return 1;
  }
  if (first.file < second.file) {
    return -1;
  }
  if (first.file > second.file) {
    return 1;
  }
  return 0;
}

/**
 * Whether a line of an article body is a paragraph of the page: it is not empty, and it is not a footnote
 * definition, a heading, a list item or a line with only an image (see `renderBlocks`).
 *
 * @param {string} line - A line of the body, trimmed and without the marks of a quote.
 * @returns {boolean} True for a paragraph.
 */
function isParagraphLine(line) {
  if (line === '' || FOOTNOTE_DEFINITION.test(line)) {
    return false;
  }
  return !/^#{1,6}\s+/.test(line) && !/^[-*]\s+/.test(line) && !/^\d+[.)]\s+/.test(line) && !/^!\[([^\]]*)\]\(([^)]+)\)$/.test(line);
}

/**
 * The first paragraph of an article body as plain text, for the preview of
 * `{{latest:section}}`. As in the page, every line of text is a paragraph,
 * also a line of a quote, which loses its `>`. Emphasis, links, code marks,
 * footnote references and raw HTML tags are removed; the text of a link stays
 * (the target of a link is not used).
 *
 * @param {string} body - Markdown body of the article.
 * @returns {string} The text, or an empty string when the article has no paragraph.
 */
function introOfBody(body) {
  for (const line of withoutQuoteMarks(normalizeNewlines(body)).split('\n')) {
    const trimmed = line.trim();
    if (isParagraphLine(trimmed)) {
      return inline(withoutDropCap(trimmed), String, noFootnotes()).replace(/<[^>]*>/g, '').replace(/\[\^[\w-]+\]/g, '').replace(/\s+/g, ' ').trim();
    }
  }
  return '';
}

/**
 * The entry of a dated article in the lists and previews of its section.
 *
 * @param {Article} article - The dated article.
 * @param {string} file - Where the page of the article is written.
 * @param {string} lang - Language of the page, or an empty string in a single-language site.
 * @param {string} articleDir - Where the `images/` and `pdfs/` of the article are published.
 * @returns {DatedEntry} The entry.
 */
function datedEntry(article, file, lang, articleDir) {
  let image = '';
  if (article.image !== '') {
    image = path.join(articleDir, article.image);
  }
  return {
    date: article.date,
    title: article.title,
    file: file,
    lang: lang,
    image: image,
    caption: article.caption,
    intro: introOfBody(article.body),
  };
}

/**
 * The sections of a single-language site with their dated and undated articles; a preview is in none.
 *
 * @param {Array<Article>} articles - The articles to build; the previews are left out.
 * @param {Settings} settings - Build settings.
 * @returns {Map<string, DatedSection>} Every folder of the content directory, by name.
 */
function datedSectionsOfArticles(articles, settings) {
  const sections = new Map();
  for (const name of fs.readdirSync(settings.contentDir).sort()) {
    if (fs.statSync(path.join(settings.contentDir, name)).isDirectory()) {
      sections.set(name, { entries: [], undated: [] });
    }
  }
  for (const article of articles) {
    const location = articleOutput(article, settings.contentDir);
    const parts = path.relative(settings.contentDir, article.filePath).split(path.sep);
    if (parts.length < 2 || article.preview) {
      continue;
    }
    const section = sections.get(parts[0]);
    if (article.date === '') {
      section.undated.push(contentPath(settings.contentDir, location.articleDir) + '/');
    } else {
      section.entries.push(datedEntry(
        article,
        path.join(settings.buildDir, location.relativeDir, location.folderName + '.html'),
        '',
        path.join(settings.buildDir, location.articleRelativePath)
      ));
    }
  }
  for (const section of sections.values()) {
    section.entries.sort(compareDatedEntries);
  }
  return sections;
}

/**
 * The category that a section folder gives to its articles: the words of the
 * folder name, separated by `-` or `_`, each with a capital first letter and
 * written with a space between them. `capabilities` is `Capabilities` and
 * `renewable-energy` is `Renewable Energy`; the folder `home` gives `Home`,
 * the category of the home article.
 *
 * @param {string} folder - Name of the section folder.
 * @returns {string} The category; empty when the folder name has no letters or digits.
 */
function categoryOfFolder(folder) {
  const words = [];
  for (const word of folder.split(/[-_\s]+/)) {
    if (word !== '') {
      words.push(word.charAt(0).toUpperCase() + word.slice(1));
    }
  }
  return words.join(' ');
}

/**
 * The two-level section folder that holds a Markdown file: in
 * `content/<page>/<section>/<article>/<file>.md`, the folder `<section>`.
 *
 * @param {string} contentDir - Content directory.
 * @param {string} filePath - The Markdown file.
 * @param {Set<string>} sectionDirs - The folders of the two-level sections of the content directory (see sectionFolders).
 * @returns {string} The section folder, or an empty string for a file that is in none.
 */
function sectionFolderOfFile(contentDir, filePath, sectionDirs) {
  const dir = path.join(contentDir, path.relative(contentDir, filePath).split(path.sep).slice(0, 2).join(path.sep));
  if (sectionDirs.has(dir)) {
    return dir;
  }
  return '';
}

/**
 * The default category of a Markdown file of a single-language site: the
 * category of its section folder. The section folder is the first folder below
 * the content directory, or, in two-level content, the folder below that
 * (`content/<page>/<section>/<article>/<file>.md`).
 *
 * @param {string} contentDir - Content directory.
 * @param {string} filePath - The Markdown file.
 * @param {Set<string>} sectionDirs - The folders of the two-level sections of the content directory (see sectionFolders).
 * @returns {string} The category; empty for a file directly in the content directory, which has no section.
 */
function sectionCategory(contentDir, filePath, sectionDirs) {
  const sectionDir = sectionFolderOfFile(contentDir, filePath, sectionDirs);
  if (sectionDir !== '') {
    return categoryOfFolder(path.basename(sectionDir));
  }
  const parts = path.relative(contentDir, filePath).split(path.sep);
  if (parts.length < 2) {
    return '';
  }
  return categoryOfFolder(parts[0]);
}

/**
 * Whether a folder holds a Markdown file itself, which makes it an article folder.
 *
 * @param {string} directory - The folder.
 * @returns {boolean} True when a file of the folder ends in `.md`.
 */
function holdsMarkdown(directory) {
  for (const name of fs.readdirSync(directory)) {
    if (name.endsWith('.md') && fs.statSync(path.join(directory, name)).isFile()) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a folder holds an article folder, which, without a Markdown file of
 * its own, makes it a section folder.
 *
 * @param {string} directory - The folder.
 * @returns {boolean} True when a folder inside it holds a Markdown file.
 */
function holdsArticleFolder(directory) {
  for (const name of fs.readdirSync(directory)) {
    const entry = path.join(directory, name);
    if (fs.statSync(entry).isDirectory() && holdsMarkdown(entry)) {
      return true;
    }
  }
  return false;
}

/**
 * The page folders of the content directory, and what each holds: the folders
 * directly below the content directory, each with its section folders. A folder
 * of exactly four digits directly below a page folder is a year of dated
 * content and counts as neither. Of the other folders below a page folder, one
 * that holds a Markdown file is an article folder, and one that holds no
 * Markdown file but a folder with one is a section folder.
 *
 * @param {string} contentDir - Content directory.
 * @returns {Array<PageFolder>} The page folders, by name.
 */
function readPageFolders(contentDir) {
  const pages = [];
  for (const pageName of fs.readdirSync(contentDir).sort()) {
    const pageDir = path.join(contentDir, pageName);
    if (!fs.statSync(pageDir).isDirectory()) {
      continue;
    }
    const page = { name: pageName, dir: pageDir, sections: [], firstArticle: '' };
    for (const name of fs.readdirSync(pageDir).sort()) {
      const dir = path.join(pageDir, name);
      if (!fs.statSync(dir).isDirectory() || YEAR_FOLDER.test(name)) {
        continue;
      }
      if (holdsMarkdown(dir)) {
        if (page.firstArticle === '') {
          page.firstArticle = dir;
        }
      } else if (holdsArticleFolder(dir)) {
        page.sections.push({ page: pageName, name: name, dir: dir });
      }
    }
    pages.push(page);
  }
  return pages;
}

/**
 * The folders of all two-level sections of a content directory.
 *
 * @param {Array<PageFolder>} pages - The page folders.
 * @returns {Set<string>} The section folders.
 */
function sectionFolders(pages) {
  const folders = new Set();
  for (const page of pages) {
    for (const section of page.sections) {
      folders.add(section.dir);
    }
  }
  return folders;
}

/**
 * Read what a `{{sections:…}}` placeholder names: `capabilities/portal,batteries`
 * is the page `capabilities` and its sections `portal` and `batteries`.
 *
 * @param {string} text - What follows `sections:` in the placeholder.
 * @param {string} templateName - The template that holds the placeholder, as the errors name it.
 * @returns {SectionList} The page and the sections, in the order written.
 * @throws {Error} Naming the template, when the text does not read `<page>/<section>[,<section>…]`, or names a section twice.
 */
function parseSectionList(text, templateName) {
  const match = text.match(/^([^/,]+)\/([^/,]+(?:,[^/,]+)*)$/);
  if (match === null) {
    throw sectionListError(text, templateName);
  }
  const page = match[1].trim();
  const sections = match[2].split(',');
  for (let index = 0; index < sections.length; index += 1) {
    sections[index] = sections[index].trim();
  }
  if (page === '' || sections.includes('')) {
    throw sectionListError(text, templateName);
  }
  for (let index = 1; index < sections.length; index += 1) {
    if (sections.indexOf(sections[index]) < index) {
      throw new Error('{{sections:' + text + '}} in ' + templateName + ' names the section ' + sections[index] + ' twice.');
    }
  }
  return { page: page, sections: sections };
}

/**
 * The error for a `{{sections:…}}` placeholder that is not written as a page and its sections.
 *
 * @param {string} text - What follows `sections:` in the placeholder.
 * @param {string} templateName - The template that holds the placeholder.
 * @returns {Error} The error.
 */
function sectionListError(text, templateName) {
  return new Error(
    '{{sections:' + text + '}} in ' + templateName + ' does not read {{sections:<page>/<section>,<section>,…}}: ' +
      'the page folder and the first section, then more sections of the page, separated by commas.'
  );
}

/**
 * The templates in which placeholders of lists are searched and filled: `index.html`, `article.html` and the template pages.
 *
 * @param {Templates} templates - The templates.
 * @returns {Array<TemplatePage>} Name and contents of each.
 */
function searchedTemplates(templates) {
  const searched = [
    { name: 'index.html', html: templates.index },
    { name: 'article.html', html: templates.article },
  ];
  for (const page of templates.pages) {
    searched.push(page);
  }
  return searched;
}

/**
 * Check the two-level sections of the content against the templates, before
 * anything is built: every `{{sections:…}}` of the templates names sections
 * that have a folder, a page that a list names holds sections only, and every
 * section folder is named by a list. The lists that are read are kept in
 * `settings.sectionLists`.
 *
 * @param {Array<PageFolder>} pages - The page folders of the content directory.
 * @param {Templates} templates - The templates: `index.html`, `article.html` and the template pages are searched.
 * @param {Settings} settings - Build settings.
 * @returns {void}
 * @throws {Error} Naming the template or the folder: a list that is not written as above, a section named that has no
 *   folder, a page that holds article folders and section folders, or a section folder that no list names.
 */
function checkSections(pages, templates, settings) {
  const contentName = path.basename(settings.contentDir);
  const named = new Map();
  for (const template of searchedTemplates(templates)) {
    for (const match of template.html.matchAll(SECTIONS_PLACEHOLDER)) {
      const list = parseSectionList(match[1], template.name);
      settings.sectionLists.set(match[1], list);
      if (!named.has(list.page)) {
        named.set(list.page, new Set());
      }
      for (const name of list.sections) {
        named.get(list.page).add(name);
        if (!hasSectionFolder(pages, list.page, name)) {
          throw new Error(
            '{{sections:' + match[1] + '}} in ' + path.basename(settings.templatesDir) + '/' + template.name + ' names the section ' + name +
              ', but ' + contentName + '/' + list.page + '/' + name + '/ is not a section folder (a folder that holds article folders).'
          );
        }
      }
    }
  }
  for (const page of pages) {
    if (named.has(page.name) && page.firstArticle !== '') {
      throw new Error(
        'Two-level content: ' + contentPath(settings.contentDir, page.dir) + '/ holds article folders (' +
          contentPath(settings.contentDir, page.firstArticle) + '/) and section folders (' +
          contentPath(settings.contentDir, page.sections[0].dir) + '/). A page that a {{sections:…}} list names holds section folders only.'
      );
    }
    for (const section of page.sections) {
      if (!named.has(page.name) || !named.get(page.name).has(section.name)) {
        throw new Error(
          'Two-level content: ' + contentPath(settings.contentDir, section.dir) + '/ is a section folder, and no template names it ' +
            'in a {{sections:' + page.name + '/' + section.name + '}} list.'
        );
      }
    }
  }
}

/**
 * Whether a page folder has a section folder of a name.
 *
 * @param {Array<PageFolder>} pages - The page folders of the content directory.
 * @param {string} pageName - Name of the page folder.
 * @param {string} sectionName - Name of the section folder.
 * @returns {boolean} True when the page has the section.
 */
function hasSectionFolder(pages, pageName, sectionName) {
  for (const page of pages) {
    if (page.name === pageName) {
      for (const section of page.sections) {
        if (section.name === sectionName) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * The undated articles of every section folder, for `{{sections:…}}`, in the
 * order of the articles; an article with `toc: false` and a preview are left out.
 *
 * @param {Array<Article>} articles - The published articles, sorted.
 * @param {Array<PageFolder>} pages - The page folders of the content directory.
 * @param {Settings} settings - Build settings.
 * @returns {Map<string, Array<SectionEntry>>} The articles of each section, by `<page>/<section>`.
 */
function sectionArticlesOfPages(articles, pages, settings) {
  const sectionDirs = sectionFolders(pages);
  const byDir = new Map();
  for (const dir of sectionDirs) {
    byDir.set(dir, []);
  }
  for (const article of articles) {
    const dir = sectionFolderOfFile(settings.contentDir, article.filePath, sectionDirs);
    if (dir !== '' && article.toc && !article.preview) {
      const location = articleOutput(article, settings.contentDir);
      byDir.get(dir).push({ title: article.title, file: path.join(settings.buildDir, location.relativeDir, location.folderName + '.html') });
    }
  }
  const byName = new Map();
  for (const page of pages) {
    for (const section of page.sections) {
      byName.set(page.name + '/' + section.name, byDir.get(section.dir));
    }
  }
  return byName;
}

/**
 * The lines of one `{{sections:…}}` list: for every named section a heading and then
 * its articles, each a `<li>` for a `<ul>` of the template, with a link relative to the page.
 *
 * @param {SectionList} list - The page and its sections.
 * @param {string} pageFile - Where the page with the placeholder is written.
 * @param {Settings} settings - Build settings, with the articles of the sections.
 * @returns {string} HTML, one `<li>` per line.
 */
function sectionListHtml(list, pageFile, settings) {
  const lines = [];
  for (const name of list.sections) {
    lines.push('<li class="capability-section" id="' + name + '">' + categoryOfFolder(name) + '</li>');
    for (const entry of settings.sectionArticles.get(list.page + '/' + name)) {
      lines.push('<li class="capability-article"><a href="' + relativeUrl(path.dirname(pageFile), entry.file) + '">' + entry.title + '</a></li>');
    }
  }
  return lines.join('\n');
}

/**
 * Fill every `{{sections:…}}` of a page with its list of sections and their undated articles.
 * A placeholder that no template names, such as one in the text of an article, stays as written.
 *
 * @param {string} html - The page.
 * @param {string} pageFile - Where the page is written.
 * @param {Settings} settings - Build settings, with the lists and the articles of the sections.
 * @returns {string} The page with the lists filled in.
 */
function fillSectionLists(html, pageFile, settings) {
  /**
   * The list for one placeholder.
   *
   * @param {string} match - The placeholder.
   * @param {string} text - What follows `sections:`.
   * @returns {string} The list, or the placeholder itself when no template names it.
   */
  function list(match, text) {
    if (!settings.sectionLists.has(text)) {
      return match;
    }
    return sectionListHtml(settings.sectionLists.get(text), pageFile, settings);
  }
  return html.replace(SECTIONS_PLACEHOLDER, list);
}

/**
 * The pages that list articles, for `{{back}}`: for every section of a `{{sections:…}}` list, and for every section of
 * dated content of a `{{dated:…}}` or `{{latest:…}}`, the first page that names it: `index.html` first, then the template
 * pages by file name. `article.html` is no page of its own, and is not searched. Runs after the lists are checked.
 *
 * @param {Templates} templates - The templates.
 * @returns {Map<string, string>} The file name of the page, by `sections:<page>/<section>` and by `dated:<section>`.
 */
function listingPagesOfTemplates(templates) {
  const listing = new Map();
  const pages = [{ name: 'index.html', html: templates.index }].concat(templates.pages);
  for (const page of pages) {
    for (const match of page.html.matchAll(SECTIONS_PLACEHOLDER)) {
      const list = parseSectionList(match[1], page.name);
      for (const name of list.sections) {
        addListingPage(listing, 'sections:' + list.page + '/' + name, page.name);
      }
    }
    for (const match of page.html.matchAll(DATED_OR_LATEST_PLACEHOLDER)) {
      addListingPage(listing, 'dated:' + datedSectionOfPlaceholder(match), page.name);
    }
  }
  return listing;
}

/**
 * Note the page that lists a section, unless an earlier page lists it already.
 *
 * @param {Map<string, string>} listing - The pages found so far, by section.
 * @param {string} key - `sections:<page>/<section>` or `dated:<section>`.
 * @param {string} pageName - The file name of the page.
 * @returns {void}
 */
function addListingPage(listing, key, pageName) {
  if (!listing.has(key)) {
    listing.set(key, pageName);
  }
}

/**
 * The page that lists an article of a single-language site, which `{{back}}` links to: for an article of a two-level
 * section, the page of its `{{sections:…}}` list; for a dated article, the page of the `{{dated:…}}` or `{{latest:…}}`
 * of its section; for every other article, and for an article whose section no page lists, the home page. A one-level
 * article folder is never a section folder, so its path never matches a `{{sections:…}}` list.
 *
 * @param {Article} article - The article.
 * @param {Settings} settings - Build settings, with the pages that list articles.
 * @returns {string} Where the page is written.
 */
function listingPageOfArticle(article, settings) {
  const parts = path.relative(settings.contentDir, article.filePath).split(path.sep);
  let key = 'sections:' + parts.slice(0, 2).join('/');
  if (article.date !== '') {
    key = 'dated:' + parts[0];
  }
  let name = 'index.html';
  if (settings.listingPages.has(key)) {
    name = settings.listingPages.get(key);
  }
  return path.join(settings.buildDir, name);
}

/**
 * Turn the source of a Markdown file into an article.
 *
 * @param {string} source - File contents.
 * @param {string} filePath - Path of the file (stored in the article).
 * @param {string} defaultCategory - The category of the article when its frontmatter has no `category:`, or an empty string for none.
 * @returns {ParseResult} The article, or why it is not published.
 */
function parseArticleSource(source, filePath, defaultCategory) {
  const text = normalizeNewlines(source.replace(/^﻿/, ''));
  const match = text.match(/^---\n(.*?)\n---(?:\n(.*))?$/s);
  if (match === null) {
    return { article: null, draft: false, skipReason: 'no frontmatter (--- block at the top of the file)', marked: [] };
  }

  const fields = parseFrontmatter(match[1]);
  const marked = markedStates(fields);
  if (isDraft(marked)) {
    return draftResult(marked);
  }

  let category = fieldOrEmpty(fields, 'category');
  if (category === '') {
    category = defaultCategory;
  }
  const missing = [];
  if (category === '') {
    missing.push('category');
  }
  if (fieldOrEmpty(fields, 'title') === '') {
    missing.push('title');
  }
  if (missing.length > 0) {
    return { article: null, draft: false, skipReason: 'missing ' + missing.join(' and ') + ' in frontmatter', marked: marked };
  }

  let body = '';
  if (match[2] !== undefined) {
    body = withEmDashes(match[2].trim());
  }

  return {
    article: {
      category: category,
      title: fields.title,
      authors: fieldOrEmpty(fields, 'authors'),
      image: fieldOrEmpty(fields, 'image'),
      card: fieldOrEmpty(fields, 'card'),
      caption: captionField(fields, filePath),
      background: fieldOrEmpty(fields, 'background') === 'true',
      copyright: fieldOrEmpty(fields, 'c'),
      lang: fieldOrEmpty(fields, 'lang'),
      order: parseOrder(fieldOrEmpty(fields, 'order')),
      toc: fieldOrEmpty(fields, 'toc') !== 'false',
      date: '',
      updated: parseUpdated(fieldOrEmpty(fields, 'updated'), filePath),
      body: body,
      filePath: filePath,
      preview: marked[0] === 'preview',
    },
    draft: false,
    skipReason: '',
    marked: marked,
  };
}

/**
 * Read and parse a Markdown file.
 *
 * @param {string} filePath - Markdown file.
 * @param {string} defaultCategory - The category when the frontmatter has none, or an empty string for none.
 * @returns {ParseResult} The article, or why it is not published.
 */
function readArticle(filePath, defaultCategory) {
  return parseArticleSource(fs.readFileSync(filePath, 'utf8'), filePath, defaultCategory);
}

/**
 * Read and parse a Markdown file (kept for compatibility with version 1.0).
 *
 * @param {string} filePath - Markdown file.
 * @returns {(Article|null)} The article, or null when the file is not published.
 */
function parseMarkdown(filePath) {
  return readArticle(filePath, '').article;
}

/**
 * Where an article is published: `content/<dir>/<slug>/<file>.md` becomes
 * `<build>/<dir>/<slug>.html`.
 *
 * @param {Article} article - The article.
 * @param {string} contentDir - Content directory.
 * @returns {ArticleLocation} Paths derived from the article's location.
 */
function articleOutput(article, contentDir) {
  const articleDir = path.dirname(article.filePath);
  return {
    articleDir: articleDir,
    relativeDir: path.relative(contentDir, path.dirname(articleDir)),
    articleRelativePath: path.relative(contentDir, articleDir),
    folderName: path.basename(articleDir),
  };
}

/**
 * Sort key for the `order:` field; articles without it come last.
 *
 * @param {Article} article - The article.
 * @returns {number} The order, or Infinity.
 */
function orderValue(article) {
  if (article.order === null) {
    return Infinity;
  }
  return article.order;
}

/**
 * Sort comparator: by `order:` first, then by file path.
 *
 * @param {Article} first - One article.
 * @param {Article} second - Another article.
 * @returns {number} Negative, zero or positive, as Array#sort expects.
 */
function compareArticles(first, second) {
  const firstOrder = orderValue(first);
  const secondOrder = orderValue(second);
  if (firstOrder !== secondOrder) {
    return firstOrder - secondOrder;
  }
  if (first.filePath < second.filePath) {
    return -1;
  }
  if (first.filePath > second.filePath) {
    return 1;
  }
  return 0;
}

/**
 * Note what the collection must report about a parsed file: a file that sets
 * more than one publication state, a draft, a file without a state, and a file
 * that cannot be published. An article to build is added by the caller.
 *
 * @param {(ArticleCollection|MultilingualCollection)} collection - The collection, which gets the file.
 * @param {string} file - The Markdown file.
 * @param {ParseResult} result - The parsed file.
 * @returns {void}
 */
function noteParseResult(collection, file, result) {
  if (result.marked.length > 1) {
    collection.conflicts.push({ file: file, marked: result.marked });
  }
  if (result.article !== null) {
    return;
  }
  if (!result.draft) {
    collection.skipped.push({ file: file, reason: result.skipReason });
  } else if (result.marked.length === 0) {
    collection.unmarked.push(file);
  } else {
    collection.drafts.push(file);
  }
}

/**
 * Find all Markdown files below a directory, in a stable order, and parse them.
 *
 * @param {string} contentDir - Content directory.
 * @returns {ArticleCollection} Publishable articles (sorted), drafts and skipped files.
 * @throws {Error} When dated content does not fit its structure, a date is not real, or `updated:` is not a date.
 */
function collectArticles(contentDir) {
  const collection = { articles: [], drafts: [], unmarked: [], conflicts: [], skipped: [], pages: readPageFolders(contentDir) };
  const sectionDirs = sectionFolders(collection.pages);

  /**
   * Visit one directory.
   *
   * @param {string} directory - Directory to read.
   * @returns {void}
   */
  function visit(directory) {
    for (const name of fs.readdirSync(directory).sort()) {
      const filePath = path.join(directory, name);
      if (fs.statSync(filePath).isDirectory()) {
        visit(filePath);
      } else if (name.endsWith('.md')) {
        const date = datedPathDate(contentDir, filePath);
        const result = readArticle(filePath, sectionCategory(contentDir, filePath, sectionDirs));
        noteParseResult(collection, filePath, result);
        if (result.article !== null) {
          result.article.date = date;
          collection.articles.push(result.article);
        }
      }
    }
  }

  visit(contentDir);
  collection.articles.sort(compareArticles);
  return collection;
}

/**
 * HTML for the table of contents: one section per category, in the order of
 * the (sorted) articles. Articles with `toc: false` and previews are left out.
 *
 * @param {Array<Article>} articles - Sorted articles.
 * @param {string} contentDir - Content directory.
 * @returns {string} HTML.
 */
function generateCategoriesHtml(articles, contentDir) {
  const byCategory = new Map();
  for (const article of articles) {
    if (article.toc && !article.preview) {
      if (!byCategory.has(article.category)) {
        byCategory.set(article.category, []);
      }
      byCategory.get(article.category).push(article);
    }
  }

  let html = '';
  for (const entry of byCategory) {
    html += '<section>\n<h2>' + entry[0] + '</h2>\n';
    for (const article of entry[1]) {
      const location = articleOutput(article, contentDir);
      const href = toPosix(path.join(location.relativeDir, location.folderName + '.html'), path.sep);
      html += '<p><a href="' + href + '">' + article.title + '</a></p>\n';
    }
    html += '</section>\n';
  }
  return html;
}

// ---------------------------------------------------------------------------
// Safety and checks
// ---------------------------------------------------------------------------

/**
 * A directory with every symbolic link of its path resolved, so that two names
 * of one directory are the same, such as /var/folders/… and
 * /private/var/folders/… on a Mac; a path that does not exist yet, resolved
 * only.
 *
 * @param {string} directory - A directory.
 * @returns {string} Its real path, or its resolved path.
 */
function realPathOf(directory) {
  const resolved = path.resolve(directory);
  if (fs.existsSync(resolved)) {
    return fs.realpathSync(resolved);
  }
  return resolved;
}

/**
 * Refuse build directories that would take sources (or worse) with them when
 * they are deleted before the build. The directories are compared by their
 * real paths, so that a symbolic link does not hide that they are one.
 *
 * @param {string} buildDir - Proposed build directory.
 * @param {Array<string>} protectedDirs - Directories that must survive.
 * @param {string} homeDir - The user's home directory.
 * @returns {void}
 * @throws {Error} When the build directory is the file system root, the home
 *   directory, or one of (or a parent of) the protected directories.
 */
function assertSafeBuildDir(buildDir, protectedDirs, homeDir) {
  const target = realPathOf(buildDir);
  if (target === path.parse(target).root || target === realPathOf(homeDir)) {
    throw new Error('Refusing to use ' + target + ' as build directory.');
  }
  for (const directory of protectedDirs) {
    const protectedPath = realPathOf(directory);
    if (protectedPath === target || protectedPath.startsWith(target + path.sep)) {
      throw new Error('Refusing to use ' + target + ' as build directory: deleting it would delete ' + protectedPath + '.');
    }
  }
}

/**
 * Placeholders such as `{{name}}` that are still present in rendered HTML.
 *
 * @param {string} html - Rendered page.
 * @returns {Array<string>} Distinct placeholders in order of appearance.
 */
function findLeftoverPlaceholders(html) {
  const found = [];
  const matches = html.match(/{{[^{}]+}}/g);
  if (matches !== null) {
    for (const placeholder of matches) {
      if (!found.includes(placeholder)) {
        found.push(placeholder);
      }
    }
  }
  return found;
}

/**
 * Throw if a required template is missing.
 *
 * @param {string} templatesDir - Templates directory.
 * @returns {void}
 * @throws {Error} Naming the first missing template.
 */
function checkTemplates(templatesDir) {
  for (const name of REQUIRED_TEMPLATES) {
    if (!fs.existsSync(path.join(templatesDir, name))) {
      throw new Error("Template '" + name + "' not found in " + templatesDir + '/');
    }
  }
}

/**
 * Fill in defaults for all options.
 *
 * @param {(SiteOptions|undefined)} options - Options as passed to generateSite.
 * @returns {Settings} Complete settings.
 */
function resolveOptions(options) {
  let given = {};
  if (options !== undefined) {
    given = options;
  }
  let rootDir = process.cwd();
  if (given.rootDir !== undefined) {
    rootDir = given.rootDir;
  }
  const settings = {
    rootDir: rootDir,
    contentDir: path.join(rootDir, 'content'),
    templatesDir: path.join(rootDir, 'templates'),
    buildDir: path.join(rootDir, 'public'),
    siteUrl: '',
    stripImageMetadata: true,
    defaultLang: 'en',
    logger: console,
    homeDir: os.homedir(),
    languages: null,
    environment: process.env,
    terminal: Boolean(process.stderr.isTTY),
    dated: new Map(),
    sectionLists: new Map(),
    sectionArticles: new Map(),
    listingPages: new Map(),
  };
  for (const name of ['contentDir', 'templatesDir', 'buildDir', 'stripImageMetadata', 'defaultLang', 'logger', 'homeDir', 'environment', 'terminal']) {
    if (given[name] !== undefined) {
      settings[name] = given[name];
    }
  }
  if (given.siteUrl !== undefined) {
    settings.siteUrl = given.siteUrl.replace(/\/+$/, '');
  }
  if (given.languages !== undefined) {
    checkLanguages(given.languages);
    settings.languages = given.languages;
  }
  return settings;
}

/**
 * Check the `languages` option.
 *
 * @param {Array<Language>} languages - Languages as passed to generateSite.
 * @returns {void}
 * @throws {Error} When there are fewer than two languages, a code is not two
 *   or three lowercase letters or used twice, the first language has a path,
 *   or another language has none or an invalid one.
 */
function checkLanguages(languages) {
  if (!Array.isArray(languages) || languages.length < 2) {
    throw new Error('languages needs at least two entries.');
  }
  const codes = new Set();
  for (let index = 0; index < languages.length; index += 1) {
    const language = languages[index];
    if (!/^[a-z]{2,3}$/.test(language.code) || codes.has(language.code)) {
      throw new Error('Invalid or repeated language code: ' + String(language.code));
    }
    codes.add(language.code);
    if (index === 0 && language.path !== '') {
      throw new Error('The first language is published at the top level; its path must be empty.');
    }
    if (index > 0 && !/^[a-z0-9][a-z0-9-]*$/.test(language.path)) {
      throw new Error('Invalid path for language ' + language.code + ': ' + String(language.path));
    }
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * Absolute URL of a file in the build directory, or a root-relative one when
 * no site URL is configured.
 *
 * @param {string} siteUrl - Base URL without trailing slash, or an empty string.
 * @param {string} relativePath - Path relative to the build directory.
 * @returns {string} The URL, with special characters percent-encoded.
 */
function absoluteUrl(siteUrl, relativePath) {
  return siteUrl + '/' + encodeURI(toPosix(relativePath, path.sep));
}

/**
 * Insert the footer, resolve `{{root}}` and warn about placeholders left over.
 *
 * @param {string} html - Rendered page.
 * @param {string} pageFile - Where the page will be written.
 * @param {Settings} settings - Build settings.
 * @param {string} footer - Footer template.
 * @returns {string} The finished page.
 */
function finishPage(html, pageFile, settings, footer) {
  return completePage(fill(html, 'footer', footer), pageFile, settings);
}

/**
 * Resolve `{{root}}` and warn about placeholders left over.
 *
 * @param {string} html - Rendered page, footer already inserted.
 * @param {string} pageFile - Where the page will be written.
 * @param {Settings} settings - Build settings.
 * @returns {string} The finished page.
 */
function completePage(html, pageFile, settings) {
  const page = fill(html, 'root', rootOf(pageFile, settings.buildDir));
  reportLeftovers(page, path.relative(settings.buildDir, pageFile), settings.logger);
  return page;
}

/**
 * The relative path from a page to a folder above it, for links: the value of
 * `{{root}}` when the folder is the build directory.
 *
 * @param {string} pageFile - Where the page is written.
 * @param {string} folder - The folder, the page's own or one above it.
 * @returns {string} `""` for a page in the folder itself, otherwise `"../"`, `"../../"` and so on.
 */
function rootOf(pageFile, folder) {
  const root = relativeUrl(path.dirname(pageFile), folder);
  if (root === '') {
    return '';
  }
  return root + '/';
}

/**
 * Warn about placeholders left over in a page.
 *
 * @param {string} html - The page, with every placeholder filled that could be filled.
 * @param {string} name - The page or template named in the warning.
 * @param {Logger} logger - Where the warning goes.
 * @returns {void}
 */
function reportLeftovers(html, name, logger) {
  const leftover = findLeftoverPlaceholders(html);
  if (leftover.length > 0) {
    logger.warn('WARNING: Unfilled placeholder(s) ' + leftover.join(', ') + ' in ' + name);
  }
}

/**
 * Fill the home page fields from the home article. A paragraph fills a `<p>`
 * of the template, which cannot hold a quote: the text of a quote is a plain
 * paragraph, without its `>`.
 *
 * @param {string} html - Index template, partly filled.
 * @param {Article} home - The home article.
 * @param {string} indexDir - Directory of the index page.
 * @param {string} articleDir - Where the home article's `images/` and `pdfs/` are published.
 * @returns {string} The template with `{{homeTitle}}`, `{{homeImage}}` and `{{homeParagraph1}}`-`{{homeParagraph4}}` filled.
 */
function fillHomeArticle(html, home, indexDir, articleDir) {
  /**
   * Resolve `pdfs/...` link targets relative to the home page.
   *
   * @param {string} href - Link target from Markdown.
   * @returns {string} The target to use in HTML.
   */
  function homeLink(href) {
    if (href.startsWith('pdfs/')) {
      return relativeUrl(indexDir, path.join(articleDir, href));
    }
    return href;
  }

  let image = '';
  if (home.image !== '') {
    image = relativeUrl(indexDir, path.join(articleDir, home.image));
  }
  let result = fill(fill(html, 'homeTitle', home.title), 'homeImage', image);
  const paragraphs = withoutQuoteMarks(home.body).split(/\n\s*\n/);
  for (let number = 1; number <= 4; number += 1) {
    let text = '';
    if (number <= paragraphs.length) {
      text = inline(withoutDropCap(paragraphs[number - 1].trim()).replace(/\s*\n\s*/g, ' '), homeLink, noFootnotes());
    }
    result = fill(result, 'homeParagraph' + String(number), text);
  }
  return result;
}

/**
 * Render the index page.
 *
 * @param {Array<Article>} articles - Sorted articles.
 * @param {Settings} settings - Build settings.
 * @param {Templates} templates - Loaded templates.
 * @returns {string} The finished index page.
 */
function renderIndex(articles, settings, templates) {
  let html = fill(templates.index, 'categories', generateCategoriesHtml(articles, settings.contentDir));
  html = fill(fill(html, 'logoHref', 'index.html'), 'lang', settings.defaultLang);
  for (const article of articles) {
    if (article.category === 'Home' && !article.preview) {
      const articleDir = path.join(settings.buildDir, articleOutput(article, settings.contentDir).articleRelativePath);
      html = fillHomeArticle(html, article, settings.buildDir, articleDir);
      break;
    }
  }
  const indexFile = path.join(settings.buildDir, 'index.html');
  return finishPage(fillSectionLists(fillDatedLists(html, indexFile, settings.defaultLang, settings), indexFile, settings), indexFile, settings, templates.footer);
}

/**
 * The image of the link previews of an article: its `card:`, or its `image:` when it has no card.
 *
 * @param {Article} article - The article.
 * @returns {string} The image path relative to the article folder, or an empty string for an article with neither.
 */
function cardImage(article) {
  if (article.card !== '') {
    return article.card;
  }
  return article.image;
}

/**
 * Social media image fields of an article, with a warning for missing or small images.
 *
 * @param {Article} article - The article (with a `card:` or an `image:`).
 * @param {PageTarget} target - Where the page and its files go.
 * @param {Settings} settings - Build settings.
 * @returns {{url: string, width: string, height: string}} Values for `og:image`, `og:image:width` and `og:image:height`.
 */
function socialImage(article, target, settings) {
  const card = cardImage(article);
  const imageInBuild = path.join(target.articleDir, card);
  const result = {
    url: absoluteUrl(settings.siteUrl, path.relative(settings.buildDir, imageInBuild)),
    width: '',
    height: '',
  };
  const size = getImageDimensions(path.join(target.sourceDir, card));
  if (size === null) {
    settings.logger.warn("WARNING: Could not read dimensions for image '" + card + "'. Article: " + article.title);
    return result;
  }
  if (size.width < MIN_IMAGE_WIDTH || size.height < MIN_IMAGE_HEIGHT) {
    settings.logger.warn(
      "WARNING: Image '" + card + "' is too small for social media cards. " +
        'Recommended: at least ' + String(MIN_IMAGE_WIDTH) + 'x' + String(MIN_IMAGE_HEIGHT) + 'px. ' +
        'Actual: ' + String(size.width) + 'x' + String(size.height) + 'px. ' +
        'Article: ' + article.title
    );
  }
  result.width = String(size.width);
  result.height = String(size.height);
  return result;
}

/**
 * Render an article page.
 *
 * @param {Article} article - The article.
 * @param {Settings} settings - Build settings.
 * @param {Templates} templates - Loaded templates.
 * @returns {{file: string, html: string}} Where to write the page, and its contents.
 */
function renderArticle(article, settings, templates) {
  const location = articleOutput(article, settings.contentDir);
  const outputDir = path.join(settings.buildDir, location.relativeDir);
  const file = path.join(outputDir, location.folderName + '.html');

  let lang = settings.defaultLang;
  if (article.lang !== '') {
    lang = article.lang;
  }
  const target = {
    file: file,
    articleDir: path.join(settings.buildDir, location.articleRelativePath),
    sourceDir: location.articleDir,
    lang: lang,
    indexFile: path.join(settings.buildDir, 'index.html'),
    backFile: listingPageOfArticle(article, settings),
  };
  let html = fillArticleTemplate(templates.article, article, target, settings);
  if (article.preview) {
    html = previewPage(html);
  }
  return { file: file, html: finishPage(fillSectionLists(fillDatedLists(html, file, lang, settings), file, settings), file, settings, templates.footer) };
}

/**
 * Mark a page as a preview: the line that keeps it out of search engines goes
 * right after the start tag of its head, or at the top of a page without head.
 *
 * @param {string} html - The page.
 * @returns {string} The page with the line.
 */
function previewPage(html) {
  if (HEAD_START.test(html)) {
    return insertAfterHeadStart(html, PREVIEW_ROBOTS);
  }
  return PREVIEW_ROBOTS + '\n' + html;
}

/**
 * The CSS class that `{{background}}` puts into the article template.
 *
 * @param {Article} article - The article.
 * @returns {string} `title-background` for an article with `background: true`, or an empty string.
 */
function backgroundClass(article) {
  if (article.background) {
    return 'title-background';
  }
  return '';
}

/**
 * Fill an article template with the fields of an article.
 *
 * @param {string} template - The article template.
 * @param {Article} article - The article.
 * @param {PageTarget} target - Where the page and its files go.
 * @param {Settings} settings - Build settings.
 * @returns {string} The page before the footer and `{{root}}` are filled.
 */
function fillArticleTemplate(template, article, target, settings) {
  const outputDir = path.dirname(target.file);
  let html = fill(template, 'title', escapeQuotes(article.title));
  html = fill(html, 'logoHref', relativeUrl(outputDir, target.indexFile));
  html = fill(html, 'back', relativeUrl(outputDir, target.backFile));
  html = fill(html, 'ogUrl', absoluteUrl(settings.siteUrl, path.relative(settings.buildDir, target.file)));
  html = fill(html, 'lang', target.lang);
  html = fill(html, 'background', backgroundClass(article));

  // Optional fields: fill them, or remove the template line that would stay empty.
  if (article.authors !== '') {
    html = fill(html, 'authors', escapeQuotes(article.authors));
  } else {
    html = html.replace(/^\s*<p class="article-authors">{{authors}}<\/p>\s*$/gm, '');
  }

  if (article.image !== '') {
    html = fill(html, 'image', relativeUrl(outputDir, path.join(target.articleDir, article.image)));
  } else {
    html = html.replace(/^\s*<img[^>]*src="{{image}}"[^>]*>\s*$/gm, '');
  }

  if (cardImage(article) !== '') {
    const image = socialImage(article, target, settings);
    html = fill(html, 'ogImage', image.url);
    html = fill(html, 'ogImageWidth', image.width);
    html = fill(html, 'ogImageHeight', image.height);
  } else {
    html = html.replace(/^\s*<meta (property|name)="(og|twitter):image(:\w+)?"[^>]*>\s*$/gm, '');
  }

  if (article.caption !== '') {
    html = fill(html, 'caption', escapeQuotes(article.caption));
  } else {
    html = html.replace(/^\s*<p class="article-caption">{{caption}}<\/p>\s*$/gm, '');
    html = html.replace(/^\s*<meta (property|name)="(og|twitter):description"[^>]*>\s*$/gm, '');
  }

  html = fillDateFields(html, 'date', article.date, target.lang);
  html = fillDateFields(html, 'updated', article.updated, target.lang);

  return fill(html, 'content', withCopyrightNote(renderMarkdown(article.body, outputDir, target.articleDir), article.copyright));
}

/**
 * Put the copyright note of an article (`c:` in the frontmatter) at the end of
 * its content, as `<p class="article-copyright">`. The note is plain text:
 * `&`, `<`, `>` and `"` are escaped. Without a note the content stays as it is.
 *
 * @param {string} content - The article body as HTML.
 * @param {string} copyright - The copyright note, or an empty string for none.
 * @returns {string} The content, with the note as its last element.
 */
function withCopyrightNote(content, copyright) {
  if (copyright === '') {
    return content;
  }
  const note = '<p class="article-copyright">' + escapeQuotes(escapeHtml(copyright)) + '</p>';
  if (content === '') {
    return note;
  }
  return content + '\n' + note;
}

/**
 * The file names of the templates that are built as pages: every `.html` file
 * of the templates directory, itself and not in a folder, except `index.html`,
 * `article.html`, `footer.html` and the recipient template.
 *
 * @param {string} templatesDir - Templates directory.
 * @param {string} recipientName - File name of the recipient template (`recipient` in generator.yaml), or an empty string for none.
 * @returns {Array<string>} The file names, sorted.
 */
function templatePageNames(templatesDir, recipientName) {
  const names = [];
  for (const entry of fs.readdirSync(templatesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.html') && !NOT_TEMPLATE_PAGES.includes(entry.name) && entry.name !== recipientName) {
      names.push(entry.name);
    }
  }
  return names.sort();
}

/**
 * The file name of the recipient template named in generator.yaml, if any:
 * the template is filled once per recipient, and no page is built from it,
 * also when the site is built plain (`encrypted: false`).
 *
 * @param {Settings} settings - Build settings.
 * @returns {string} The file name, or an empty string without generator.yaml or without a recipient template.
 * @throws {Error} When generator.yaml is not valid.
 */
function recipientTemplateName(settings) {
  const file = path.join(settings.rootDir, SITE_SETTINGS_FILE);
  if (!fs.existsSync(file)) {
    return '';
  }
  const exception = exceptionOf(parseSiteSettings(fs.readFileSync(file, 'utf8')).exceptions, 'recipient');
  if (exception === null) {
    return '';
  }
  return exception.name;
}

/**
 * Load the templates.
 *
 * @param {string} templatesDir - Templates directory.
 * @param {string} recipientName - File name of the recipient template, which is no page, or an empty string for none.
 * @returns {Templates} Template contents; the footer is empty if footer.html does not exist.
 * @throws {Error} When article.html still uses `{{explanation}}`.
 */
function loadTemplates(templatesDir, recipientName) {
  const templates = {
    index: fs.readFileSync(path.join(templatesDir, 'index.html'), 'utf8'),
    article: fs.readFileSync(path.join(templatesDir, 'article.html'), 'utf8'),
    footer: '',
    pages: [],
  };
  const footerPath = path.join(templatesDir, 'footer.html');
  if (fs.existsSync(footerPath)) {
    templates.footer = fs.readFileSync(footerPath, 'utf8');
  }
  for (const name of templatePageNames(templatesDir, recipientName)) {
    templates.pages.push({ name: name, html: fs.readFileSync(path.join(templatesDir, name), 'utf8') });
  }
  refuseExplanationPlaceholder(templates.article, path.basename(templatesDir) + '/article.html');
  return templates;
}

/**
 * Stop the build when the article template still uses `{{explanation}}`, the
 * old name of `{{caption}}`: the placeholder would stay in every page unfilled.
 *
 * @param {string} html - Contents of the article template.
 * @param {string} name - The template as the error names it, such as `templates/article.html`.
 * @returns {void}
 * @throws {Error} When the template contains `{{explanation}}`.
 */
function refuseExplanationPlaceholder(html, name) {
  if (html.includes('{{explanation}}')) {
    throw new Error(name + ' uses {{explanation}}, which is no longer filled. Write {{caption}} instead.');
  }
}

/**
 * Render a template page of a single-language site, at the top of the site:
 * the placeholders of the home page that make sense on any page.
 *
 * @param {TemplatePage} page - The template.
 * @param {Array<Article>} articles - Sorted articles, for `{{categories}}`.
 * @param {Settings} settings - Build settings.
 * @param {Templates} templates - Loaded templates, for the footer.
 * @returns {{file: string, html: string}} Where to write the page, and its contents.
 */
function renderTemplatePage(page, articles, settings, templates) {
  let html = fill(page.html, 'categories', generateCategoriesHtml(articles, settings.contentDir));
  html = fill(fill(html, 'logoHref', 'index.html'), 'lang', settings.defaultLang);
  const file = path.join(settings.buildDir, page.name);
  return { file: file, html: finishPage(fillSectionLists(fillDatedLists(html, file, settings.defaultLang, settings), file, settings), file, settings, templates.footer) };
}

/**
 * Print drafts, files without a publication state, files with more than one, and skipped files.
 *
 * @param {(ArticleCollection|MultilingualCollection)} collection - Result of collectArticles or collectMultilingual.
 * @param {Settings} settings - Build settings.
 * @returns {void}
 */
function reportCollection(collection, settings) {
  if (collection.drafts.length > 0) {
    settings.logger.log('Skipped ' + String(collection.drafts.length) + ' draft(s):');
    for (const file of collection.drafts) {
      settings.logger.log('  - ' + path.relative(settings.contentDir, file));
    }
  }
  if (collection.unmarked.length > 0) {
    settings.logger.warn(
      'WARNING: Skipped ' + String(collection.unmarked.length) + ' file(s) without draft: true, preview: true or publish: true, ' +
        'which are drafts:'
    );
    for (const file of collection.unmarked) {
      settings.logger.warn('  - ' + path.relative(settings.contentDir, file));
    }
  }
  for (const conflict of collection.conflicts) {
    settings.logger.warn(
      'WARNING: ' + path.relative(settings.contentDir, conflict.file) + ' sets ' + conflict.marked.join(': true and ') +
        ': true; the least public counts: ' + conflict.marked[0] + '.'
    );
  }
  if (collection.skipped.length > 0) {
    settings.logger.warn('WARNING: Skipped ' + String(collection.skipped.length) + ' file(s):');
    for (const skipped of collection.skipped) {
      settings.logger.warn('  - ' + path.relative(settings.contentDir, skipped.file) + ': ' + skipped.reason);
    }
  }
}

/**
 * Empty the build directory and copy the shared files: style.css and the
 * template folders (images, icons, fonts). Warns when no site URL is set.
 *
 * @param {Settings} settings - Build settings.
 * @returns {CopyStats} Counter of stripped images, to be continued by the caller.
 * @throws {Error} When the build directory is unsafe.
 */
function prepareBuildDirectory(settings) {
  if (settings.siteUrl === '') {
    settings.logger.warn(
      'WARNING: siteUrl is not set, so og:image and og:url are relative. ' +
        'Social networks need absolute URLs: pass siteUrl: "https://your-domain".'
    );
  }
  assertSafeBuildDir(
    settings.buildDir,
    [settings.rootDir, settings.contentDir, settings.templatesDir, process.cwd()],
    settings.homeDir
  );
  fs.rmSync(settings.buildDir, { recursive: true, force: true });
  fs.mkdirSync(settings.buildDir, { recursive: true });

  const stats = { imagesStripped: 0 };
  fs.copyFileSync(path.join(settings.templatesDir, 'style.css'), path.join(settings.buildDir, 'style.css'));
  for (const name of TEMPLATE_ASSET_DIRECTORIES) {
    const source = path.join(settings.templatesDir, name);
    if (fs.existsSync(source)) {
      copyDirectory(source, path.join(settings.buildDir, name), settings.stripImageMetadata, stats);
    }
  }
  return stats;
}

/**
 * Report the end of a build.
 *
 * @param {CopyStats} stats - Image counter.
 * @param {number} pages - Number of article pages written.
 * @param {number} templatePages - Number of pages built from templates, besides the home page.
 * @param {Settings} settings - Build settings.
 * @returns {void}
 */
function reportBuild(stats, pages, templatePages, settings) {
  if (stats.imagesStripped > 0) {
    settings.logger.log('Removed metadata (EXIF/GPS/XMP/text) from ' + String(stats.imagesStripped) + ' image(s).');
  }
  settings.logger.log('Generated ' + String(pages) + ' article(s) in ' + settings.buildDir + '/');
  if (templatePages > 0) {
    settings.logger.log('Generated ' + String(templatePages) + ' page(s) from templates in ' + settings.buildDir + '/');
  }
}

/**
 * Print the address of every preview page, one per line, at the end of the
 * build, so that the author finds the pages that nothing links to.
 *
 * @param {Array<string>} previews - The addresses of the preview pages.
 * @param {Logger} logger - Where the lines go.
 * @returns {void}
 */
function reportPreviews(previews, logger) {
  if (previews.length === 0) {
    return;
  }
  logger.log(String(previews.length) + ' preview page(s), listed nowhere and not indexed:');
  for (const address of previews) {
    logger.log(address);
  }
}

/**
 * Build the site. When generator.yaml in the root directory says
 * `encrypted: true`, the built site is then encrypted for its recipients.
 *
 * @param {SiteOptions} [options] - Locations and behaviour; every option is optional.
 * @returns {(BuildResult|null)} The published articles, or null when nothing was built
 *   (content directory just created, or no publishable articles).
 * @throws {Error} When a required template is missing, an option is invalid, generator.yaml
 *   cannot be used or is missing while the master secret is set, the master secret is missing,
 *   or the build directory is unsafe.
 */
function generateSite(options) {
  const settings = resolveOptions(options);
  checkTemplates(settings.templatesDir);
  assertSettingsForSecret(settings);
  const encryption = readEncryption(settings);
  const result = buildSite(settings);
  if (result !== null && encryption !== null) {
    encryptBuild(settings, encryption);
  }
  if (result !== null) {
    reportPreviews(result.previews, settings.logger);
  }
  return result;
}

/**
 * Build the site into the build directory, without encryption.
 *
 * @param {Settings} settings - Build settings.
 * @returns {(BuildResult|null)} The published articles, or null when nothing was built
 *   (content directory just created, or no publishable articles).
 * @throws {Error} When the build directory is unsafe, a texts file is not valid JSON, or the two-level sections of the content
 *   do not fit the `{{sections:…}}` lists of the templates (see checkSections).
 */
function buildSite(settings) {
  if (!fs.existsSync(settings.contentDir)) {
    fs.mkdirSync(settings.contentDir, { recursive: true });
    settings.logger.log('Created ' + settings.contentDir + '/ — add your .md files here.');
    return null;
  }
  if (settings.languages !== null) {
    return generateMultilingualSite(settings);
  }

  const collection = collectArticles(settings.contentDir);
  reportCollection(collection, settings);
  if (collection.articles.length === 0) {
    settings.logger.log('No publishable .md files found in ' + settings.contentDir + '/');
    return null;
  }

  settings.dated = datedSectionsOfArticles(collection.articles, settings);
  const templates = loadTemplates(settings.templatesDir, recipientTemplateName(settings));
  checkSections(collection.pages, templates, settings);
  checkDatedLists(templates, settings);
  settings.listingPages = listingPagesOfTemplates(templates);
  settings.sectionArticles = sectionArticlesOfPages(collection.articles, collection.pages, settings);
  const stats = prepareBuildDirectory(settings);
  fs.writeFileSync(path.join(settings.buildDir, 'index.html'), renderIndex(collection.articles, settings, templates));
  for (const templatePage of templates.pages) {
    const rendered = renderTemplatePage(templatePage, collection.articles, settings, templates);
    fs.writeFileSync(rendered.file, rendered.html);
  }

  const previews = [];
  for (const article of collection.articles) {
    const page = renderArticle(article, settings, templates);
    fs.mkdirSync(path.dirname(page.file), { recursive: true });
    fs.writeFileSync(page.file, page.html);
    if (article.preview) {
      previews.push(absoluteUrl(settings.siteUrl, path.relative(settings.buildDir, page.file)));
    }

    const location = articleOutput(article, settings.contentDir);
    for (const name of ARTICLE_ASSET_DIRECTORIES) {
      const source = path.join(location.articleDir, name);
      if (fs.existsSync(source)) {
        copyDirectory(source, path.join(settings.buildDir, location.articleRelativePath, name), settings.stripImageMetadata, stats);
      }
    }
  }

  reportBuild(stats, collection.articles.length, templates.pages.length, settings);
  return { articles: collection.articles, outputDir: settings.buildDir, previews: previews };
}

// ---------------------------------------------------------------------------
// Multilingual sites
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} SectionName
 * @property {string} slug - Address part of the section in this language.
 * @property {string} title - Heading of the section in this language.
 * @property {(number|null)} order - Position among the sections, or null.
 * @property {string} text - Introduction below the heading as HTML paragraphs, or an empty string.
 */

/**
 * @typedef {Object} ArticleGroup
 * @property {string} id - `<section folder>/<article folder>`, the same in all languages.
 * @property {string} folder - Name of the article folder (for sorting); `yyyy/mm/dd/<article folder>` for dated content.
 * @property {string} date - The date from the path, `yyyy-mm-dd`, or an empty string for an undated article.
 * @property {string} sourceDir - The article folder in the content directory.
 * @property {Map<string, Article>} translations - Article per language code.
 */

/**
 * @typedef {Object} Section
 * @property {string} folder - Name of the section folder.
 * @property {Map<string, SectionName>} names - Name per language code.
 * @property {Array<ArticleGroup>} groups - Articles of the section, sorted.
 */

/**
 * @typedef {Object} MultilingualCollection
 * @property {Array<Section>} sections - Sections, sorted.
 * @property {Array<string>} drafts - Files marked `draft: true`.
 * @property {Array<string>} unmarked - Files with none of `draft: true`, `preview: true` and `publish: true`, which are drafts.
 * @property {Array<{file: string, marked: Array<string>}>} conflicts - Files that set more than one state to `true`.
 * @property {Array<{file: string, reason: string}>} skipped - Files that cannot be published.
 */

/**
 * @typedef {Object} SitePage
 * @property {ArticleGroup} group - The article.
 * @property {Article} article - The translation shown on this page.
 * @property {string} file - Where the page is written.
 */

/**
 * @typedef {Object} MultilingualPlan
 * @property {Array<SitePage>} pages - Article pages to write.
 * @property {Map<string, Map<string, string>>} files - Page file per article id and language code: the published pages, which
 *   the lists, the links, the language switches and the alternate links name.
 * @property {Map<string, Map<string, string>>} built - Page file per article id and language code: the published pages and the
 *   previews, which the language switch of a preview names.
 * @property {Map<string, {article: Article, group: ArticleGroup}>} homes - Home article per language code, with its group.
 * @property {Array<{file: string, reason: string}>} skipped - Translations that cannot be published.
 */

/**
 * Language and address part of a content file name such as `de-das-netz.md`.
 *
 * @param {string} name - File name.
 * @param {Array<string>} codes - Configured language codes.
 * @returns {({lang: string, slug: string}|null)} Language and slug, or null when the name does not follow the pattern.
 */
function parseLanguageFileName(name, codes) {
  const match = name.match(/^([a-z]{2,3})-([a-z0-9][a-z0-9-]*)\.md$/);
  if (match === null || !codes.includes(match[1])) {
    return null;
  }
  return { lang: match[1], slug: match[2] };
}

/**
 * Introduction of a section: the Markdown below the frontmatter of its name
 * file, one `<p class="section-text">` per paragraph. Links are kept as written.
 * The text of a quote is a plain paragraph, without its `>`.
 *
 * @param {string} source - Contents of the section name file, with `\n` line ends.
 * @returns {string} HTML paragraphs, or an empty string when there is no text.
 */
function sectionText(source) {
  /**
   * Keep a link target as written.
   *
   * @param {string} href - Link target from Markdown.
   * @returns {string} The same target.
   */
  function keepHref(href) {
    return href;
  }

  const match = source.match(/^---\n.*?\n---\n(.*)$/s);
  if (match === null) {
    return '';
  }
  const paragraphs = [];
  for (const paragraph of withoutQuoteMarks(withEmDashes(match[1])).split(/\n\s*\n/)) {
    const text = paragraph.trim();
    if (text !== '') {
      paragraphs.push('<p class="section-text">' + inline(text.replace(/\s*\n\s*/g, ' '), keepHref, noFootnotes()) + '</p>');
    }
  }
  return paragraphs.join('\n');
}

/**
 * Turn the source of a translation file into an article.
 *
 * @param {string} source - File contents.
 * @param {string} filePath - Path of the file.
 * @param {string} lang - Language from the file name.
 * @returns {ParseResult} The article, or why it is not published.
 */
function parseTranslationSource(source, filePath, lang) {
  const text = normalizeNewlines(source.replace(/^﻿/, ''));
  const match = text.match(/^---\n(.*?)\n---(?:\n(.*))?$/s);
  if (match === null) {
    return { article: null, draft: false, skipReason: 'no frontmatter (--- block at the top of the file)', marked: [] };
  }
  const fields = parseFrontmatter(match[1]);
  const marked = markedStates(fields);
  if (isDraft(marked)) {
    return draftResult(marked);
  }
  if (fieldOrEmpty(fields, 'title') === '') {
    return { article: null, draft: false, skipReason: 'missing title in frontmatter', marked: marked };
  }
  let body = '';
  if (match[2] !== undefined) {
    body = withEmDashes(match[2].trim());
  }
  return {
    article: {
      category: '',
      title: fields.title,
      authors: fieldOrEmpty(fields, 'authors'),
      image: fieldOrEmpty(fields, 'image'),
      card: fieldOrEmpty(fields, 'card'),
      caption: captionField(fields, filePath),
      background: fieldOrEmpty(fields, 'background') === 'true',
      copyright: fieldOrEmpty(fields, 'c'),
      lang: lang,
      order: parseOrder(fieldOrEmpty(fields, 'order')),
      toc: fieldOrEmpty(fields, 'toc') !== 'false',
      home: fieldOrEmpty(fields, 'home') === 'true',
      date: '',
      updated: parseUpdated(fieldOrEmpty(fields, 'updated'), filePath),
      body: body,
      filePath: filePath,
      preview: marked[0] === 'preview',
    },
    draft: false,
    skipReason: '',
    marked: marked,
  };
}

/**
 * Smallest `order:` of several entries, or Infinity when none has one.
 *
 * @param {Array<{order: (number|null)}>} entries - Articles or section names.
 * @returns {number} The smallest order.
 */
function smallestOrder(entries) {
  let smallest = Infinity;
  for (const entry of entries) {
    if (entry.order !== null) {
      smallest = Math.min(smallest, entry.order);
    }
  }
  return smallest;
}

/**
 * @typedef {Object} SortKey
 * @property {string} folder - Folder name.
 * @property {Array<{order: (number|null)}>} entries - Section names or translations, each with an `order:`.
 */

/**
 * Sort comparator for sections and article groups: by smallest `order:`, then by folder name.
 *
 * @param {SortKey} first - One item.
 * @param {SortKey} second - Another item.
 * @returns {number} Negative, zero or positive, as Array#sort expects.
 */
function compareFolders(first, second) {
  const firstOrder = smallestOrder(first.entries);
  const secondOrder = smallestOrder(second.entries);
  if (firstOrder !== secondOrder) {
    return firstOrder - secondOrder;
  }
  if (first.folder < second.folder) {
    return -1;
  }
  if (first.folder > second.folder) {
    return 1;
  }
  return 0;
}

/**
 * Sort key wrapper for a section.
 *
 * @param {Section} section - The section.
 * @returns {SortKey} Folder and names.
 */
function sectionSortKey(section) {
  return { folder: section.folder, entries: Array.from(section.names.values()) };
}

/**
 * Sort key wrapper for an article group.
 *
 * @param {ArticleGroup} group - The article.
 * @returns {SortKey} Folder and translations.
 */
function groupSortKey(group) {
  return { folder: group.folder, entries: Array.from(group.translations.values()) };
}

/**
 * Sort comparator for sections.
 *
 * @param {Section} first - One section.
 * @param {Section} second - Another section.
 * @returns {number} Negative, zero or positive.
 */
function compareSections(first, second) {
  return compareFolders(sectionSortKey(first), sectionSortKey(second));
}

/**
 * Sort comparator for article groups.
 *
 * @param {ArticleGroup} first - One article.
 * @param {ArticleGroup} second - Another article.
 * @returns {number} Negative, zero or positive.
 */
function compareGroups(first, second) {
  return compareFolders(groupSortKey(first), groupSortKey(second));
}

/**
 * Note a Markdown file whose name has no configured language prefix.
 *
 * @param {MultilingualCollection} collection - The collection, which gets the skipped file.
 * @param {Array<string>} codes - Configured language codes.
 * @param {string} file - The file.
 * @returns {void}
 */
function skipUnnamedFile(collection, codes, file) {
  collection.skipped.push({ file: file, reason: 'file name does not start with a language code (' + codes.join('-, ') + '-)' });
}

/**
 * Read the translations of one article folder of a multilingual site, and add
 * the article to its section when it has one.
 *
 * @param {MultilingualCollection} collection - The collection, which gets drafts and skipped files.
 * @param {Array<string>} codes - Configured language codes.
 * @param {Section} section - The section of the article.
 * @param {{id: string, folder: string, date: string, dir: string}} folder - The article folder: its id, its name for sorting, its date
 *   (or an empty string) and where it is.
 * @returns {void}
 * @throws {Error} When `updated:` is not a date.
 */
function readArticleFolder(collection, codes, section, folder) {
  const group = { id: folder.id, folder: folder.folder, date: folder.date, sourceDir: folder.dir, translations: new Map() };
  for (const fileName of fs.readdirSync(group.sourceDir).sort()) {
    if (!fileName.endsWith('.md')) {
      continue;
    }
    const file = path.join(group.sourceDir, fileName);
    const language = parseLanguageFileName(fileName, codes);
    if (language === null) {
      skipUnnamedFile(collection, codes, file);
      continue;
    }
    const result = parseTranslationSource(fs.readFileSync(file, 'utf8'), file, language.lang);
    noteParseResult(collection, file, result);
    if (result.article !== null) {
      result.article.slug = language.slug;
      result.article.date = group.date;
      group.translations.set(language.lang, result.article);
    }
  }
  if (group.translations.size > 0) {
    section.groups.push(group);
  }
}

/**
 * Read a multilingual content directory: `<section>/<lang>-<slug>.md` names a
 * section, `<section>/<article>/<lang>-<slug>.md` is one translation of an
 * article, and `<section>/<yyyy>/<mm>/<dd>/<article>/<lang>-<slug>.md` one
 * translation of a dated article.
 *
 * @param {string} contentDir - Content directory.
 * @param {Array<string>} codes - Configured language codes.
 * @returns {MultilingualCollection} Sections with their articles, drafts and skipped files.
 * @throws {Error} When dated content does not fit its structure, a date is not real, or `updated:` is not a date.
 */
function collectMultilingual(contentDir, codes) {
  const collection = { sections: [], drafts: [], unmarked: [], conflicts: [], skipped: [] };

  for (const sectionFolder of fs.readdirSync(contentDir).sort()) {
    const sectionDir = path.join(contentDir, sectionFolder);
    if (!fs.statSync(sectionDir).isDirectory()) {
      continue;
    }
    const section = { folder: sectionFolder, names: new Map(), groups: [] };
    for (const name of fs.readdirSync(sectionDir).sort()) {
      const entry = path.join(sectionDir, name);
      if (fs.statSync(entry).isDirectory()) {
        if (/^\d{4}$/.test(name)) {
          for (const dated of datedArticleFolders(contentDir, sectionDir, name)) {
            readArticleFolder(collection, codes, section, {
              id: path.join(sectionFolder, dated.path, dated.name),
              folder: path.join(dated.path, dated.name),
              date: dated.date,
              dir: dated.dir,
            });
          }
        } else {
          readArticleFolder(collection, codes, section, { id: path.join(sectionFolder, name), folder: name, date: '', dir: entry });
        }
      } else if (name.endsWith('.md')) {
        const language = parseLanguageFileName(name, codes);
        if (language === null) {
          skipUnnamedFile(collection, codes, entry);
          continue;
        }
        const source = normalizeNewlines(fs.readFileSync(entry, 'utf8'));
        const fields = parseFrontmatter(source.replace(/^---\n|\n---[\s\S]*$/g, ''));
        if (fieldOrEmpty(fields, 'title') === '') {
          collection.skipped.push({ file: entry, reason: 'missing title in frontmatter' });
          continue;
        }
        section.names.set(language.lang, {
          slug: language.slug,
          title: fields.title,
          order: parseOrder(fieldOrEmpty(fields, 'order')),
          text: sectionText(source),
        });
      }
    }
    section.groups.sort(compareGroups);
    collection.sections.push(section);
  }
  collection.sections.sort(compareSections);
  return collection;
}

/**
 * Folder of a language in the build directory.
 *
 * @param {Settings} settings - Build settings.
 * @param {string} code - Language code.
 * @returns {string} The folder (the build directory itself for the first language).
 */
function languageDir(settings, code) {
  for (const language of settings.languages) {
    if (language.code === code) {
      return path.join(settings.buildDir, language.path);
    }
  }
  throw new Error('Unknown language ' + code);
}

/**
 * Decide which pages are written where.
 *
 * @param {MultilingualCollection} collection - Result of collectMultilingual.
 * @param {Settings} settings - Build settings.
 * @returns {MultilingualPlan} Pages, page files per article and language, home articles and skipped translations.
 */
function planMultilingual(collection, settings) {
  const plan = { pages: [], files: new Map(), built: new Map(), homes: new Map(), skipped: [] };
  for (const section of collection.sections) {
    for (const group of section.groups) {
      const files = new Map();
      const built = new Map();
      for (const entry of group.translations) {
        const lang = entry[0];
        const article = entry[1];
        if (article.home && article.preview) {
          plan.skipped.push({
            file: article.filePath,
            reason: 'a home article has no page of its own, and preview: true keeps it off the home page',
          });
          continue;
        }
        if (article.home) {
          if (!plan.homes.has(lang)) {
            plan.homes.set(lang, { article: article, group: group });
          }
          continue;
        }
        if (!section.names.has(lang)) {
          plan.skipped.push({
            file: article.filePath,
            reason: 'the section folder ' + section.folder + ' has no ' + lang + '-*.md file with the section name',
          });
          continue;
        }
        const file = path.join(languageDir(settings, lang), section.names.get(lang).slug, dateFolders(group.date), article.slug + '.html');
        built.set(lang, file);
        if (!article.preview) {
          files.set(lang, file);
        }
        plan.pages.push({ group: group, article: article, file: file });
      }
      plan.files.set(group.id, files);
      plan.built.set(group.id, built);
    }
  }
  return plan;
}

/**
 * Load the texts of one language from `templates/texts/<code>.json`.
 *
 * @param {string} templatesDir - Templates directory.
 * @param {string} code - Language code.
 * @returns {Object<string, string>} Text per key; empty when the file does not exist.
 * @throws {Error} When the file is not valid JSON.
 */
function loadTexts(templatesDir, code) {
  const file = path.join(templatesDir, 'texts', code + '.json');
  if (!fs.existsSync(file)) {
    return {};
  }
  return JSON.parse(fs.readFileSync(file).toString());
}

/**
 * Replace `{{text.key}}` placeholders.
 *
 * @param {string} html - Page.
 * @param {Object<string, string>} texts - Text per key.
 * @returns {string} The page with every known text filled in.
 */
function fillTexts(html, texts) {
  let result = html;
  for (const key of Object.keys(texts)) {
    result = fill(result, 'text.' + key, texts[key]);
  }
  return result;
}

/**
 * Replace `{{link:<section folder>/<article folder>}}` with a link to that
 * article in the page's language. Unknown or untranslated targets stay as
 * they are, so they are reported as unfilled placeholders.
 *
 * @param {string} html - Page.
 * @param {string} pageFile - Where the page is written.
 * @param {string} lang - Language of the page.
 * @param {Map<string, Map<string, string>>} files - Page file per article id and language.
 * @returns {string} The page with links filled in.
 */
function fillLinks(html, pageFile, lang, files) {
  /**
   * Link for one placeholder.
   *
   * @param {string} match - The placeholder.
   * @param {string} id - Article id after `link:`.
   * @returns {string} The relative link, or the placeholder itself.
   */
  function link(match, id) {
    const key = path.join(id);
    if (files.has(key) && files.get(key).has(lang)) {
      return relativeUrl(path.dirname(pageFile), files.get(key).get(lang));
    }
    return match;
  }
  return html.replace(/{{link:([^{}]+)}}/g, link);
}

/**
 * Name of a language for links: `languageName` from its texts file, or the
 * code in capitals.
 *
 * @param {string} code - Language code.
 * @param {Map<string, Object<string, string>>} texts - Texts per language.
 * @returns {string} The name, for example "Deutsch" or "DE".
 */
function languageLabel(code, texts) {
  const languageTexts = texts.get(code);
  if ('languageName' in languageTexts) {
    return languageTexts.languageName;
  }
  return code.toUpperCase();
}

/**
 * The language switch for a page: the other translations as links, the
 * current language as plain text, without separators (style them with CSS).
 * Empty when the page has no translation.
 *
 * @param {string} pageFile - Where the page is written.
 * @param {string} lang - Language of the page.
 * @param {Map<string, string>} translations - Page file per language.
 * @param {Array<Language>} languages - Configured languages, in order.
 * @param {Map<string, Object<string, string>>} texts - Texts per language, for the language names.
 * @returns {string} HTML.
 */
function languageSwitch(pageFile, lang, translations, languages, texts) {
  if (translations.size < 2) {
    return '';
  }
  const items = [];
  for (const language of languages) {
    if (!translations.has(language.code)) {
      continue;
    }
    const label = languageLabel(language.code, texts);
    if (language.code === lang) {
      items.push('<span aria-current="page">' + label + '</span>');
    } else {
      const href = relativeUrl(path.dirname(pageFile), translations.get(language.code));
      items.push('<a href="' + href + '" hreflang="' + language.code + '" lang="' + language.code + '">' + label + '</a>');
    }
  }
  return '<nav class="language-switch">' + items.join('') + '</nav>';
}

/**
 * `<link rel="alternate" hreflang>` tags that tell search engines about the
 * translations of a page. Empty when the page has no translation.
 *
 * @param {Map<string, string>} translations - Page file per language.
 * @param {string} defaultFile - Page for visitors whose language is not offered (`x-default`), or an empty string for none.
 * @param {Settings} settings - Build settings.
 * @returns {string} HTML, one tag per line.
 */
function alternateLinks(translations, defaultFile, settings) {
  if (translations.size < 2) {
    return '';
  }
  const tags = [];
  for (const language of settings.languages) {
    if (translations.has(language.code)) {
      const url = absoluteUrl(settings.siteUrl, path.relative(settings.buildDir, translations.get(language.code)));
      tags.push('<link rel="alternate" hreflang="' + language.code + '" href="' + url + '">');
    }
  }
  if (defaultFile !== '') {
    tags.push('<link rel="alternate" hreflang="x-default" href="' + absoluteUrl(settings.siteUrl, path.relative(settings.buildDir, defaultFile)) + '">');
  }
  return tags.join('\n');
}

/**
 * Script for the home page of the first language: visitors who arrive from
 * another site and whose browser does not prefer this language are sent to
 * the home page of their language, or of the second language. Visitors who
 * click through the site are never redirected.
 *
 * @param {Array<Language>} languages - Configured languages, in order.
 * @returns {string} A `<script>` element.
 */
function languageRedirectScript(languages) {
  const targets = {};
  for (const language of languages) {
    let target = '';
    if (language.path !== '') {
      target = language.path + '/index.html';
    }
    targets[language.code] = target;
  }
  return [
    '<script>',
    '(function () {',
    '  var targets = ' + JSON.stringify(targets) + ';',
    '  var site = location.protocol + "//" + location.host + "/";',
    '  if (document.referrer.indexOf(site) === 0) {',
    '    return;',
    '  }',
    '  var wanted = navigator.languages;',
    '  if (wanted === undefined || wanted.length === 0) {',
    '    wanted = [navigator.language];',
    '  }',
    '  for (var index = 0; index < wanted.length; index += 1) {',
    '    var code = String(wanted[index]).toLowerCase().split("-")[0];',
    '    if (Object.prototype.hasOwnProperty.call(targets, code)) {',
    '      if (targets[code] !== "") {',
    '        location.replace(targets[code]);',
    '      }',
    '      return;',
    '    }',
    '  }',
    '  location.replace(' + JSON.stringify(targets[languages[1].code]) + ');',
    '})();',
    '</script>',
  ].join('\n');
}

/**
 * The page for unknown addresses (`404.html`): it forwards to the home page
 * of the language the address belongs to, and links to all home pages when
 * JavaScript is off.
 *
 * @param {Array<Language>} languages - Configured languages, in order.
 * @param {Map<string, Object<string, string>>} texts - Texts per language; `notFound` and `languageName` are used.
 * @returns {string} The complete page.
 */
function notFoundPage(languages, texts) {
  const messages = [];
  const links = [];
  const prefixes = [];
  for (const language of languages) {
    const languageTexts = texts.get(language.code);
    let home = '/';
    if (language.path !== '') {
      home = '/' + language.path + '/';
      prefixes.push('  if (location.pathname.indexOf(' + JSON.stringify(home) + ') === 0) {\n    target = ' + JSON.stringify(home) + ';\n  }');
    }
    let message = 'Page not found';
    if ('notFound' in languageTexts) {
      message = languageTexts.notFound;
    }
    messages.push(message);
    links.push('<a href="' + home + '" hreflang="' + language.code + '">' + languageLabel(language.code, texts) + '</a>');
  }
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta name="robots" content="noindex">',
    '<title>404</title>',
    '<script>',
    '(function () {',
    '  var target = "/";',
    prefixes.join('\n'),
    '  location.replace(target);',
    '})();',
    '</script>',
    '</head>',
    '<body>',
    '<p>' + messages.join(' / ') + '</p>',
    '<p>' + links.join(' · ') + '</p>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * Fill everything that is specific to a page of a multilingual site, then finish it.
 *
 * @param {string} html - Page with its own fields filled.
 * @param {{file: string, lang: string, translations: Map<string, string>, isHome: boolean}} page - The page.
 * @param {{settings: Settings, templates: Templates, texts: Map<string, Object<string, string>>, plan: MultilingualPlan}} context - Build data.
 * @returns {string} The finished page.
 */
function finishMultilingualPage(html, page, context) {
  const settings = context.settings;
  let defaultFile = '';
  let redirect = '';
  if (page.isHome) {
    defaultFile = path.join(settings.buildDir, 'index.html');
    if (page.lang === settings.languages[0].code) {
      redirect = languageRedirectScript(settings.languages);
    }
  }
  let result = fill(html, 'footer', context.templates.footer);
  result = fillDatedLists(result, page.file, page.lang, settings);
  result = fillTexts(result, context.texts.get(page.lang));
  result = fillLinks(result, page.file, page.lang, context.plan.files);
  result = fill(result, 'languageSwitch', languageSwitch(page.file, page.lang, page.translations, settings.languages, context.texts));
  result = fill(result, 'alternateLinks', alternateLinks(page.translations, defaultFile, settings));
  result = fill(result, 'languageRedirect', redirect);
  return completePage(result, page.file, settings);
}

/**
 * Table of contents of one language: one section per section folder with
 * articles in this language, articles with `toc: false` left out. The
 * section's introduction, if any, comes between its heading and the links.
 *
 * @param {MultilingualCollection} collection - Sections and articles.
 * @param {MultilingualPlan} plan - Page files.
 * @param {string} lang - Language.
 * @param {string} indexDir - Directory of the index page.
 * @returns {string} HTML.
 */
function multilingualTableOfContents(collection, plan, lang, indexDir) {
  let html = '';
  for (const section of collection.sections) {
    let items = '';
    for (const group of section.groups) {
      const files = plan.files.get(group.id);
      if (files.has(lang) && group.translations.get(lang).toc) {
        items += '<p><a href="' + relativeUrl(indexDir, files.get(lang)) + '">' + group.translations.get(lang).title + '</a></p>\n';
      }
    }
    if (items !== '') {
      const name = section.names.get(lang);
      let text = '';
      if (name.text !== '') {
        text = name.text + '\n';
      }
      html += '<section>\n<h2>' + name.title + '</h2>\n' + text + items + '</section>\n';
    }
  }
  return html;
}

/**
 * The sections of a multilingual site with their dated and undated articles.
 *
 * @param {MultilingualCollection} collection - Sections and articles.
 * @param {MultilingualPlan} plan - Page files.
 * @param {Settings} settings - Build settings.
 * @returns {Map<string, DatedSection>} Every section folder, by name; the entries are the pages of every language.
 */
function datedSectionsOfPlan(collection, plan, settings) {
  const sections = new Map();
  for (const section of collection.sections) {
    const dated = { entries: [], undated: [] };
    for (const group of section.groups) {
      const files = plan.files.get(group.id);
      if (group.date === '') {
        if (files.size > 0) {
          dated.undated.push(contentPath(settings.contentDir, group.sourceDir) + '/');
        }
        continue;
      }
      for (const page of files) {
        dated.entries.push(datedEntry(group.translations.get(page[0]), page[1], page[0], path.join(settings.buildDir, 'media', group.id)));
      }
    }
    dated.entries.sort(compareDatedEntries);
    sections.set(section.folder, dated);
  }
  return sections;
}

/**
 * Build a multilingual site (see the `languages` option).
 *
 * @param {Settings} settings - Build settings with `languages`.
 * @returns {(BuildResult|null)} The published translations, or null when nothing was published.
 * @throws {Error} When the build directory is unsafe, a texts file is not valid JSON, a template page is named `404.html`,
 *   the content has two-level sections (which a multilingual site does not have), or a template names a section.
 */
function generateMultilingualSite(settings) {
  const codes = [];
  for (const language of settings.languages) {
    codes.push(language.code);
  }
  const pages = readPageFolders(settings.contentDir);
  for (const page of pages) {
    if (page.sections.length > 0) {
      throw new Error(
        'Two-level sections are not available in a multilingual site: ' + contentPath(settings.contentDir, page.sections[0].dir) +
          '/ is a section folder. Build a single-language site, or put the articles directly in the page folder.'
      );
    }
  }
  const collection = collectMultilingual(settings.contentDir, codes);
  const plan = planMultilingual(collection, settings);
  for (const skipped of plan.skipped) {
    collection.skipped.push(skipped);
  }
  reportCollection(collection, settings);
  if (plan.pages.length === 0 && plan.homes.size === 0) {
    settings.logger.log('No publishable .md files found in ' + settings.contentDir + '/');
    return null;
  }
  settings.dated = datedSectionsOfPlan(collection, plan, settings);
  const recipientName = recipientTemplateName(settings);
  if (templatePageNames(settings.templatesDir, recipientName).includes(NOT_FOUND_PAGE)) {
    throw new Error(
      'The template ' + NOT_FOUND_PAGE + ' cannot be a page of a multilingual site: generator.js writes ' + NOT_FOUND_PAGE +
        ' itself, for the unknown addresses. Rename the template.'
    );
  }

  const templates = loadTemplates(settings.templatesDir, recipientName);
  checkSections(pages, templates, settings);
  checkDatedLists(templates, settings);
  const stats = prepareBuildDirectory(settings);
  const texts = new Map();
  for (const code of codes) {
    texts.set(code, loadTexts(settings.templatesDir, code));
  }
  const context = { settings: settings, templates: templates, texts: texts, plan: plan };

  const indexFiles = new Map();
  for (const code of codes) {
    indexFiles.set(code, path.join(languageDir(settings, code), 'index.html'));
  }
  for (const code of codes) {
    const indexFile = indexFiles.get(code);
    const indexDir = path.dirname(indexFile);
    let html = fill(templates.index, 'categories', multilingualTableOfContents(collection, plan, code, indexDir));
    html = fill(fill(html, 'logoHref', 'index.html'), 'lang', code);
    if (plan.homes.has(code)) {
      const home = plan.homes.get(code);
      html = fillHomeArticle(html, home.article, indexDir, path.join(settings.buildDir, 'media', home.group.id));
    }
    fs.mkdirSync(indexDir, { recursive: true });
    fs.writeFileSync(indexFile, finishMultilingualPage(html, { file: indexFile, lang: code, translations: indexFiles, isHome: true }, context));
  }

  for (const templatePage of templates.pages) {
    const files = new Map();
    for (const code of codes) {
      files.set(code, path.join(languageDir(settings, code), templatePage.name));
    }
    for (const code of codes) {
      const file = files.get(code);
      let html = fill(templatePage.html, 'categories', multilingualTableOfContents(collection, plan, code, path.dirname(file)));
      html = fill(fill(html, 'logoHref', 'index.html'), 'lang', code);
      fs.writeFileSync(file, finishMultilingualPage(html, { file: file, lang: code, translations: files, isHome: false }, context));
    }
  }

  const published = [];
  const previews = [];
  for (const page of plan.pages) {
    const target = {
      file: page.file,
      articleDir: path.join(settings.buildDir, 'media', page.group.id),
      sourceDir: page.group.sourceDir,
      lang: page.article.lang,
      indexFile: indexFiles.get(page.article.lang),
      backFile: indexFiles.get(page.article.lang),
    };
    let html = fillArticleTemplate(templates.article, page.article, target, settings);
    let translations = plan.files.get(page.group.id);
    if (page.article.preview) {
      html = previewPage(html);
      translations = plan.built.get(page.group.id);
      previews.push(absoluteUrl(settings.siteUrl, path.relative(settings.buildDir, page.file)));
    }
    fs.mkdirSync(path.dirname(page.file), { recursive: true });
    fs.writeFileSync(page.file, finishMultilingualPage(html, { file: page.file, lang: page.article.lang, translations: translations, isHome: false }, context));
    published.push(page.article);
  }

  for (const section of collection.sections) {
    for (const group of section.groups) {
      for (const name of ARTICLE_ASSET_DIRECTORIES) {
        const source = path.join(group.sourceDir, name);
        if (fs.existsSync(source)) {
          copyDirectory(source, path.join(settings.buildDir, 'media', group.id, name), settings.stripImageMetadata, stats);
        }
      }
    }
  }
  fs.writeFileSync(path.join(settings.buildDir, '404.html'), notFoundPage(settings.languages, texts));

  reportBuild(stats, published.length, templates.pages.length * settings.languages.length, settings);
  return { articles: published, outputDir: settings.buildDir, previews: previews };
}

// ---------------------------------------------------------------------------
// Encrypted sites: generator.yaml
// ---------------------------------------------------------------------------

/**
 * The error for a line of generator.yaml.
 *
 * @param {number} number - Line number, from 1.
 * @param {string} message - What is wrong with the line. It never repeats the value of the line,
 *   which may be a mail address, because build logs may be visible.
 * @returns {Error} The error, naming the file and the line.
 */
function settingsError(number, message) {
  return new Error(SITE_SETTINGS_FILE + ', line ' + String(number) + ': ' + message);
}

/**
 * The value of a setting in generator.yaml: plain text, or text in double or
 * single quotes (without escapes). A `#` at the start of a plain value, or
 * after a space, starts a comment. Values that YAML would read as something
 * else than plain text (lists, maps, anchors, tags, block text) are refused.
 *
 * @param {(string|undefined)} text - What follows the colon and its spaces, or undefined when nothing follows.
 * @param {number} number - Line number, for the error.
 * @returns {string} The value; empty when nothing (or only a comment) follows the colon.
 * @throws {Error} When the value is not understood.
 */
function settingsValue(text, number) {
  if (text === undefined) {
    return '';
  }
  const quoted = text.match(/^(?:"([^"\\]*)"|'([^']*)')[ ]*(?:#.*)?$/);
  if (quoted !== null) {
    if (quoted[1] !== undefined) {
      return quoted[1];
    }
    return quoted[2];
  }
  const plain = text.replace(/(?:^|[ ]+)#.*$/, '').trim();
  if (/^[-?:,[\]{}#&*!|>'"%@`]|:( |$)/.test(plain)) {
    throw settingsError(number, SETTINGS_NOT_UNDERSTOOD);
  }
  return plain;
}

/**
 * Set a field of a recipient from a line of generator.yaml.
 *
 * @param {Recipient} recipient - The recipient of the list item.
 * @param {string} key - `name`, `family` or `mail`.
 * @param {string} value - The value.
 * @param {number} number - Line number, for the error.
 * @returns {void}
 * @throws {Error} For another key, an empty value or a field set twice.
 */
function setRecipientField(recipient, key, value, number) {
  if (!RECIPIENT_FIELDS.includes(key)) {
    throw settingsError(number, 'unknown field "' + key + '": a recipient has a name, a family and a mail.');
  }
  if (value === '') {
    throw settingsError(number, key + ' is empty.');
  }
  if (recipient[key] !== '') {
    throw settingsError(number, key + ' is set twice.');
  }
  recipient[key] = value;
}

/**
 * Check the recipients of generator.yaml: each has a name, a family name and a
 * mail address, and no mail address is listed twice (capitals do not count).
 *
 * @param {Array<Recipient>} recipients - The recipients.
 * @returns {void}
 * @throws {Error} Naming the line of the first recipient that is not complete or repeats a mail address.
 */
function checkRecipients(recipients) {
  const lines = new Map();
  for (const recipient of recipients) {
    if (recipient.name === '') {
      throw settingsError(recipient.line, 'the recipient has no name.');
    }
    if (recipient.family === '') {
      throw settingsError(recipient.line, 'the recipient has no family name.');
    }
    if (!/^[^\s@]+@[^\s@]+$/.test(recipient.mail)) {
      throw settingsError(recipient.line, 'the recipient has no valid mail address.');
    }
    const mail = recipient.mail.toLowerCase();
    if (lines.has(mail)) {
      throw settingsError(recipient.line, 'the mail address of this recipient is already on line ' + String(lines.get(mail)) + '.');
    }
    lines.set(mail, recipient.line);
  }
}

/**
 * Add an exception from a line of generator.yaml: a template and its kind.
 *
 * @param {Array<Exception>} exceptions - The exceptions read so far.
 * @param {string} name - File name of the template.
 * @param {string} kind - The kind, `public` or `recipient`.
 * @param {number} number - Line number, for the error.
 * @returns {void}
 * @throws {Error} For another kind, a template named twice, or a second template of the same kind.
 */
function addException(exceptions, name, kind, number) {
  if (!EXCEPTION_KINDS.includes(kind)) {
    throw settingsError(number, 'unknown kind of ' + name + ': an exception is public or recipient.');
  }
  for (const exception of exceptions) {
    if (exception.name === name) {
      throw settingsError(number, name + ' is set twice.');
    }
    if (exception.kind === kind) {
      throw settingsError(number, 'more than one ' + kind + ' page: ' + exception.name + ' is ' + kind + ' already.');
    }
  }
  exceptions.push({ name: name, kind: kind, line: number });
}

/**
 * The exception of a kind.
 *
 * @param {Array<Exception>} exceptions - The exceptions.
 * @param {string} kind - `public` or `recipient`.
 * @returns {(Exception|null)} The exception, or null when no template is of that kind.
 */
function exceptionOf(exceptions, kind) {
  for (const exception of exceptions) {
    if (exception.kind === kind) {
      return exception;
    }
  }
  return null;
}

/**
 * Read generator.yaml. The parser knows the small part of YAML the file
 * needs: comment lines, `encrypted: true` or `false`, `keys: fixed` or `monthly`, the map `exceptions:`
 * of template names and kinds, and the list `recipients:` of `- name:`,
 * `family:` and `mail:`, indented with spaces. Anything else is an error that
 * names the line, so that a mistake can never switch encryption off unnoticed.
 *
 * @param {string} text - Contents of generator.yaml.
 * @returns {SiteSettings} The settings.
 * @throws {Error} Naming the line that is not understood or not valid.
 */
function parseSiteSettings(text) {
  const result = { encrypted: null, keys: 'fixed', exceptions: [], recipients: [] };
  const keys = new Set();
  let block = null;
  let recipient = null;
  let column = 0;
  const lines = normalizeNewlines(text.replace(/^﻿/, '')).split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const number = index + 1;
    if (/^\s*(#.*)?$/.test(lines[index])) {
      continue;
    }
    const line = lines[index].match(SETTINGS_LINE);
    if (line === null) {
      throw settingsError(number, SETTINGS_NOT_UNDERSTOOD);
    }
    const value = settingsValue(line[4], number);
    if (line[2] !== undefined) {
      // A list item starts a recipient; its keys stand in the column after the marker.
      if (block !== 'recipients') {
        throw settingsError(number, SETTINGS_NOT_UNDERSTOOD);
      }
      recipient = { name: '', family: '', mail: '', line: number };
      result.recipients.push(recipient);
      column = line[1].length + line[2].length;
      setRecipientField(recipient, line[3], value, number);
    } else if (block === 'exceptions' && line[1] !== '') {
      // The exceptions stand in the column of the first one.
      if (result.exceptions.length === 0) {
        column = line[1].length;
      }
      if (line[1].length !== column) {
        throw settingsError(number, SETTINGS_NOT_UNDERSTOOD);
      }
      addException(result.exceptions, line[3], value, number);
    } else if (line[1] !== '') {
      if (recipient === null || line[1].length !== column) {
        throw settingsError(number, SETTINGS_NOT_UNDERSTOOD);
      }
      setRecipientField(recipient, line[3], value, number);
    } else {
      if (keys.has(line[3])) {
        throw settingsError(number, line[3] + ' is set twice.');
      }
      keys.add(line[3]);
      if (line[3] === 'encrypted') {
        if (value !== 'true' && value !== 'false') {
          throw settingsError(number, 'encrypted must be true or false.');
        }
        result.encrypted = value === 'true';
      } else if (line[3] === 'keys') {
        if (!KEY_KINDS.includes(value)) {
          throw settingsError(number, 'keys must be fixed or monthly.');
        }
        result.keys = value;
      } else if (SETTINGS_BLOCKS.includes(line[3])) {
        if (value !== '') {
          throw settingsError(number, 'the ' + line[3] + ' follow on the next lines.');
        }
      } else {
        throw settingsError(number, 'unknown setting "' + line[3] + '".');
      }
      block = line[3];
      recipient = null;
    }
  }
  const recipientPage = exceptionOf(result.exceptions, 'recipient');
  if (recipientPage !== null && exceptionOf(result.exceptions, 'public') === null) {
    throw settingsError(recipientPage.line, 'the recipient page is shown on the public page, and no page is public.');
  }
  checkRecipients(result.recipients);
  return result;
}

/**
 * Whether the site is encrypted, and for whom: from generator.yaml in the
 * root directory, and the master secret from the environment. Everything is
 * checked before the build begins, so that a mistake stops the build before
 * the build directory is touched.
 *
 * @param {Settings} settings - Build settings.
 * @returns {(Encryption|null)} The master secret, the recipients and the exceptions, or null when
 *   the site is built plain: without generator.yaml, or with `encrypted: false`.
 * @throws {Error} When generator.yaml is not valid, does not set `encrypted`, lists no recipients
 *   for an encrypted site, names a template that does not exist, or the master secret is missing
 *   or too short.
 */
function readEncryption(settings) {
  const file = path.join(settings.rootDir, SITE_SETTINGS_FILE);
  if (!fs.existsSync(file)) {
    return null;
  }
  const siteSettings = parseSiteSettings(fs.readFileSync(file, 'utf8'));
  if (siteSettings.encrypted === null) {
    throw new Error(SITE_SETTINGS_FILE + ' must say "encrypted: true" or "encrypted: false".');
  }
  if (!siteSettings.encrypted) {
    return null;
  }
  if (siteSettings.recipients.length === 0) {
    throw new Error(SITE_SETTINGS_FILE + ' says "encrypted: true" but lists no recipients.');
  }
  const secret = settings.environment[SECRET_VARIABLE];
  if (secret === undefined || secret.trim().length < MINIMUM_SECRET_LENGTH) {
    throw new Error(
      SITE_SETTINGS_FILE + ' says "encrypted: true", so the build needs the master secret in the environment variable ' +
        SECRET_VARIABLE + ', at least ' + String(MINIMUM_SECRET_LENGTH) + ' characters long. Make one with: ' +
        'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))"'
    );
  }
  for (const exception of siteSettings.exceptions) {
    if (!fs.existsSync(path.join(settings.templatesDir, exception.name))) {
      throw settingsError(exception.line, 'the template ' + exception.name + ' is not in ' + settings.templatesDir + '/.');
    }
  }
  let month = '';
  if (siteSettings.keys === 'monthly') {
    month = keyMonth(settings.environment, new Date());
  }
  return { secret: secret.trim(), month: month, recipients: siteSettings.recipients, exceptions: siteSettings.exceptions };
}

/**
 * The month of a moment in Berlin, `YYYY-MM`: the month of a build.
 *
 * @param {Date} moment - The moment, such as the start of the build.
 * @returns {string} The month, such as `2026-12`.
 */
function buildMonth(moment) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: KEY_TIME_ZONE, year: 'numeric', month: '2-digit' }).formatToParts(moment);
  /** @type {Object<string, string>} */
  const fields = {};
  for (const part of parts) {
    fields[part.type] = part.value;
  }
  return fields.year + '-' + fields.month;
}

/**
 * The month of the monthly keys: the month named in GENERATOR_MONTH, or else
 * the month of the build in Berlin.
 *
 * @param {Object<string, (string|undefined)>} environment - Environment variables.
 * @param {Date} moment - The start of the build.
 * @returns {string} The month, `YYYY-MM`.
 * @throws {Error} When GENERATOR_MONTH is set and is no month of the form `YYYY-MM`.
 */
function keyMonth(environment, moment) {
  const named = environment[MONTH_VARIABLE];
  if (named === undefined || named === '') {
    return buildMonth(moment);
  }
  if (!MONTH_FORM.test(named)) {
    throw new Error(MONTH_VARIABLE + ' must name a month as YYYY-MM, such as 2026-12.');
  }
  return named;
}

/**
 * A message that must not be missed: an empty line before it and after it,
 * and in red on a terminal. The log of a host is no terminal, so it gets the
 * same text without colour codes, which would only show there as characters.
 *
 * @param {string} message - The message.
 * @param {boolean} terminal - Whether the message goes to a terminal.
 * @returns {string} The text to print.
 */
function alarmText(message, terminal) {
  if (terminal) {
    return '\n\u001b[31m' + message + '\u001b[0m\n';
  }
  return '\n' + message + '\n';
}

/**
 * Stop the build of a site that has no generator.yaml while the master secret
 * is set: the secret belongs to an encrypted site, and without its
 * generator.yaml the site would be published unencrypted. The message is
 * printed as an alarm, and the build directory is not touched.
 *
 * @param {Settings} settings - Build settings.
 * @returns {void}
 * @throws {Error} When the master secret is set and generator.yaml is missing; the error is marked
 *   as printed, so that the command line does not print it again.
 */
function assertSettingsForSecret(settings) {
  const secret = settings.environment[SECRET_VARIABLE];
  if (secret === undefined || secret.trim() === '' || fs.existsSync(path.join(settings.rootDir, SITE_SETTINGS_FILE))) {
    return;
  }
  const message =
    SECRET_VARIABLE + ' is set, but the site in ' + settings.rootDir + ' has no ' + SITE_SETTINGS_FILE +
    ': the build stops, so that an encrypted site is never published unencrypted. Restore ' + SITE_SETTINGS_FILE +
    ', or build without ' + SECRET_VARIABLE + '.';
  settings.logger.error(alarmText(message, settings.terminal));
  /** @type {Error & {printed?: boolean}} */
  const error = new Error(message);
  error.printed = true;
  throw error;
}

// ---------------------------------------------------------------------------
// Encrypted sites: keys and envelopes
// ---------------------------------------------------------------------------

/**
 * The key of a recipient: HMAC-SHA-256 of the master secret and the mail
 * address in lower case. It stays the same from build to build while the
 * secret stays, so the link of a recipient keeps working.
 *
 * @param {string} secret - The master secret.
 * @param {string} mail - The mail address of the recipient.
 * @returns {Buffer} The key, 32 bytes.
 */
function recipientKey(secret, mail) {
  return crypto.createHmac('sha256', secret).update(RECIPIENT_KEY_LABEL + mail.toLowerCase()).digest();
}

/**
 * The monthly key of a recipient: HMAC-SHA-256 of the master secret and
 * `generator.js recipient key <YYYY-MM> <mail address in lower case>`. A mail
 * address holds no space, so the text is never the text of a fixed key, nor
 * that of another month and mail address.
 *
 * @param {string} secret - The master secret.
 * @param {string} mail - The mail address of the recipient.
 * @param {string} month - The month, `YYYY-MM`.
 * @returns {Buffer} The key, 32 bytes.
 */
function monthlyRecipientKey(secret, mail, month) {
  return crypto.createHmac('sha256', secret).update(RECIPIENT_KEY_LABEL + month + ' ' + mail.toLowerCase()).digest();
}

/**
 * The key of a recipient of an encrypted site: the monthly key when the site
 * has monthly keys, the fixed key otherwise.
 *
 * @param {Encryption} encryption - The master secret and the month of the keys.
 * @param {string} mail - The mail address of the recipient.
 * @returns {Buffer} The key, 32 bytes.
 */
function keyOfRecipient(encryption, mail) {
  if (encryption.month === '') {
    return recipientKey(encryption.secret, mail);
  }
  return monthlyRecipientKey(encryption.secret, mail, encryption.month);
}

/**
 * The identifier of the envelope of a key: the first 8 bytes of the SHA-256 of
 * the key, in base64url. It names no recipient.
 *
 * @param {Buffer} key - The key of a recipient.
 * @returns {string} The identifier, 11 characters.
 */
function envelopeId(key) {
  return crypto.createHash('sha256').update(key).digest().subarray(0, 8).toString('base64url');
}

/**
 * Encrypt data with AES-256-GCM and a fresh random nonce.
 *
 * @param {Buffer} key - The key, 32 bytes.
 * @param {Buffer} data - The plain data.
 * @returns {Buffer} The 12-byte nonce, the ciphertext and the 16-byte tag.
 */
function encryptData(key, data) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  return Buffer.concat([nonce, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}

/**
 * The recipient page of one recipient: the template with the fields of the
 * recipient, for the public page at the top of the site, where it is shown.
 *
 * @param {string} template - The recipient template, such as welcome.html.
 * @param {RecipientFields} recipient - The recipient; for the check of the template, the names of the fields.
 * @param {string} lang - The language of the site, for `{{lang}}`.
 * @returns {string} The page: `{{name}}`, `{{family}}` and `{{mail}}` filled, escaped for HTML; `{{root}}` empty.
 */
function recipientPage(template, recipient, lang) {
  let html = fill(fill(template, 'root', ''), 'lang', lang);
  for (const field of RECIPIENT_FIELDS) {
    html = fill(html, field, escapeQuotes(escapeHtml(recipient[field])));
  }
  return html;
}

/**
 * What every recipient gets, encrypted with the key of the recipient alone
 * and listed by the identifier of that key: an envelope with the content key
 * (60 bytes: nonce, encrypted key and tag), and the recipient page.
 *
 * @param {Buffer} contentKey - The content key of the build.
 * @param {Encryption} encryption - The master secret and the recipients.
 * @param {(string|null)} template - The recipient template, or null when the site has no recipient page.
 * @param {string} lang - The language of the site.
 * @returns {{envelopes: Object<string, string>, welcomes: Object<string, string>}} The envelopes and the
 *   recipient pages, in base64url, by identifier.
 */
function sealForRecipients(contentKey, encryption, template, lang) {
  const sealed = { envelopes: {}, welcomes: {} };
  for (const recipient of encryption.recipients) {
    const key = keyOfRecipient(encryption, recipient.mail);
    const id = envelopeId(key);
    sealed.envelopes[id] = encryptData(key, contentKey).toString('base64url');
    if (template !== null) {
      sealed.welcomes[id] = encryptData(key, Buffer.from(recipientPage(template, recipient, lang))).toString('base64url');
    }
  }
  return sealed;
}

// ---------------------------------------------------------------------------
// Encrypted sites: the loader, which runs in the browser
// ---------------------------------------------------------------------------
//
// The functions of this section are written into every encrypted page, as the
// source of its script (Function.prototype.toString). They reach the browser
// only through their parameter `browser`, the window of the page, and use
// nothing else of this file, so the tests run them in Node with a simulated
// window and Node's Web Crypto API, which is the same as the browser's.

/**
 * The value of one character of a binary string: a byte. Runs in the browser.
 *
 * @param {string} character - One character.
 * @returns {number} The code of the character.
 */
function characterCode(character) {
  return character.charCodeAt(0);
}

/**
 * The bytes of a text in base64url, the alphabet of the key in a link. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {string} text - Base64url text, without padding.
 * @returns {Uint8Array<ArrayBuffer>} The bytes.
 * @throws {Error} When the text is not base64url.
 */
function decodeBase64Url(browser, text) {
  return Uint8Array.from(browser.atob(text.replace(/-/g, '+').replace(/_/g, '/')), characterCode);
}

/**
 * A few bytes as base64url text without padding. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {Uint8Array} bytes - The bytes; they are passed as the arguments of one call, so only a few.
 * @returns {string} The text.
 */
function encodeBase64Url(browser, bytes) {
  return browser.btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The key in a fragment: the fragment is the key, exactly 43 characters of
 * base64url (32 bytes), or, in the links sent before 1.12.0, `key=` and the
 * key. Any other fragment, such as `#portal`, is an anchor. Runs in the browser.
 *
 * @param {string} fragment - The fragment of an address, with `#`, or an empty string.
 * @returns {string} The key in base64url, or an empty string when the fragment is no key.
 */
function keyInFragment(fragment) {
  const link = /^#(?:key=([\w-]+)|([\w-]{43}))$/.exec(fragment);
  if (link === null) {
    return '';
  }
  if (link[2] === undefined) {
    return link[1];
  }
  return link[2];
}

/**
 * The key in the link of the page (keyInFragment); an anchor is left alone.
 * The key leaves the address bar
 * at once, so that copying the address does not share it, and is kept in the
 * browser (`localStorage`) with the moment the link was opened, so that the
 * links between the pages work, also in a new tab and on a later visit, for
 * 30 days. Opening the link again starts the 30 days again. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @returns {string} The key in base64url, or an empty string when the link holds none.
 */
function keyFromLink(browser) {
  const key = keyInFragment(browser.location.hash);
  if (key === '') {
    return '';
  }
  browser.history.replaceState(null, '', browser.location.pathname + browser.location.search);
  try {
    browser.localStorage.setItem('generator.js key', String(browser.Date.now()) + ' ' + key);
  } catch (error) {
    // Storage is switched off: the key opens this page only.
  }
  return key;
}

/**
 * Load the page again when its fragment changes to a key: a link of the site
 * opened in a tab that shows the same address already, such as the invitation
 * from a mail app while the public page is open, only changes the fragment,
 * and the browser does not load the page, so the loader would not see the
 * key. Loaded again, the page takes the key from the link. A fragment that is
 * no key, such as `#portal`, is an anchor, and the page stays. Runs in the
 * browser, as the listener of the `hashchange` event of the window.
 *
 * @param {Browser} browser - The window of the page.
 * @returns {void}
 */
function reloadForKey(browser) {
  if (keyInFragment(browser.location.hash) !== '') {
    browser.location.reload();
  }
}

/**
 * The key kept in the browser by an earlier page of the site, for 30 days
 * from the moment its link was opened; reading pages does not extend them. A
 * key that is older, or kept without its moment (by the version before), is
 * forgotten: it is removed, and the visitor sees the public page, as without a
 * key. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @returns {string} The key in base64url, or an empty string when none is kept.
 */
function keptKey(browser) {
  try {
    const kept = /^(\d+) ([\w-]+)$/.exec(browser.localStorage.getItem('generator.js key'));
    if (kept !== null && browser.Date.now() - Number(kept[1]) <= 30 * 24 * 60 * 60 * 1000) {
      return kept[2];
    }
    browser.localStorage.removeItem('generator.js key');
  } catch (error) {
    // Storage is switched off, so no key was kept.
  }
  return '';
}

/**
 * Decrypt data made by encryptData. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {CryptoKey} key - The AES-GCM key.
 * @param {Uint8Array<ArrayBuffer>} data - The 12-byte nonce, the ciphertext and the 16-byte tag.
 * @returns {Promise<Uint8Array<ArrayBuffer>>} The plain data; rejected when the key does not fit or the data was changed.
 */
async function decryptData(browser, key, data) {
  const plain = await browser.crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, key, data.subarray(12));
  return new Uint8Array(plain);
}

/**
 * Open the envelope of the visitor's key: find it by the identifier of the
 * key, and decrypt the content key in it. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {string} keyText - The key in base64url.
 * @param {Object<string, string>} envelopes - The envelopes in base64url, by identifier.
 * @returns {Promise<{id: string, visitorKey: CryptoKey, contentKey: CryptoKey}>} The identifier of the key, the
 *   key of the visitor and the content key; rejected when no envelope belongs to the key.
 */
async function openEnvelope(browser, keyText, envelopes) {
  const keyBytes = decodeBase64Url(browser, keyText);
  const digest = new Uint8Array(await browser.crypto.subtle.digest('SHA-256', keyBytes));
  const id = encodeBase64Url(browser, digest.subarray(0, 8));
  if (!Object.prototype.hasOwnProperty.call(envelopes, id)) {
    throw new Error('No envelope belongs to the key.');
  }
  const visitorKey = await browser.crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const contentKeyBytes = await decryptData(browser, visitorKey, decodeBase64Url(browser, envelopes[id]));
  return {
    id: id,
    visitorKey: visitorKey,
    contentKey: await browser.crypto.subtle.importKey('raw', contentKeyBytes, 'AES-GCM', false, ['decrypt']),
  };
}

/**
 * Fetch and decrypt a file the page refers to, and give the decrypted copy an
 * address of its own (a blob URL). Other sites are never fetched, pages
 * (`.html` and folders) are left to their own loader, and a file that does
 * not decrypt keeps its address. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {CryptoKey} contentKey - The content key.
 * @param {string} reference - The value of a `src` or `href` attribute.
 * @returns {Promise<string>} The blob URL, or an empty string when the reference stays as it is.
 */
async function decryptReference(browser, contentKey, reference) {
  try {
    const url = new browser.URL(reference, browser.location.href);
    if (url.origin !== browser.location.origin || /(\.html|\/)$/.test(url.pathname)) {
      return '';
    }
    const response = await browser.fetch(url.href);
    const data = await decryptData(browser, contentKey, new Uint8Array(await response.arrayBuffer()));
    let type = response.headers.get('Content-Type');
    if (type === null) {
      type = '';
    }
    return browser.URL.createObjectURL(new browser.Blob([data], { type: type }));
  } catch (error) {
    return '';
  }
}

/**
 * Point one `src` or `href` attribute at the decrypted copy of its file, when
 * there is one. Runs in the browser, as the replacer of String#replace.
 *
 * @param {Map<string, string>} replacements - The blob URL, or an empty string, per reference.
 * @param {string} match - The attribute: a space, the name, `=` and the quoted value.
 * @param {string} prefix - The space, the name and `=`.
 * @param {string} quoted - The value with its quotes.
 * @returns {string} The attribute, pointing at the decrypted copy, or unchanged.
 */
function replaceReference(replacements, match, prefix, quoted) {
  const url = replacements.get(quoted.slice(1, -1));
  if (url === '') {
    return match;
  }
  return prefix + quoted[0] + url + quoted[0];
}

/**
 * Decrypt the files the page refers to with `src` or `href`, all at the same
 * time, and point the page at the decrypted copies. Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {CryptoKey} contentKey - The content key.
 * @param {string} html - The decrypted page.
 * @returns {Promise<string>} The page, with blob URLs in place of the references to encrypted files.
 */
async function decryptReferences(browser, contentKey, html) {
  const pattern = /(\s(?:src|href)\s*=\s*)("[^"]*"|'[^']*')/gi;
  const replacements = new Map();
  for (const match of html.matchAll(pattern)) {
    const reference = match[2].slice(1, -1);
    if (!replacements.has(reference)) {
      replacements.set(reference, decryptReference(browser, contentKey, reference));
    }
  }
  for (const entry of replacements) {
    replacements.set(entry[0], await entry[1]);
  }
  return html.replace(pattern, replaceReference.bind(null, replacements));
}

/**
 * Wait until one style sheet link has loaded or failed. Runs in the browser.
 *
 * @param {HTMLLinkElement} link - A `<link rel="stylesheet">` element whose style sheet has not loaded yet.
 * @returns {Promise<void>} Resolves at the `load` or the `error` event of the link.
 */
function styleSheetLoaded(link) {
  /**
   * Resolve the promise at the first of the two events.
   *
   * @param {() => void} resolve - Resolves the promise.
   * @returns {void}
   */
  function listen(resolve) {
    link.addEventListener('load', resolve);
    link.addEventListener('error', resolve);
  }
  return new Promise(listen);
}

/**
 * Wait until every style sheet of the document has loaded or failed, or until
 * the time limit has passed, so that a style sheet that never answers cannot
 * leave the page blank. A link whose `sheet` is not null has loaded already.
 * Runs in the browser.
 *
 * @param {Browser} browser - The window of the page.
 * @param {number} timeLimit - The longest wait, in milliseconds.
 * @returns {Promise<void>} Resolves when the style sheets are done, or at the time limit.
 */
async function styleSheetsLoaded(browser, timeLimit) {
  const waits = [];
  /** @type {NodeListOf<HTMLLinkElement>} */
  const links = browser.document.querySelectorAll('link[rel~="stylesheet"]');
  for (const link of links) {
    if (link.sheet === null) {
      waits.push(styleSheetLoaded(link));
    }
  }
  if (waits.length === 0) {
    return;
  }

  /**
   * Resolve the promise when the time limit has passed.
   *
   * @param {(value: void) => void} resolve - Resolves the promise.
   * @returns {void}
   */
  function wait(resolve) {
    browser.setTimeout(resolve, timeLimit);
  }
  await Promise.race([Promise.all(waits), new Promise(wait)]);
}

/**
 * Show the page for the visitor's key, in place of the visible page: on an
 * encrypted page, the page itself; on the public page, the recipient page of
 * the visitor. The page and the files it refers to are decrypted, and the
 * document is replaced with the page. While that happens, the visible page is
 * hidden, so that a recipient does not see it flash. The new document is
 * hidden too, in the same run as `document.close()`, so that no paint comes in
 * between, until its style sheets have loaded or failed, for at most 3
 * seconds: the style sheet of a document replaced with `document.open()` does
 * not block rendering, and without the wait the browser paints the page
 * without its style, for example after the Back button. Without a key, or
 * with a key that opens no envelope, the visible page stays. A key that
 * comes later in the fragment loads the page again (reloadForKey): the
 * listener is added at once, and again after `document.open()`, which erases
 * the listeners of the window. Runs in the
 * browser: every encrypted page and the public page call it with their data.
 *
 * @param {Browser} browser - The window of the page.
 * @param {LoaderData} data - The envelopes, the recipient pages and the encrypted page.
 * @returns {Promise<void>} Resolves when the page is shown, or the visible page stays.
 */
async function loadEncryptedPage(browser, data) {
  const listener = reloadForKey.bind(null, browser);
  browser.addEventListener('hashchange', listener);
  try {
    let key = keyFromLink(browser);
    if (key === '') {
      key = keptKey(browser);
    }
    if (key === '') {
      return;
    }
    browser.document.documentElement.hidden = true;
    const keys = await openEnvelope(browser, key, data.envelopes);
    let encrypted = data.page;
    let pageKey = keys.contentKey;
    if (Object.prototype.hasOwnProperty.call(data.welcomes, keys.id)) {
      encrypted = data.welcomes[keys.id];
      pageKey = keys.visitorKey;
    }
    // The public page holds no page of its own: without a recipient page, nothing decrypts, and the public page stays.
    const page = await decryptData(browser, pageKey, decodeBase64Url(browser, encrypted));
    const html = await decryptReferences(browser, keys.contentKey, new browser.TextDecoder().decode(page));
    browser.document.open();
    browser.document.write(html);
    browser.document.close();
    browser.addEventListener('hashchange', listener);
    browser.document.documentElement.hidden = true;
    await styleSheetsLoaded(browser, 3000);
    browser.document.documentElement.hidden = false;
  } catch (error) {
    browser.document.documentElement.hidden = false;
  }
}

/**
 * The functions of the loader, in the order in which they are written into a page.
 * @type {Array<Function>}
 */
const LOADER_FUNCTIONS = [
  characterCode,
  decodeBase64Url,
  encodeBase64Url,
  keyInFragment,
  keyFromLink,
  reloadForKey,
  keptKey,
  decryptData,
  openEnvelope,
  decryptReference,
  replaceReference,
  decryptReferences,
  styleSheetLoaded,
  styleSheetsLoaded,
  loadEncryptedPage,
];

// ---------------------------------------------------------------------------
// Encrypted sites: the build
// ---------------------------------------------------------------------------

/**
 * The script of a page of an encrypted site: the functions of the loader, and
 * the call that shows the page. The script holds no address, so it makes no
 * request of its own, and nothing in it can close the `<script>` element
 * early: the data is base64url.
 *
 * @param {LoaderData} data - The envelopes, the recipient pages and the encrypted page.
 * @returns {string} The `<script>` element.
 */
function loaderScript(data) {
  const sources = [];
  for (const loaderFunction of LOADER_FUNCTIONS) {
    sources.push(loaderFunction.toString());
  }
  return [
    '<script>',
    '(function () {',
    "'use strict';",
    sources.join('\n'),
    'return loadEncryptedPage(window, ' + JSON.stringify(data) + ');',
    '})();',
    '</script>',
  ].join('\n');
}

/**
 * Put lines into a page right after the start tag of its head.
 *
 * @param {string} html - The page, with a head.
 * @param {string} lines - The lines to put in.
 * @returns {string} The page with the lines.
 */
function insertAfterHeadStart(html, lines) {
  const head = HEAD_START.exec(html);
  const end = head.index + head[0].length;
  return html.slice(0, end) + '\n' + lines + html.slice(end);
}

/**
 * Put lines into a page right before the end tag of its body.
 *
 * @param {string} html - The page, with `</body>`.
 * @param {string} lines - The lines to put in.
 * @returns {string} The page with the lines.
 */
function insertBeforeBodyEnd(html, lines) {
  const end = html.lastIndexOf('</body>');
  return html.slice(0, end) + lines + '\n' + html.slice(end);
}

/**
 * The language of the site: the default language, or the first language of a multilingual site.
 *
 * @param {Settings} settings - Build settings.
 * @returns {string} The language code.
 */
function siteLanguage(settings) {
  if (settings.languages === null) {
    return settings.defaultLang;
  }
  return settings.languages[0].code;
}

/**
 * The folders of the languages in the build directory, relative to it.
 *
 * @param {Settings} settings - Build settings.
 * @returns {Array<string>} `[""]` for a site in one language; the path of every language of a multilingual site.
 */
function languageFolders(settings) {
  if (settings.languages === null) {
    return [''];
  }
  const folders = [];
  for (const language of settings.languages) {
    folders.push(language.path);
  }
  return folders;
}

/**
 * Read the public pages of the build: the page of the public template at the
 * top of the build directory and, in a multilingual site, in the folder of
 * every language. They are published as they are built, and each is the
 * visible page of the encrypted pages of its folder. Without a public page,
 * the visible page of every encrypted page is an empty page.
 *
 * @param {Settings} settings - Build settings.
 * @param {(Exception|null)} exception - The public template, or null.
 * @returns {PublicPages} The visible pages by folder, and the public pages.
 * @throws {Error} When the public page was not built at the top of the build directory, or has no head or no `</body>`.
 */
function readPublicPages(settings, exception) {
  const publics = { shells: new Map(), files: new Set() };
  if (exception === null) {
    publics.shells.set(settings.buildDir, EMPTY_PAGE);
    return publics;
  }
  for (const folder of languageFolders(settings)) {
    const file = path.join(settings.buildDir, folder, exception.name);
    if (fs.existsSync(file)) {
      const html = fs.readFileSync(file, 'utf8');
      if (!HEAD_START.test(html) || !html.includes('</body>')) {
        throw new Error('The public page ' + exception.name + ' needs <head> and </body>: the encrypted pages are put into it.');
      }
      publics.shells.set(path.dirname(file), html);
      publics.files.add(file);
    }
  }
  if (!publics.shells.has(settings.buildDir)) {
    throw new Error(
      'The public page ' + exception.name + ' was not built: generator.yaml names it public, but the build has no ' +
        exception.name + ' at the top of the site.'
    );
  }
  return publics;
}

/**
 * The encrypted form of a page: the visible page of its folder (the public
 * page, or the empty page), with the page encrypted, the envelopes and the
 * loader put before `</body>`. A `<base>` points the links of the visible page
 * at its own folder, and search engines are asked not to index the page.
 *
 * @param {Buffer} page - The page as built.
 * @param {string} file - Where the page is written.
 * @param {EncryptionContext} context - The content key, the envelopes and the public pages.
 * @returns {string} The encrypted page.
 */
function encryptedPage(page, file, context) {
  let folder = path.dirname(file);
  while (!context.publics.shells.has(folder)) {
    folder = path.dirname(folder);
  }
  let head = '<meta name="robots" content="noindex">';
  const base = rootOf(file, folder);
  if (base !== '') {
    head = '<base href="' + base + '">\n' + head;
  }
  const data = { envelopes: context.envelopes, welcomes: {}, page: encryptData(context.contentKey, page).toString('base64url') };
  return insertBeforeBodyEnd(insertAfterHeadStart(context.publics.shells.get(folder), head), loaderScript(data));
}

/**
 * Encrypt the files of a directory of the build, recursively: an HTML page
 * becomes its encrypted form, every other file its encrypted bytes. The public
 * pages stay as they are built, and so do style.css and fonts/ at the top of
 * the build directory.
 *
 * @param {string} directory - The directory.
 * @param {boolean} top - Whether the directory is the build directory itself.
 * @param {EncryptionContext} context - The content key, the envelopes and the public pages.
 * @param {EncryptionStats} stats - Counters, updated for every file.
 * @returns {void}
 */
function encryptDirectory(directory, top, context, stats) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if ((top && PLAIN_FILES.includes(entry.name)) || context.publics.files.has(file)) {
      continue;
    }
    if (entry.isDirectory()) {
      encryptDirectory(file, false, context, stats);
    } else if (entry.name.endsWith('.html')) {
      fs.writeFileSync(file, encryptedPage(fs.readFileSync(file), file, context));
      stats.pages += 1;
    } else {
      fs.writeFileSync(file, encryptData(context.contentKey, fs.readFileSync(file)));
      stats.files += 1;
    }
  }
}

/**
 * Encrypt the built site with a fresh content key, following the exceptions
 * of generator.yaml: the public page stays as built and gets the loader and
 * the recipient pages, every other page and file is encrypted. When anything
 * goes wrong, the build directory is deleted, so that no plain or
 * half-encrypted site is left to be published. The log names numbers only,
 * never a name, a mail address, a key or a link.
 *
 * @param {Settings} settings - Build settings.
 * @param {Encryption} encryption - The master secret, the recipients and the exceptions.
 * @returns {void}
 * @throws {Error} When the public page cannot be used or a file of the build directory cannot be encrypted.
 */
function encryptBuild(settings, encryption) {
  const lang = siteLanguage(settings);
  const publicPage = exceptionOf(encryption.exceptions, 'public');
  const welcomePage = exceptionOf(encryption.exceptions, 'recipient');
  let template = null;
  if (welcomePage !== null) {
    template = fs.readFileSync(path.join(settings.templatesDir, welcomePage.name), 'utf8');
    // Checked with the names of the fields in place of the fields, so that no recipient can reach the log.
    const fieldNames = /** @type {RecipientFields} */ ({});
    for (const field of RECIPIENT_FIELDS) {
      fieldNames[field] = field;
    }
    reportLeftovers(recipientPage(template, fieldNames, lang), welcomePage.name, settings.logger);
  }
  const contentKey = crypto.randomBytes(32);
  const sealed = sealForRecipients(contentKey, encryption, template, lang);
  const stats = { pages: 0, files: 0 };
  let publics = null;
  try {
    publics = readPublicPages(settings, publicPage);
    encryptDirectory(settings.buildDir, true, { contentKey: contentKey, envelopes: sealed.envelopes, publics: publics }, stats);
    if (publicPage !== null) {
      fs.writeFileSync(
        path.join(settings.buildDir, publicPage.name),
        insertBeforeBodyEnd(publics.shells.get(settings.buildDir), loaderScript({ envelopes: sealed.envelopes, welcomes: sealed.welcomes, page: '' }))
      );
    }
  } catch (error) {
    fs.rmSync(settings.buildDir, { recursive: true, force: true });
    throw error;
  }
  settings.logger.log(
    'Encrypted ' + String(stats.pages) + ' page(s) and ' + String(stats.files) + ' other file(s) for ' +
      String(encryption.recipients.length) + ' recipient(s); ' + String(publics.files.size) +
      ' public page(s), style.css and fonts/ stay plain.'
  );
  logKeyMonth(settings.logger, encryption);
}

/**
 * Name the month of monthly keys in the log, never a key.
 *
 * @param {Logger} logger - Where messages go.
 * @param {Encryption} encryption - The month of the keys.
 * @returns {void}
 */
function logKeyMonth(logger, encryption) {
  if (encryption.month !== '') {
    logger.log('Monthly keys of ' + encryption.month + '.');
  }
}

// ---------------------------------------------------------------------------
// Encrypted sites: the links of the recipients
// ---------------------------------------------------------------------------

/**
 * The personal link of every recipient of an encrypted site. Without a page,
 * the link is the invitation: it opens the address of the site, the public
 * page, which shows the recipient page. With a page, such as `home.html` for
 * a newsletter, the link opens that page directly. With monthly keys, the
 * links are those of the month of the build, or of GENERATOR_MONTH. The links are never part
 * of a build: run this on your own computer, with the master secret in the
 * environment.
 *
 * @param {SiteOptions} [options] - `rootDir`, `templatesDir`, `siteUrl` and `environment` are used.
 * @param {string} [page] - The page the links open, relative to the site, such as `home.html`; none for the invitation.
 * @returns {Array<RecipientLink>} One link per recipient, in the order of generator.yaml.
 * @throws {Error} When the site is not encrypted, generator.yaml or the master secret cannot be
 *   used, or the address of the site is missing.
 */
function recipientLinks(options, page) {
  const settings = resolveOptions(options);
  const encryption = readEncryption(settings);
  if (encryption === null) {
    throw new Error('The site in ' + settings.rootDir + ' is not encrypted: it has no ' + SITE_SETTINGS_FILE + ' that says "encrypted: true".');
  }
  if (settings.siteUrl === '') {
    throw new Error('The links need the address of the site: set SITE_URL, or pass siteUrl.');
  }
  let address = settings.siteUrl + '/';
  if (page !== undefined) {
    address += encodeURI(page.replace(/^\/+/, ''));
  }
  const links = [];
  for (const recipient of encryption.recipients) {
    links.push({
      name: recipient.name,
      family: recipient.family,
      mail: recipient.mail,
      link: address + '#' + keyOfRecipient(encryption, recipient.mail).toString('base64url'),
    });
  }
  logKeyMonth(settings.logger, encryption);
  return links;
}

/**
 * Command line entry point for the site in the current directory: without
 * arguments it builds the site; with `--links` it prints the invitation link
 * of every recipient of an encrypted site, and with `--links <page>` the links
 * that open that page, and builds nothing. An error is printed once: an error
 * that the generator printed already is not printed again.
 *
 * @param {Array<string>} argv - Command line arguments after the script name.
 * @param {Object<string, (string|undefined)>} environment - Environment variables; `SITE_URL` sets the site URL,
 *   `GENERATOR_SECRET` holds the master secret of an encrypted site.
 * @param {Logger} logger - Where messages go.
 * @returns {number} Exit code: 0 on success, 1 on error.
 */
function runCli(argv, environment, logger) {
  const options = { rootDir: process.cwd(), siteUrl: environment.SITE_URL, environment: environment, logger: logger };
  try {
    if (argv.length === 0) {
      generateSite(options);
    } else if (argv[0] === '--links' && argv.length <= 2) {
      for (const recipient of recipientLinks(options, argv[1])) {
        logger.log(recipient.name + ' ' + recipient.family + ' <' + recipient.mail + '>: ' + recipient.link);
      }
    } else {
      throw new Error(
        'Unknown argument(s) ' + argv.join(' ') + ': run without arguments to build the site, with --links to print ' +
          'the invitation links of the recipients, or with --links <page> to print their links to a page.'
      );
    }
  } catch (error) {
    if (error.printed !== true) {
      logger.error('Error: ' + error.message);
    }
    return 1;
  }
  return 0;
}

if (require.main === module) {
  process.exitCode = runCli(process.argv.slice(2), process.env, console);
}

module.exports = {
  PUBLICATION_STATES: PUBLICATION_STATES,
  PREVIEW_ROBOTS: PREVIEW_ROBOTS,
  draftResult: draftResult,
  markedStates: markedStates,
  noteParseResult: noteParseResult,
  previewPage: previewPage,
  reportPreviews: reportPreviews,
  LOADER_FUNCTIONS: LOADER_FUNCTIONS,
  MIN_IMAGE_HEIGHT: MIN_IMAGE_HEIGHT,
  MIN_IMAGE_WIDTH: MIN_IMAGE_WIDTH,
  absoluteUrl: absoluteUrl,
  addException: addException,
  alarmText: alarmText,
  alternateLinks: alternateLinks,
  articleOutput: articleOutput,
  assertSafeBuildDir: assertSafeBuildDir,
  assertSettingsForSecret: assertSettingsForSecret,
  buildSite: buildSite,
  categoryOfFolder: categoryOfFolder,
  characterCode: characterCode,
  checkLanguages: checkLanguages,
  checkRecipients: checkRecipients,
  checkSections: checkSections,
  checkTemplates: checkTemplates,
  closeList: closeList,
  closeQuote: closeQuote,
  collectArticles: collectArticles,
  collectFootnoteDefinitions: collectFootnoteDefinitions,
  collectMultilingual: collectMultilingual,
  compareArticles: compareArticles,
  compareDatedEntries: compareDatedEntries,
  compareFolders: compareFolders,
  compareGroups: compareGroups,
  compareSections: compareSections,
  completePage: completePage,
  contentPath: contentPath,
  copyDirectory: copyDirectory,
  createFootnotes: createFootnotes,
  dateFolders: dateFolders,
  dateFormatter: dateFormatter,
  dateLocale: dateLocale,
  datedArticleFolders: datedArticleFolders,
  datedPathDate: datedPathDate,
  datedSectionsOfArticles: datedSectionsOfArticles,
  datedSectionsOfPlan: datedSectionsOfPlan,
  daysInMonth: daysInMonth,
  decodeBase64Url: decodeBase64Url,
  decryptData: decryptData,
  decryptReference: decryptReference,
  decryptReferences: decryptReferences,
  displayDate: displayDate,
  emphasis: emphasis,
  encodeBase64Url: encodeBase64Url,
  encryptBuild: encryptBuild,
  encryptData: encryptData,
  encryptDirectory: encryptDirectory,
  encryptedPage: encryptedPage,
  envelopeId: envelopeId,
  escapeHtml: escapeHtml,
  escapeQuotes: escapeQuotes,
  exceptionOf: exceptionOf,
  exifOrientationSegment: exifOrientationSegment,
  fieldOrEmpty: fieldOrEmpty,
  fill: fill,
  fillArticleTemplate: fillArticleTemplate,
  withCopyrightNote: withCopyrightNote,
  withEmDashes: withEmDashes,
  withoutQuoteMarks: withoutQuoteMarks,
  fillDateFields: fillDateFields,
  fillDatedLists: fillDatedLists,
  checkDatedLists: checkDatedLists,
  datedSectionOfPlaceholder: datedSectionOfPlaceholder,
  introOfBody: introOfBody,
  latestPreviewHtml: latestPreviewHtml,
  fillHomeArticle: fillHomeArticle,
  fillLinks: fillLinks,
  fillSectionLists: fillSectionLists,
  fillTexts: fillTexts,
  findJpegOrientation: findJpegOrientation,
  findLeftoverPlaceholders: findLeftoverPlaceholders,
  findMetadataStripper: findMetadataStripper,
  finishMultilingualPage: finishMultilingualPage,
  finishPage: finishPage,
  footnoteReferenceId: footnoteReferenceId,
  generateCategoriesHtml: generateCategoriesHtml,
  generateMultilingualSite: generateMultilingualSite,
  generateSite: generateSite,
  getImageDimensions: getImageDimensions,
  getImageSize: getImageSize,
  getJpegInfo: getJpegInfo,
  groupSortKey: groupSortKey,
  hasSectionFolder: hasSectionFolder,
  holdsArticleFolder: holdsArticleFolder,
  holdsMarkdown: holdsMarkdown,
  inline: inline,
  insertAfterHeadStart: insertAfterHeadStart,
  insertBeforeBodyEnd: insertBeforeBodyEnd,
  isCalendarDate: isCalendarDate,
  isDraft: isDraft,
  isExternalUrl: isExternalUrl,
  isJpegMetadataSegment: isJpegMetadataSegment,
  isLeapYear: isLeapYear,
  isPng: isPng,
  isStandaloneJpegMarker: isStandaloneJpegMarker,
  isStartOfFrameMarker: isStartOfFrameMarker,
  keptKey: keptKey,
  keyFromLink: keyFromLink,
  keyInFragment: keyInFragment,
  languageDir: languageDir,
  languageFolders: languageFolders,
  languageLabel: languageLabel,
  languageRedirectScript: languageRedirectScript,
  languageSwitch: languageSwitch,
  listingPageOfArticle: listingPageOfArticle,
  listingPagesOfTemplates: listingPagesOfTemplates,
  loadEncryptedPage: loadEncryptedPage,
  loadTemplates: loadTemplates,
  loadTexts: loadTexts,
  loaderScript: loaderScript,
  markdownToHtml: markdownToHtml,
  multilingualTableOfContents: multilingualTableOfContents,
  noFootnotes: noFootnotes,
  normalizeNewlines: normalizeNewlines,
  notFoundPage: notFoundPage,
  openEnvelope: openEnvelope,
  orderValue: orderValue,
  parseArticleSource: parseArticleSource,
  parseFrontmatter: parseFrontmatter,
  parseLanguageFileName: parseLanguageFileName,
  parseMarkdown: parseMarkdown,
  parseOrder: parseOrder,
  parseSectionList: parseSectionList,
  parseSiteSettings: parseSiteSettings,
  parseTranslationSource: parseTranslationSource,
  parseUpdated: parseUpdated,
  planMultilingual: planMultilingual,
  prepareBuildDirectory: prepareBuildDirectory,
  readArticle: readArticle,
  readEncryption: readEncryption,
  readExifOrientation: readExifOrientation,
  readJpegLayout: readJpegLayout,
  readPageFolders: readPageFolders,
  readPublicPages: readPublicPages,
  readUInt16: readUInt16,
  readUInt32: readUInt32,
  recipientKey: recipientKey,
  monthlyRecipientKey: monthlyRecipientKey,
  buildMonth: buildMonth,
  keyMonth: keyMonth,
  recipientLinks: recipientLinks,
  recipientPage: recipientPage,
  recipientTemplateName: recipientTemplateName,
  referenceFootnote: referenceFootnote,
  relativeUrl: relativeUrl,
  reloadForKey: reloadForKey,
  renderArticle: renderArticle,
  renderBlocks: renderBlocks,
  renderFootnotes: renderFootnotes,
  renderImage: renderImage,
  renderIndex: renderIndex,
  renderMarkdown: renderMarkdown,
  renderTemplatePage: renderTemplatePage,
  replaceReference: replaceReference,
  reportBuild: reportBuild,
  reportCollection: reportCollection,
  reportLeftovers: reportLeftovers,
  resolveOptions: resolveOptions,
  rootOf: rootOf,
  runCli: runCli,
  sealForRecipients: sealForRecipients,
  sectionArticlesOfPages: sectionArticlesOfPages,
  sectionCategory: sectionCategory,
  sectionFolderOfFile: sectionFolderOfFile,
  sectionFolders: sectionFolders,
  sectionListError: sectionListError,
  sectionListHtml: sectionListHtml,
  sectionSortKey: sectionSortKey,
  sectionText: sectionText,
  setRecipientField: setRecipientField,
  settingsError: settingsError,
  settingsValue: settingsValue,
  shortMonthName: shortMonthName,
  siteLanguage: siteLanguage,
  smallestOrder: smallestOrder,
  socialImage: socialImage,
  stripJpegMetadata: stripJpegMetadata,
  stripPngMetadata: stripPngMetadata,
  styleSheetLoaded: styleSheetLoaded,
  styleSheetsLoaded: styleSheetsLoaded,
  templatePageNames: templatePageNames,
  toPosix: toPosix,
};
