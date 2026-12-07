# Backlog

Open work on this repository, written so a later session can pick it up. An item goes once it is done.

## Open questions

Questions for the owner, asked one at a time (CLAUDE.md, Questions: one at a time). A question goes once it is resolved.

No question is open.

## Decisions

Questions of this file that the owner answered, with the answer. What was decided stands in the code and in README.md.

- **Two-level sections, named by the template** (7 December 2026, 21:58 to 23:28, Thomas: "Let's introduce 2-level sections. It's the simplest, I think." and "the template will enforce that it wants from certain subsections, so maybe the area in the template should say that."; then "ok" to the design of Claude): content may have two levels, the page and its sections, `content/<page>/<section>/<article>/`; a folder of four digits stays a year. A placeholder such as `{{sections:capabilities/portal,batteries}}` lists exactly the named sections of the page, in that order, each with its undated articles. The build stops on a section folder that no template names, and on a named section without a folder.
- **September is "Sep"** (7 December 2026, 19:10, Thomas: "Okay, right, Sep."): the short name of a month has three letters, "Sep" and not "Sept" as `Intl.DateTimeFormat` writes in English, so that every date box has the same width.
- **Stop on the first error** (7 December 2026, 19:09, Thomas: "Stop on first error. Stop. It's very simple. Stop on first error."): generator.js reads the content before it touches the build directory, and stops on the first error, which names its file.
- **The section is the default category** (7 December 2026, 19:08, Thomas: "Okay, so the section folder becomes category if there is no category in the front matter. Like the front matter can overwrite"): an article without `category:` takes the section folder as its category; a `category:` in the frontmatter overrides the section.
- **`{{categories}}` stays as built** (7 December 2026, 19:06 and 19:07, Thomas: "the articles on ivorjuechtern.de, they're not dated" … "One option is to have the encoded and not encoded sites built slightly differently. Like index on the encoded is this go away page, and index on the not encoded is the home of encoded. And the welcome page is only for the encoded users." Then: "Okay, next."): dated articles stay listed in `{{categories}}`, the table of contents of `index.html`; ivorjuechtern.de has no dated articles, and on an encrypted site `index.html` is the public page, without a table of contents, so each site differs through its own `generator.yaml` and templates.
- **A four-digit folder is a year** (7 December 2026, 19:04, Thomas: "Yes, I doubt we will ever have a folder with 4 digits only. So if we need to be so artistic, we will put something else."): a folder of four digits under a section begins dated articles; an article folder is never four digits only.
- **Every page of `templates/` is built** (7 December 2026, 18:38, Thomas: "Yes, capabilities is one side and then controller is the other. So on top left is capabilities, right is controller, and each of them has a list of articles without dates broken in sections. Capabilities in controller, and only updates on the home page has the list of the dated articles split into days and years. And on top one, the last one is on top as a focus."): generator.js builds every `.html` of `templates/` as a page, such as `home.html`, `capabilities.html` and `controller.html` of olivaenergy/technology; `article.html` and the recipient template stay templates. Capabilities and Controller each list undated articles, in sections; only the home page lists the dated articles, the Updates, by date, the newest on top as the focus.
- **The key stays in the browser** (6 December 2026, 12:52, Thomas: "agree w you do it"): the loader keeps the key in `localStorage`, not in `sessionStorage`, so that a page opened in a new tab (Ctrl+click) has the key too. Anyone else at the same computer, in the same browser, can open the site too.
- **The secret without generator.yaml stops the build** (6 December 2026, 12:53, Thomas: "refuse in red with empty line before snd after"): when `GENERATOR_SECRET` is set and the site has no `generator.yaml`, the build stops before it touches the build directory. The message stands between two empty lines, in red on a terminal, and without colour codes in the log of a host.
- **The welcome page comes again** (6 December 2026, 12:56, Thomas: "yes"): on the public page, a recipient whose key is kept sees the welcome page again, for example through the back button of an article; every button back leads to `home.html`.
- **The kept key expires after 30 days** (6 December 2026, 12:57, Thomas: "let make the key expire in 30 days" and "and link active till remove reader"): the browser keeps the key with the moment the link was opened and forgets it 30 days later; reading pages does not extend the 30 days, opening the link again starts them again, and a key kept without its moment counts as expired. The link itself does not expire: it works until the reader leaves generator.yaml or the secret changes.
- **The name of the master secret stays `GENERATOR_SECRET`** (6 December 2026, 13:02, Thomas: "ok"): the name says which program uses the secret.
- **The example recipient of this public repository is Thomas** (6 December 2026, 15:48, Thomas: "put me Ivor Jüchtern ij@---"): the examples and the tests name Ivor Jüchtern <ij@ivorjuechtern.de> as recipient, in place of a made-up one. Whether to squash the first commit of the pull request, which still holds an earlier real name, is open with Thomas.

## 1. Encrypted sites: decrypt large files on demand

Noted on 6 December 2026, not asked for. The loader shows a page after every file it refers to is fetched and decrypted, so a large PDF linked from a page delays the page. The loader could decrypt images first, show the page, and decrypt linked files when they are clicked.

## 2. Encrypted sites: images of style.css and of the public page

Noted on 6 December 2026, not asked for. `style.css` stays plain, and the images it refers to (`url(images/…)`) are encrypted, so they do not show; the public page, which is plain, cannot show the images of the site either. The style sheet and the public page of olivaenergy/technology use no images. If an encrypted site needs a background image or a logo on its public page, the files that `style.css` and the public page refer to could stay plain.

## 4. The TypeScript check in strict mode

Noted on 6 December 2026, not asked for. `node qa/qa.js --all` runs TypeScript with `strict` off (`qa/tsconfig.json`), and it reports no error. With `strict` on, TypeScript 7 reports 280 errors, 80 of them in generator.js: nearly all are values that may be `null` or `undefined` for TypeScript (the result of `Map#get`, of a regular expression, an option not given), which the code and the tests handle at run time, and objects that are built up field by field. Strict mode could be switched on file by file, generator.js first, with the JSDoc made exact.
