# Backlog

Open work on this repository, written so a later session can pick it up. An item goes once it is done.

## Open questions

Questions for the owner, asked one at a time (CLAUDE.md, Questions: one at a time). A question goes once it is resolved.

1. **How a site of plain HTML gets a page encrypted for one recipient (item 5).** A: generator.js learns to encrypt pages of a finished folder, and the rest of the folder stays as it is. B: such a site is rebuilt as a generator.js site, with templates and content. Proposed: A, the smaller change, and the site stays untouched. More questions follow, one at a time.

## Decisions

Questions of this file that the owner answered, with the answer. What was decided stands in the code and in README.md.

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

## 5. A page encrypted for one recipient alone

Next to build. Today the whole site is encrypted with one key: every recipient opens every encrypted page, and only `index.html` stays public. Wanted: single pages, each encrypted for exactly one recipient, while the rest of the site stays public. The open question above comes first.

## 6. `node qa/qa.js --all` does not run to its end on the Mac

Noted on 21 December 2026.

- **Google Chrome is not installed** (`/Applications/Google Chrome.app`): the browser check passes in Safari and stops there, so the mutation run after it is not reached.
- **Safari has to be quit before the check.** A Safari that is open refuses the driver ("Safari was not launched for automation" in the log of the Mac), and the check waits 15 seconds and names only `safaridriver --enable`. The message of `startSafari` (`qa/tools/real-browsers.js`) and README.md could say so.
- **The mutation run, started alone, was stopped** at 1506 of 3421 mutants after 19 minutes, none surviving, with the load of the Mac above 200; README.md says about 10 minutes for all of `--all`. The cause was not looked for. The full run before it left 2 mutants alive, and the test of the symbolic link, added since, kills both.
