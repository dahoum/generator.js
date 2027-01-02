# Static Site Generator

This is my static site generator: plain Node.js, no dependencies.

## Usage

```js
const { generateSite } = require('generator.js');

generateSite({
  rootDir: __dirname,
  siteUrl: 'https://example.com', // needed for absolute og:image / og:url
});
```

Options (all optional):

| Option | Default | |
|---|---|---|
| `rootDir` | current directory | |
| `contentDir` | `<rootDir>/content` | Markdown articles |
| `templatesDir` | `<rootDir>/templates` | `index.html`, `article.html`, `style.css` (required), `footer.html`, and every other `.html` as a page of its own (see [Template pages](#template-pages)); the folders `images/`, `icons/` and `fonts/` are copied to the build directory |
| `buildDir` | `<rootDir>/public` | **Deleted and rebuilt on every run.** Must not contain the sources. |
| `siteUrl` | – | Base URL. Without it, social-media tags get relative URLs and a warning is printed. |
| `stripImageMetadata` | `true` | Removes EXIF (incl. GPS), XMP, IPTC, comments and PNG text chunks from published images. Pixels, ICC colour profiles and the photo's orientation are kept. Source files are not modified. |
| `defaultLang` | `en` | Value of `{{lang}}` when an article has no `lang:`. |
| `logger` | `console` | Object with `log`, `warn` and `error` functions that receives all messages. |
| `homeDir` | your home directory | Never accepted as build directory (exists so tests can check this safely). |
| `environment` | `process.env` | Environment variables; the master secret of an encrypted site is read from `GENERATOR_SECRET` (exists so tests can pass a secret). |
| `terminal` | whether the standard error stream is a terminal | Whether error messages go to a terminal, which shows an alarm in red (exists so tests can check both). |

It can also be run directly: `SITE_URL=https://example.com node node_modules/generator.js/generator.js`.
With `--links` (or `--links <page>`), it builds nothing and prints the links of the recipients of an encrypted site (see [Encrypted sites](#encrypted-sites)).

## Content

`content/<section>/<slug>/<anything>.md` is published as `public/<section>/<slug>.html`.
Images go in `content/<section>/<slug>/images/`, PDFs in `.../pdfs/`; both folders are published, and images in them are stripped of metadata.

Frontmatter:

```
---
draft:  
preview:  
publish: true  
category: Renewable Energy   # default: the section folder (see below)
title: The Grid              # required
authors: Jane Doe
image: images/1.jpeg         # hero image and og:image
card: images/card.png        # image of the link previews instead of image: (see below)
caption: Caption of the image, its alt text and og:description
background: true              # the title stands on a background of its own (see below)
c: © Jane Doe                # copyright note, at the end of the article
lang: de                     # default: defaultLang
order: 1                     # position in the table of contents (lowest first); otherwise sorted by folder name
toc: false                   # hide from the table of contents
updated: 2026-12-08          # the day the article was last corrected, yyyy-mm-dd (see Dated content)
---
```

The first three lines choose the publication state of the article (see [Draft, preview, publish](#draft-preview-publish)).
Each of them ends in two spaces, so that GitHub shows the three lines one under the other.

`caption:` is the caption of the image, below it in `<p class="article-caption">`, and also its `alt` text and the
description of the page for link previews (`og:description`). The field was named `explanation:` before version
1.14.0: an article that still has `explanation:` stops the build with an error that names the file and says to write
`caption:` instead.

`background: true` puts the title on a background of its own, for a title image on which the title is hard to read.
The template says where: `{{background}}` in `article.html` becomes the CSS class `title-background`, for example in
`<header class="article-hero-wrapper {{background}}">`, and the site's CSS draws the background. Without the field, or
with any other value, `{{background}}` is empty. (Since version 2.3.0.)

`c:` is the copyright note of the article, for example of its title image. The article ends with it, after the
last element of the body (the last paragraph, list, heading or quote, and the footnotes if there are any), in
`<p class="article-copyright">`. The note is plain text: no Markdown and no links; `&`, `<`, `>` and `"` are escaped,
and characters such as `©` are kept as they are. The space between the body and the note is the site's CSS
(`.article-copyright`). An article without `c:`, or with an empty `c:`, has no note. A section file does not show
`c:`. (Since version 2.1.0.)

`card:` is the image that link previews show (`og:image` and `twitter:image`, with `og:image:width` and
`og:image:height`) in place of `image:`, for example the hero image with the title on it, made for Facebook and
LinkedIn (1200x630 px). The page itself still shows `image:`. Without `card:`, the previews show `image:`; an
article with neither has no image tags. The card goes in the `images/` folder of the article like every image, and
the build warns when it is smaller than 1200x627 px or cannot be read. (Since version 1.15.0.)

The category is the heading of the article in the table of contents. An article
without `category:` takes its section, the first folder below `content/`, as its
category: the words of the folder name, written with a capital first letter each and
a space between them (`-` and `_` separate the words), so `capabilities` is
`Capabilities` and `renewable-energy` is `Renewable Energy`. A `category:` in the
frontmatter overrides the section, also for a single article of a section. A
Markdown file directly in `content/`, which has no section, still needs a `category:`.
The folder `home` gives the category `Home` (see below). A multilingual site has no
categories: its sections have name files.

### Two-level content: pages and sections

Content may have two levels, a page and its sections:
`content/<page>/<section>/<article>/<file>.md`. The page is the first folder
below `content/`, the section the folder below it.

```
content/capabilities/portal/flowchart-animation/README.md   →   public/capabilities/portal/flowchart-animation.html
content/capabilities/portal/flowchart-animation/images/     →   public/capabilities/portal/flowchart-animation/images/
content/capabilities/portal/flowchart-animation/pdfs/       →   public/capabilities/portal/flowchart-animation/pdfs/
```

- One-level content (`content/<section>/<article>/<file>.md`) works exactly as
  before. generator.js tells the two apart by what a folder holds. Below a page
  folder, a folder that holds a Markdown file is an **article folder**; a folder that
  holds no Markdown file but holds an article folder is a **section folder**; a
  folder of exactly four digits is a year of dated content (see below), and is neither.
  A folder that is none of these (images only, or empty) is ignored. A section folder
  has no Markdown file of its own: a note in it makes it an article folder.
- The address of a page is the path below `content/`, as for every article:
  `<page>/<section>/<article>.html`. Its `images/` and `pdfs/` are published
  next to it, `<page>/<section>/<article>/images/`, and the links in the text
  (`![caption](images/…)`, `[paper](pdfs/…)`) work as for every article.
- The section folder is the default category of the article, written as words with
  capitals (`controller-logs` is `Controller Logs`), unless `category:` in the
  frontmatter says otherwise. The page folder is not part of the category.
- `{{sections:<page>/<section>,<section>,…}}` in a template lists the sections
  (see [The list of sections](#the-list-of-sections)). A section folder that no
  template names, a section that a template names without a folder, and a page that a
  list names and that holds article folders and section folders both, stop the build
  with an error before the build directory is touched.
- Two-level content is for single-language sites. A multilingual site refuses it with
  an error (see [Multilingual sites](#multilingual-sites)), so there is no
  `{{link:page/section/article}}`: a template links to a page of a two-level article
  with `{{root}}capabilities/portal/flowchart-animation.html`, and the list below links
  the articles for you.
- `{{back}}` in `article.html` links an article back to the template page whose list names its section:
  `capabilities/portal/flowchart-animation.html` gets `../../capabilities.html` (see [The Back link](#the-back-link)).
- On an encrypted site, the pages and the files of two-level articles are encrypted like every other.
- Dated content stands directly under the page (`content/<page>/<yyyy>/<mm>/<dd>/…`),
  also beside sections. A section holds undated content only.

### Dated content

Content is dated or undated, in one structure. Undated content is as above:
`content/<section>/<article>/<file>.md`. Dated content has the date in the path:

```
content/<section>/<yyyy>/<mm>/<dd>/<article>/<file>.md
content/updates/2026/12/06/weekly-update/README.md   →   public/updates/2026/12/06/weekly-update.html
```

- A folder of exactly four digits directly under a section starts a date; the
  month and the day are folders of two digits, and an article folder follows.
  The date comes from the path only, and the section is the category (as for every
  article without `category:`).
- The date must be a real date of the calendar (`2026/02/30` is not). A path
  that does not fit the structure, or a date that does not exist, stops the build
  with an error that names the path, for example
  `Dated content: content/updates/2026/02/30/ is not a calendar date.`
- A dated article is published under the same path below the section, so two
  dated articles of the same name on different days never clash. Its `images/`
  and `pdfs/` work as for undated articles (in a multilingual site they are published
  under `/media/<section>/<yyyy>/<mm>/<dd>/<article>/`).
- Language handling is the one of the layout: in a single-language site any
  `.md` file of the article folder is published (for example `README.md`); in a
  multilingual site `<lang>-<slug>.md` per language, a file without a language prefix is a note.
  `{{link:section/yyyy/mm/dd/article}}` links to a dated article.
- Dated articles are listed in `{{categories}}` like every other article
  (`toc: false` hides one).
- `{{back}}` in `article.html` links a dated article back to the template page that holds `{{dated:<section>}}`,
  `{{dated:<section>:older}}` or `{{latest:<section>}}` of its section: `updates/2026/12/10/daily-update.html` gets
  `../../../../home.html` (see [The Back link](#the-back-link)). Dated content directly under a page belongs to the
  section of the page.
- The frontmatter field `updated: yyyy-mm-dd` works on every article, dated or
  undated: the day it was last corrected, written by hand. A value that is no
  real date written that way stops the build and names the file.

An article with the category `Home`, from `category: Home` or from the folder `home`, fills `{{homeTitle}}`, `{{homeImage}}` and
`{{homeParagraph1}}` … `{{homeParagraph4}}` in `index.html`.

### Draft, preview, publish

Every article carries its publication state in its frontmatter, in three lines, one under the other and in this order;
only the chosen one says `true`, the other two stand empty:

```
draft:  
preview:  
publish: true  
```

Each line ends in two spaces, so that GitHub shows the three lines one under the other and not as one line; the
generator reads a line with the two spaces, and an empty value is no state, as if the line were not there.

- `draft: true`: the article is not built at all.
- `preview: true`: the page is built at its normal address, and whoever knows the address can open it, but nothing
  names it: not the table of contents (`{{categories}}`), not a list of sections (`{{sections:…}}`), not a list of
  dated articles (`{{dated:…}}`), not the newest dated article (`{{latest:…}}`), not the home page, not a
  `{{link:…}}` (it stays unfilled, and the build warns, as for a missing translation), not the language switch and not the alternate links of a published translation. The page carries
  `<meta name="robots" content="noindex, nofollow">` right after `<head>`, so that search engines neither index it nor
  follow its links. At the end of every build, the generator prints the address of every preview page, one per line:

  ```
  2 preview page(s), listed nowhere and not indexed:
  https://example.com/renewable-energy/the-grid.html
  https://example.com/english/renewable-energy/storage.html
  ```

- `publish: true`: the article is published with everything: the lists, the home page, the link previews and the
  search engines.

An article without any of the three is a draft, and is not built: an article is published only when it says so. The
build warns about it and names the file. An article is published only when `publish: true` stands alone; when an
article says `true` more than once, the least public state counts: `draft: true` wins over `preview: true`, which wins
over `publish: true`. So an article with all three `true` is a draft, and one with `preview: true` and `publish: true`
is a preview. The build warns about every such article and names the file. Only `true` sets a state: `yes`, `True` or
any other value is the same as an empty one. (Since version 2.0.0: before, an article without `draft: true` was
published.)

The state is a field of articles only:

- The home article (`category: Home` or the folder `home`, and `home: true` in a multilingual site) carries a state too.
  A home article with `preview: true` does not fill the home page. In a single-language site it is built at its own
  address, as every preview; in a multilingual site a home article has no page of its own, so the build skips it and
  warns, and the home page of that language is built without it.
- The section name files of a multilingual site (`de-erneuerbare-energie.md`) are not articles and need no state: a
  section is shown when it has a published article in the language of the page.
- A Markdown file without a language prefix in a multilingual site is a note, and is skipped as before.
- Template pages (see [Template pages](#template-pages)) are no articles, and are built as before.
- On an encrypted site, a preview page is encrypted like every other page; the visible page around it carries
  `noindex` as every encrypted page does, and the encrypted page inside carries the robots line of the preview.

The generator writes no sitemap and no feed; a site that adds one takes the published articles, `articles` of the
result of `generateSite` without those with `preview: true`. The result also holds `previews`, the addresses of the
preview pages.

## Templates

| Placeholder | |
|---|---|
| `{{background}}` | the CSS class `title-background` for an article with `background: true`, otherwise empty |
| `{{title}}`, `{{authors}}`, `{{caption}}`, `{{image}}`, `{{content}}` | article fields; `{{content}}` ends with the copyright note of `c:`, if any (template lines for empty optional fields are removed: `<p class="article-caption">{{caption}}</p>` and the `og:description` and `twitter:description` lines when there is no `caption:`). An `article.html` that still uses `{{explanation}}`, the name before version 1.14.0, stops the build |
| `{{date}}`, `{{dateIso}}` | the date of a dated article: as text in the language of the page (`6 December 2026`, German `6. Dezember 2026`, written by `Intl.DateTimeFormat`), and as `2026-12-06` for `<time datetime>` |
| `{{updated}}`, `{{updatedIso}}` | the same for the `updated:` date |
| `{{dated:section}}` | the list of the dated articles of a section (see below); in every template that is built with the page: `index.html`, `article.html` and the template pages, not in `footer.html` |
| `{{dated:section:older}}` | the same list without the newest article (see [The newest dated article](#the-newest-dated-article)) |
| `{{latest:section}}` | the newest dated article of a section as a preview that links to it (see [The newest dated article](#the-newest-dated-article)); in the same templates as `{{dated:section}}` |
| `{{sections:page/section,section,…}}` | the list of the undated articles of the named sections of a page, in that order, each with a heading (see [The list of sections](#the-list-of-sections)); in `index.html`, `article.html` and the template pages, not in `footer.html` |
| `{{ogImage}}`, `{{ogImageWidth}}`, `{{ogImageHeight}}`, `{{ogUrl}}` | social-media tags: the `card:` of the article, or its `image:` (lines removed when it has neither) |
| `{{lang}}` | article language |
| `{{logoHref}}` | link to the home page |
| `{{back}}` | link to the page that lists the article: the page of its `{{sections:…}}` list, or of the `{{dated:…}}` or `{{latest:…}}` of its section, otherwise the home page (see [The Back link](#the-back-link)); in `article.html` only |
| `{{categories}}` | table of contents (`index.html` and the template pages) |
| `{{footer}}` | contents of `templates/footer.html` |
| `{{root}}` | relative path from the page to the site root (`""`, `"../"`, …), usable in templates and the footer |

A template line that holds `{{date}}` or `{{dateIso}}` is removed when the article has no date,
and a line with `{{updated}}` or `{{updatedIso}}` when it has no `updated:`, like the lines of the other optional
fields; so an undated article simply shows no date line, and there is no error. Write them on a line of their own:

```html
<time class="article-date" datetime="{{dateIso}}">{{date}}</time>
<time class="article-updated" datetime="{{updatedIso}}">Corrected {{updated}}</time>
```

Placeholders left unfilled in the output are reported as warnings.

### The list of dated articles

`{{dated:updates}}` is replaced by the dated articles of the section folder `updates`, newest first (the
same day by file name), as the `<li>` elements for a `<ul>` of the template, with a heading `<li>` for
every year, and a link relative to the page. In a multilingual site the list holds the pages of the
language of the page, with its month names; in a single-language site the language of the
page (`defaultLang`, or the `lang:` of the article):

```html
<ul class="home-updates-list">
{{dated:updates}}
</ul>
```

becomes

```html
<ul class="home-updates-list">
<li class="home-updates-year">2026</li>
<li class="home-update"><time class="home-update-date" datetime="2026-12-06"><span class="home-update-month">Dec</span><span class="home-update-day">6</span></time><a class="home-update-name" href="updates/2026/12/06/weekly-update.html">Weekly Update</a></li>
<li class="home-updates-year">2025</li>
<li class="home-update">…</li>
</ul>
```

- The month is the short month name of the language (`Dec`, German `Dez`), the day has no leading zero.
  September has three letters: `Intl.DateTimeFormat` writes `Sept` in British English, and
  `sept` or `sept.` in French, Spanish, Romanian, Latvian and Estonian; these become `Sep`
  and `sep`, so that every date box has the same width. Any other name stays as
  `Intl.DateTimeFormat` writes it (German `Sep`, Dutch `sep`, Italian `set`, Hungarian `szept.`).
- A section without dated articles gives an empty list.
- The list expects dated content: when the section holds a published undated article, the build stops
  with `The list updates expects dated content; content/updates/hardware/ is undated.` A name that is no
  section folder of the content directory stops it too. Drafts, previews, notes and files that are not published do not count.

### The newest dated article

`{{latest:updates}}` is replaced by the newest dated article of the section folder `updates`, as a preview that
links to the article: the date box and the title, the image, and the first paragraph. For a home page that shows
the newest update on top as a focus, and the older ones below:

```html
{{latest:updates}}
<ul class="home-updates-list">
{{dated:updates:older}}
</ul>
```

becomes

```html
<a class="update-preview" href="updates/2026/12/06/weekly-update.html">
<span class="home-update update-preview-header"><time class="home-update-date" datetime="2026-12-06"><span class="home-update-month">Dec</span><span class="home-update-day">6</span></time><span class="home-update-name update-preview-name">Weekly Update</span></span>
<img class="update-preview-image" src="updates/2026/12/06/weekly-update/images/p.jpg" alt="A PLCnext controller">
<span class="update-preview-intro">This week we shipped the new release.&nbsp;<span class="update-preview-more">&rarr;</span></span>
</a>
<ul class="home-updates-list">
<li class="home-updates-year">2026</li>
<li class="home-update">…</li>
</ul>
```

- The date box is written as in `{{dated:section}}`: the short month name of the language of the page, the day
  without a leading zero, and September with three letters. The title is written as in the list.
- The newest article is the first of the list: the newest date, and on the same day the first file name.
- The image is the `image:` of the article, with the path as the article publishes it, relative to the page.
  The `alt` text is the `caption:` of the article, or its title when it has none. An article without `image:`
  has no `<img>` line.
- The intro is the first paragraph of the article as plain text, written HTML-safe: a line of text, as the page
  shows it (so not a heading, a list item, a line with only an image, or a footnote definition). A line of a quote
  counts too, and shows without its `>`. Emphasis, links, code marks, footnote references and HTML tags are removed,
  and the text of a link stays. After the text come `&nbsp;` and
  `<span class="update-preview-more">&rarr;</span>`; an article without a paragraph has the arrow only.
- `{{dated:section}}` keeps listing every dated article, the newest too, so a template that does not use
  `{{latest:section}}` does not change. `{{dated:section:older}}` is the same list without the newest article, with
  its year heading where the list starts; it is empty for a section with one article. The two go together
  with `{{latest:section}}`: the newest on top, the older ones below, none twice.
- A section without dated articles gives an empty string, and an empty list for `:older`.
- In a multilingual site the preview is the newest article that exists in the language of the page, with its
  own title, image, `caption:`, intro and month names, and a link to the page of that language. An article that
  exists in one language only is never shown on the page of another language. A language without dated articles
  in the section gets an empty string. `{{dated:section:older}}` leaves out the same article.
- It is filled in the same templates as `{{dated:section}}`: `index.html`, `article.html` and the template pages, not in
  `footer.html`.
- The errors are those of the list. The check runs before the build directory is touched, and names the template:
  `The list news expects dated content; content/news/ is not a section of the site. It is named in templates/index.html.`
  A name that is no section folder, a section that holds a published undated article, and a name with an
  ending that no section has (`{{latest:updates:older}}`) stop the build. Drafts, previews, notes and files that are not
  published do not count.

### The list of sections

`{{sections:capabilities/portal,batteries,controller-logs}}` is replaced by the
sections `portal`, `batteries` and `controller-logs` of the page folder
`content/capabilities/`, exactly these and in this order, each with a heading
and then its undated articles, as the `<li>` elements for a `<ul>` of the template
(the same way as `{{dated:section}}`), with links relative to the page:

```html
<ul class="capabilities-list">
{{sections:capabilities/portal,batteries}}
</ul>
```

becomes

```html
<ul class="capabilities-list">
<li class="capability-section" id="portal">Portal</li>
<li class="capability-article"><a href="capabilities/portal/login.html">Login</a></li>
<li class="capability-article"><a href="capabilities/portal/flowchart-animation.html">Flowchart Animation</a></li>
<li class="capability-section" id="batteries">Batteries</li>
<li class="capability-article"><a href="capabilities/batteries/storage.html">Storage</a></li>
</ul>
```

- The heading `<li class="capability-section" id="<section>">` has the folder name as
  `id` (a card can link to `#portal`) and the words of the folder name, with capitals,
  as its text. The articles are `<li class="capability-article">` with a link.
- The first item is the page and its first section, separated by `/`; every further
  item is a section of the same page. Spaces around the items are ignored. A list that
  is not written like this, or that names a section twice, stops the build.
- The articles of a section are in the order of `order:` of their frontmatter (lowest
  first), then by folder name. Drafts, previews, notes and articles with `toc: false` are left
  out. A section without a published article has its heading and nothing under it.
- Which templates: `index.html`, `article.html` and the template pages are read for
  lists, and the lists work in all of them. The error names the template. A list
  in `footer.html` is not filled (the build warns about it, as for any placeholder left over).
  A list that stands in the text of an article and that no template names is left
  as written, and reported as an unfilled placeholder.
- The template says which sections it wants, and the build enforces it before it
  touches the build directory: `Two-level content: content/capabilities/batteries/ is a
  section folder, and no template names it in a {{sections:capabilities/batteries}} list.`,
  `{{sections:capabilities/portal,ghost}} in templates/capabilities.html names the section
  ghost, but content/capabilities/ghost/ is not a section folder (a folder that holds article
  folders).`, and `Two-level content: content/capabilities/ holds article folders
  (content/capabilities/overview/) and section folders (content/capabilities/batteries/).
  A page that a {{sections:…}} list names holds section folders only.`

### The Back link

`{{back}}` in `article.html` is the address, relative to the article page, of the page that lists the article:

```html
<a class="article-back" href="{{back}}">&larr; Back</a>
```

- A two-level article (`content/<page>/<section>/<article>/`) leads back to the page whose
  `{{sections:…}}` list names `<page>/<section>`: `capabilities/portal/flowchart-animation.html` gets
  `../../capabilities.html`.
- A dated article (`content/<section>/<yyyy>/<mm>/<dd>/<article>/`, also dated content directly under a page) leads
  back to the page that holds `{{dated:<section>}}`, `{{dated:<section>:older}}` or `{{latest:<section>}}`:
  `updates/2026/12/10/daily-update.html` gets `../../../../home.html`.
- Every other article, a dated article whose section no page lists, and every article of a multilingual site lead
  back to the home page: the same address as `{{logoHref}}` on that page.
- The pages that list are `index.html` and the template pages; a list in `article.html` itself makes no page. Two
  pages may name the same section (the build allows it); then `index.html` comes first, and otherwise the first
  template page by file name.
- `{{back}}` is filled in article pages only, like `{{title}}`. In `index.html`, in the template pages, in
  `footer.html` and in the text of an article it stays as written, and the build warns about it as an unfilled
  placeholder.
- A preview (see [Draft, preview, publish](#draft-preview-publish)) is in no list; its Back link leads to the page that lists
  its section.
- An article template without `{{back}}` builds every page as before.
- On an encrypted site the Back link is a link to a page (`.html`): the loader leaves it as it is.

### Template pages

Every `.html` file of `templates/` is built as a page at the top of the site, in
addition to `index.html`: `templates/capabilities.html` becomes
`capabilities.html`, next to `index.html`. They are the pages that are not
articles, such as the `home.html`, `capabilities.html` and `controller.html` of an
encrypted site. These templates are not built as pages:

- `index.html`, which is the home page, with its own placeholders (`{{homeTitle}}`, `{{homeImage}}`, `{{homeParagraph1}}` … `{{homeParagraph4}}`, and
  in a multilingual site `{{languageRedirect}}`);
- `article.html`, which is filled once per article, and `footer.html`, which goes into every page;
- the template named `recipient` in `generator.yaml` (`welcome.html` in the example
  below), which is filled once per recipient (also when the site is built plain);
- files in folders of `templates/` (`images/`, `icons/`, `fonts/`, `texts/`), and files that do not end in `.html`.

A template page gets the placeholders of the home page that make sense on every page:
`{{root}}`, `{{lang}}`, `{{logoHref}}` (the link to `index.html`), `{{footer}}`,
`{{categories}}` (the table of contents), `{{dated:section}}`, `{{latest:section}}`, and, in a multilingual
site, `{{text.key}}`, `{{link:section/article}}`, `{{languageSwitch}}`,
`{{alternateLinks}}` and `{{languageRedirect}}` (empty: only the home page redirects).
It gets no article fields (`{{title}}`, `{{content}}`, `{{back}}`, …) and no home article fields
(`{{homeTitle}}` and the others). A placeholder that stays unfilled is a warning that
names the page.

In a single-language site, the page has the language `defaultLang`. In a multilingual
site, the page is built once per language, at the top of the folder of each language
(`capabilities.html` and `english/capabilities.html`), with its texts, and the language
switch leads from one to the other. The multilingual site writes `404.html` itself, so a
template of that name stops the build with an error, before the build directory is touched;
rename the template.

Template pages work with two-level content: `{{sections:…}}` is filled in them (see
[The list of sections](#the-list-of-sections)).

On an encrypted site (see below) the template pages are encrypted like every other page,
unless `generator.yaml` names one as an exception. The log of the build counts them
(`Generated 2 page(s) from templates`).

## Markdown

Supported: `#`–`######` headings, `-`/`*` and `1.` lists, `_em_`/`*em*`,
`__strong__`/`**strong**`, `` `code` ``, `[links](url)` (`pdfs/…` links are
resolved), bare `https://` URLs, `![caption](images/…)` on its own line (the caption is shown below the image in
`<p class="article-caption">`), `>` quotes, and inline HTML. Every non-empty line is its own paragraph.

### Em dashes

Two hyphens that stand alone between words are an em dash: `Star Wars -- in a world` becomes `Star Wars — in a world`,
with the spaces as typed. (Since version 2.6.0.)

- The two hyphens stand alone when a space, or the beginning or the end of the line, is on each side of them.
  `word--word` and `--all` stay as written, and so do two hyphens before an option (`npm test -- --all`).
- The rule holds for the whole text of an article and of a section file, and for `title:`, `authors:`, `caption:`, `c:`
  and `category:` in the frontmatter, so a title is the same on its page, in `<title>`, in the link previews and in every
  list. The addresses of the pages come from the folders and the file names, and do not change. Templates and the texts
  of `templates/texts/` stay as written.
- These stay as written: code between `` ` `` or between lines of ```` ``` ````, `<pre>`, `<code>`, `<script>` and
  `<style>`, HTML comments, HTML tags with their attributes, link targets, three or more hyphens, and lines without a
  word (`---`, `| -- | -- |`).
- A backslash keeps the two hyphens: `one \-- two` shows `one -- two`.

### Drop caps

A paragraph whose first letter stands in two underscores begins with a drop cap, a large first letter:

```
__W__hile some are still asleep, …
```

becomes

```html
<p class="drop-cap">While some are still asleep, …</p>
```

The site's CSS draws the letter, with `.drop-cap::first-letter`. The underscores count for a drop cap only around one
single letter at the beginning of a paragraph, also in a quote; `__two words__` is bold, as everywhere. The home page
fields and `{{latest:…}}` show the letter as plain text. (Since version 2.4.0.)

### Quotes

Consecutive lines that begin with `>` are one quote, a `<blockquote>`. (Since version 2.2.0: before, such a line was
a paragraph with a visible `>`.)

```
> First line
>
> Second line with **bold**
```

becomes

```html
<blockquote>
<p>First line</p>
<p>Second line with <strong>bold</strong></p>
</blockquote>
```

- `> text`, `>text` and spaces before the `>` are the same. A quote consists of blocks, for example its text and its
  source. The lines of a block follow each other directly and are one paragraph, with a `<br>` between the lines; a
  line with `>` alone is the distance between two blocks, and does not end the quote. The distance is the site's CSS
  (`blockquote p + p`). Two spaces at the end of a line show the same lines on GitHub. (Since version 2.5.0: before,
  every quoted line was a paragraph of its own.)
- An empty line, or a line without `>`, ends the quote: two quotes with an empty line between them are two
  `<blockquote>`.
- The text of a quote is Markdown like the text of the article: emphasis, code, links, footnotes, headings, lists and
  images work in it. `> > text` is a quote in the quote.
- A quote without text (only `>`) leaves nothing on the page.
- `>` is a quote only at the beginning of a line; anywhere else, also after the `-` of a list item, it stays as
  written. A line that is to begin with the character itself is written `&gt; text`.
- The `<blockquote>` has no class and no style: the site styles `blockquote` in its own CSS.
- Home page paragraphs and section introductions are plain paragraphs: they show the text of a quote without the `>`.

### Footnotes

Footnotes follow GitHub's syntax: a reference `[^name]` in the text, and a
definition `[^name]: text` on a line of its own, anywhere in the article
(usually at the end). Names are made of letters, digits, `_` and `-`.

```
Brooks counted these lines.[^brooks]

[^brooks]: Frederick P. Brooks Jr., *The Mythical Man-Month*, 1975.
```

- Each reference becomes a superscript link,
  `<sup><a href="#fn-brooks" id="fnref-brooks" class="footnote-ref">1</a></sup>`.
  Footnotes are numbered in the order of their first reference; repeated
  references keep the number and get the ids `fnref-brooks.2`, `fnref-brooks.3` …
- The definitions are collected at the end of the article, in the same order:
  `<section class="footnotes" role="doc-endnotes">`, an `<hr>` and an `<ol>` of
  `<li id="fn-brooks">`, each with a back link (`class="footnote-backref"`, an
  arrow ↩) to every reference. There is no visible heading, so no text is needed per language.
- A definition is one line and may contain inline Markdown (links, emphasis,
  code) and references to other footnotes. When a name is defined twice, the first definition counts.
- A reference without definition stays as written; a definition without
  reference is left out. An article without references has no footnotes section.
- Footnotes work in the article body only, its quotes included: home page paragraphs and section
  introductions leave the syntax as text, and image captions cannot contain `]`.

## Multilingual sites

Pass two or more `languages` to switch to the multilingual layout. The first
language is published at the top level, every other one in its own folder:

```js
generateSite({
  rootDir: __dirname,
  siteUrl: 'https://example.com',
  languages: [
    { code: 'de', path: '' },          // German at /
    { code: 'en', path: 'english' },   // English at /english/
  ],
});
```

Content: a section folder holds one small file per language with the
section's name; every article folder holds one file per language. The file
name gives the language and the address; the folder pairs the translations.

```
content/
  renewable-energy/
    de-erneuerbare-energie.md     ---  title: Erneuerbare Energie  ---  (optional introduction below)
    en-renewable-energy.md        ---  title: Renewable Energy  ---
    the-grid/
      de-das-netz.md              → /erneuerbare-energie/das-netz.html
      en-the-grid.md              → /english/renewable-energy/the-grid.html
                                    (each with draft:, preview: and publish: in its frontmatter)
      images/  pdfs/              → /media/renewable-energy/the-grid/… (shared)
  home/start/
    de-start.md  en-start.md      home: true → fills the home page of that language
```

- Article frontmatter: `draft`, `preview` and `publish` (see [Draft, preview, publish](#draft-preview-publish)),
  `title` (required), `authors`, `image`, `card`, `caption`, `c`,
  `order`, `toc`, and `home: true` for the home page article. No `category`
  (the sections give the headings).
- Section files: `title` (required) and `order`. Text below the frontmatter is
  the section's introduction: on the home page it appears between the section
  heading and the article links, one `<p class="section-text">` per paragraph.
- Markdown files without a language prefix (for example notes) are skipped with a warning.
- Two-level content (`content/<page>/<section>/<article>/`, see [Two-level content](#two-level-content-pages-and-sections)) is not
  available in a multilingual site: a section folder stops the build with
  `Two-level sections are not available in a multilingual site: content/…/ is a section folder.`,
  and a template cannot name a section with `{{sections:…}}`, since the site has none.
- An article that exists in only one language simply has no page in the other.
- `404.html` forwards unknown addresses to the home page of their language.

Additional placeholders:

| Placeholder | |
|---|---|
| `{{languageSwitch}}` | `<nav class="language-switch">` with links to the other translations of the page, labelled with `languageName` from the texts file (or the code), no separators (empty without translation) |
| `{{alternateLinks}}` | `<link rel="alternate" hreflang>` tags for search engines (put it in `<head>`) |
| `{{languageRedirect}}` | on the first language's home page: a script that sends visitors arriving from elsewhere to their language (put it in `<head>` of `index.html`) |
| `{{text.key}}` | text from `templates/texts/<code>.json`, for example `{"imprint": "Impressum"}` |
| `{{link:section/article}}` | link to that article (content folders) in the page's language |

## Encrypted sites

A site can be published encrypted: its pages, images and PDFs can be read
only through the personal link of a recipient. The site says so in
`generator.yaml`, in its root directory (`rootDir`); `generator.yaml.example` in this repository is a copy to start from:

```yaml
encrypted: true
exceptions:
  index.html: public
  welcome.html: recipient
recipients:
  - name: Ivor
    family: Jüchtern
    mail: ij@ivorjuechtern.de
```

- Without `generator.yaml` (and without `GENERATOR_SECRET`, see below), or
  with `encrypted: false`, the site is built plain, byte for byte as before.
  The file must say `encrypted: true` or `encrypted: false`.
- `recipients:` lists the people who may read the site. Each recipient has a
  `name` (the first name), a `family` name and a `mail` address, all three
  required. No name, family name or mail address appears unencrypted anywhere
  in the published site.
- `exceptions:` names templates of `templates/` that are not encrypted with
  the content key of the site. Every page it does not name is encrypted, the
  template pages (`home.html`, `capabilities.html`, …) included.
  - `public`: the page is published unencrypted, and it is the visible page
    around every encrypted page: a visitor without a key sees it wherever they
    land. At most one template is public; its page must be built at the top of
    the site (today only `index.html` is) and must have `<head>` and
    `</body>`. In a multilingual site, the home page of every language is
    public, and each is the visible page of the pages of its language.
  - `recipient`: the template is no page of the site; it is filled once per recipient, with `{{name}}`,
    `{{family}}`, `{{mail}}`, `{{root}}` and `{{lang}}` (the language of the
    site), and each copy is encrypted with the key of its recipient alone, so
    that no other recipient can read it. The public page shows it to the
    recipient whose key it receives: the welcome page, also on every later
    visit to the address of the site, while the key is kept in the browser.
    At most one template is a recipient page, and it needs a public page.
  - Without exceptions, every page is encrypted, and the visible page is an
    empty page.
  - An unknown kind, a template that does not exist, or a second template of
    the same kind stops the build with the line number.
- The build needs the master secret in the environment variable
  `GENERATOR_SECRET`, at least 32 characters, never in a file of the
  repository. Make one with
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`,
  keep it in a password manager, and give it to the build settings of the
  host. Use one secret per site.
- A set `GENERATOR_SECRET` belongs to an encrypted site, so a build with the
  secret set and without `generator.yaml` stops before it touches the build
  directory: a lost `generator.yaml` must never publish an encrypted site
  unencrypted. The message stands between two empty lines, in red on a
  terminal; the log of a host is no terminal, and gets the same text without
  colour codes, which would only show there as stray characters. A site that
  is to be built plain says `encrypted: false`, or is built without the secret.

The links:

- The key of a recipient is HMAC-SHA-256 of the master secret and the mail
  address in lower case, so a link keeps working from build to build while
  the secret stays. Removing a recipient from `generator.yaml` closes their
  links with the next build; changing the secret closes every link.
- `keys: monthly` in `generator.yaml` gives every recipient a new link each
  month. The key is then HMAC-SHA-256 of the master secret and the text
  `generator.js recipient key <YYYY-MM> <mail>`, with the month of the build
  in the time zone Europe/Berlin and the mail address in lower case, such as
  `generator.js recipient key 2026-12 ij@ivorjuechtern.de`. A mail address
  holds no space, so this text is never that of a fixed key, nor that of
  another month. The month is the month of the build, not of the calendar:
  the links of a month work until the first build of a later month. Without
  the line, or with `keys: fixed`, the keys stay as before, byte for byte. Any
  other value stops the build with the line number. The log of the build
  names the month (`Monthly keys of 2026-12.`), never a key.
- `--links` and `recipientLinks` give the links of the month of the build. The
  environment variable `GENERATOR_MONTH=2026-12` names another month, for the
  links of the next month or for tests; it sets the month of a build too, so
  leave it out of the build settings of the host. A value that is not
  `YYYY-MM` stops the build.
- The invitation, `<siteUrl>/#<key>`, opens the public page at the address
  of the site, which shows the welcome page of the recipient; its button leads
  on, for example to `home.html`.
- A link to a page, such as `<siteUrl>/home.html#<key>` in a newsletter,
  opens that page directly, without the welcome page.
- The loader tells a key from an anchor such as `capabilities.html#portal` by
  its form: a key is exactly 43 characters of base64url (`[A-Za-z0-9_-]`, 32
  bytes); any other fragment is an anchor and is left alone. The form of the
  links before 1.12.0, `#key=<key>`, still opens the site. The loader takes the
  key out of the address bar at once.
- A link opened in a tab that shows its address already, such as the
  invitation opened from a mail app while the public page is open in the
  browser, shows the welcome page at once, without a refresh: the browser only
  changes the fragment and does not load the page, so the loader loads the
  page again when the fragment changes to a key. A new link with another key,
  opened in the tab of a page of the site, does the same. An anchor such as
  `#portal` never loads the page again.
- The links never appear in a build, because the build logs of a host may be
  visible. Print them on your own computer, with the secret in the environment:

  ```
  SITE_URL=https://example.com GENERATOR_SECRET=… node node_modules/generator.js/generator.js --links
  SITE_URL=https://example.com GENERATOR_SECRET=… node node_modules/generator.js/generator.js --links home.html
  SITE_URL=https://example.com GENERATOR_SECRET=… GENERATOR_MONTH=2027-01 node node_modules/generator.js/generator.js --links
  ```

  This prints one line per recipient, `Ivor Jüchtern <ij@ivorjuechtern.de>: https://example.com/#…`.
  From a script, `require('generator.js').recipientLinks({ rootDir: __dirname, siteUrl: 'https://example.com' }, 'home.html')`
  returns `[{ name, family, mail, link }]`; without a page, the invitations.

After the site is built, the build encrypts it:

- It makes a fresh content key (AES-256-GCM) and, for every recipient, an
  envelope: the content key encrypted with the key of the recipient (60
  bytes: nonce, encrypted key, tag), and the recipient page encrypted with the
  key of the recipient. Both are listed by the first 8 bytes of the SHA-256
  of the key of the recipient, never by name or mail address.
- Every page that is not public becomes the visible page of its folder, with
  the page encrypted, the envelopes and a loader script put before `</body>`,
  a `<base>` that points the links of the visible page at its own folder, and
  `<meta name="robots" content="noindex">`.
- The public page at the top of the site keeps its content and gets the
  loader, the envelopes and the recipient pages.
- Every other file is encrypted too (images, PDFs, icons), except `style.css`
  and `fonts/`, which stay plain. Images are still stripped of their metadata
  before they are encrypted.
- The log names only how many pages and files were encrypted for how many
  recipients.

What the loader does in the browser, with the Web Crypto API:

- It takes the key from the part of the link after `#`, which the browser
  never sends to the host, removes it from the address bar at once, so that
  copying the address does not share it, and keeps it in the browser
  (`localStorage`) with the moment the link was opened, so that the links
  between the pages work, also in a new tab (for example with Ctrl+click) and
  on a later visit, for 30 days. Reading pages does not extend the 30 days;
  opening the link again starts them again. After 30 days, the browser forgets
  the key and the visitor sees the public page, as without a key. A key kept
  by the version before, without its moment, counts as forgotten. The link
  itself does not expire: it works until the recipient leaves `generator.yaml`
  or the secret changes, and with `keys: monthly` until the first build of a
  later month.
- It opens the envelope of the key. On an encrypted page, it decrypts the
  page; on the public page, the welcome page of the recipient. Before it shows
  the page, it fetches and decrypts the files of the site that the page refers
  to with `src` or `href`, and points the page at the decrypted copies (blob
  URLs). It never fetches anything from another site. The visible page is
  hidden meanwhile, so that a recipient does not see it flash. The decrypted
  page stays hidden until its style sheets have loaded or failed, for at most
  3 seconds, so that the browser never paints it without its style, also
  after the Back button.
- Without a key, or with a key that opens no envelope, the visible page stays.

Limits:

- `style.css` stays plain, so it must not refer to images (`url(images/…)`):
  they are encrypted and do not show. Fonts work. For the same reason, the
  public page shows no images of the site.
- Only `src` and `href` attributes are decrypted: not `srcset`, not
  `style="background: url(…)"`.
- A page shows after every file it refers to is decrypted, so a large PDF
  linked from a page delays the page.
- Without JavaScript, a visitor sees the visible page only. Scripts of the
  public page run on every encrypted page too, before the loader.
- The key stays in the browser for 30 days, or until the visitor clears the
  data of the site in the browser: within those days, anyone else who uses
  the same computer and the same browser can open the site too. A private
  window forgets the key when it closes.
- Whoever can change the published files can change the loader: the site is
  as safe as the host and the build.

`generator.yaml` is read by a small parser of its own (the generator has no
dependencies): comment lines, `encrypted: true` or `false`, `keys: fixed` or `monthly`, the map
`exceptions:` and the list `recipients:`, indented with spaces; values may
stand in double or single quotes. Anything else, an unknown setting, a
recipient without name, family name or mail, or a mail address listed twice
stops the build with the line number.

## Quality assurance

Everything lives in `qa/` and is plain JavaScript on Node's built-in test
runner, without dependencies. `qa/qa.js` runs the checks in three ways:

| Command | Where | What it checks |
|---|---|---|
| `node qa/qa.js` | anywhere | Nothing: it prints the help, with what the other two run, where, and how long they take. |
| `node qa/qa.js --partial`, also `npm test` | any computer with Node 18 or newer, without the network and without a browser; Claude in the cloud; a site before each build | The fast checks, about 5 seconds: every `*.test.js` of `qa/`. These are the unit tests (`qa/unit/`), among them the encryption round trip and the check that no name, mail address or key of a recipient is published; the style check (`qa/style.test.js`); and the tests of the QA tools (`qa/tools/`, `qa/qa.test.js`). |
| `node qa/qa.js --all`, also `npm run qa` | the Mac only, with Node 22 or newer | Every check, about 10 minutes with 8 cores or more, in this order, up to the first that fails: `--partial`, the TypeScript check, the coverage, the real browsers, the mutation run. It writes everything it prints, and the output of every check, to `qa/Output.log` in generator.js itself (ignored by Git): the file to upload when a check fails, and where what there is to fix is read, as the sister folder keeps nothing. |

The checks of `--all` after `--partial`:

- **The TypeScript check** reads the JSDoc and checks it against the code:
  the types of the parameters, of the return values and of the typedefs.
  `npx` fetches `typescript@7` and `@types/node@22` into its own cache and runs
  `tsc --project qa/tsconfig.json`, in about 2 seconds; nothing is installed in
  the project, so generator.js keeps no dependencies, and the first run needs
  the network. `qa/tsconfig.json` checks JavaScript only (`allowJs`, `checkJs`,
  `noEmit`), reads the files as Node does (`module: nodenext`: CommonJS), and
  knows the browser (`lib: DOM`), where the loader of encrypted pages runs.
  `strict` is off: strict mode adds 280 errors, nearly all of them `null`
  and `undefined` that the code and the tests handle at run time (`BACKLOG.md`).
- **The coverage** (`npm run coverage`): the unit tests with coverage; fails
  below 100 % of lines, branches and functions of `generator.js`.
- **The real browsers** (`qa/tools/real-browsers.js`): the encrypted example
  site of the tests, served on 127.0.0.1, in the Safari and the Google Chrome of
  the Mac. The invitation of Ivor Jüchtern shows the welcome page, "Ivor
  Jüchtern" intact; the key leaves the address bar and is kept with the moment;
  the button of the welcome page leads to `home.html`, with a PNG image and an
  SVG logo decrypted and shown; an article opens in a new tab; a key kept 31
  days ago is forgotten, a key kept 29 days ago still opens the page; a visitor
  without a key sees the public page; a link of the form before 1.12.0 still
  opens a page; the invitation opened in the tab of the public page, which only changes
  the fragment, shows the welcome page at once, a link of the second recipient
  opened in the tab of the decrypted `home.html` loads it again with the new
  key, and an anchor loads nothing. Safari is driven by `safaridriver`, which
  comes with macOS, over WebDriver with the `fetch` of Node; Google Chrome runs
  without a window and is driven over the DevTools protocol with the
  `WebSocket` of Node 22. No package is needed.
- **The mutation run** (`npm run mutation`): makes about 2,400 small changes to
  `generator.js` (one at a time) and checks that the unit tests fail for every
  one, as many at a time as the computer has cores: about 10 minutes with 8
  cores, about an hour with 2. Survivors that cannot be detected by any test
  are listed with a reason in `qa/equivalent-mutants.js`. `--rerun` repeats only the last survivors,
  `--lines 100-200` limits the run. Each test run works in the folder of its
  mutant, inside the sister folder `generator.js-qa`, and is a process group of
  its own, which ends at the timeout as a whole.

The tests and the tools never use the temporary folder of the system. They
work in `generator.js-qa`, the sister folder beside the repository (in the
build of a site, beside `generator.js` in `node_modules`), and remove what they
made file by file, then each folder once it is empty: nothing is deleted with
what is in it (`qa/helpers/sister.js`).

Once on the Mac, before the first `--all`: `safaridriver --enable` (allows
Safari to be driven; asks for the password of the Mac), Google Chrome in
`/Applications`, and Node 22 or newer.

### Before each build of a site

A site built with generator.js runs `--partial` of the generator it uses
before its build, so that a generator that fails its checks never builds the
site, for example in its `package.json`:

```json
"build": "node node_modules/generator.js/qa/qa.js --partial && node generate.js"
```

When a check fails, `qa.js` ends with exit code 1, and `&&` stops the build.
For arguments it does not know, `qa.js` prints the help and ends with exit code
2, so a mistyped build command stops the build too. `--partial` needs nothing
but Node and the files of generator.js that `npm ci` installs, and the tests
remove the sites they build.

Layout:

```
qa/
  qa.js                 the runner: the help, --partial and --all
  qa.test.js            tests of the runner
  tsconfig.json         the settings of the TypeScript check
  unit/                 unit tests of generator.js, one file per area
  helpers/              test data (hand-built JPEG/PNG files, example sites), the module loader, a
                        simulated browser for the loader of encrypted pages, and the sister folder
                        generator.js-qa the tests work in (sister.js)
  tools/                tokenizer, style checker, mutation operators and runner, the real browsers,
                        with their own tests
  style.test.js         runs the style checker on every .js file
  equivalent-mutants.js documented mutants that no test can detect
```

### Code style

All JavaScript (generator, tests and tools) is written in long form, and
`qa/style.test.js` enforces it:

- no `a ? b : c`, `?.`, `??`: use `if`/`else`,
- no arrow functions, no `++`/`--`, no spread, destructuring or default parameters,
- `===`/`!==` only, braces on every `if`/`else`/`for`/`while` body,
- `&&`/`||` only inside conditions or `return` statements, never to pick defaults,
- object literals spell out `key: value`,
- every function has a JSDoc comment with a description, `@param {type} name - description`
  for every parameter and `@returns {type}`; a function type is written as TypeScript reads it,
  `(message: string) => void`, not `function(string): void`, which TypeScript 7 no longer reads.

Regular expressions still contain `?` where it is part of the pattern syntax.
