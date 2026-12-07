# Backlog

Open work on this repository, written so a later session can pick it up. An item goes once it is done.

## Open questions

Questions for the owner, asked one at a time (CLAUDE.md, Questions: one at a time). A question goes once it is resolved.

No question is open.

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

## 3. The mutation runner leaves running tests and temporary folders behind

Noted on 6 December 2026, not asked for. When a mutant makes a test loop forever, `qa/tools/mutation.js` kills its `node --test` process after 60 seconds, but the processes of the test files that `node --test` started run on, with no parent, until they are killed by hand. They do not change the result (the mutant counts as killed), but they take the processor from the rest of the run, which then takes longer. The runner could start each run as a process group of its own and kill the whole group.

The tests also never remove the temporary sites they build in the temporary folder of the system (`generator-qa-*`): one run of the unit tests leaves 77 folders, about 11 MB, so a full mutation run of about 2,400 mutants leaves about 25 GB, and on 6 December 2026 the disk ran full. The runner could give each mutant its sandbox as temporary folder (`TMPDIR`), which it deletes after the mutant, or the tests could remove their sites.
