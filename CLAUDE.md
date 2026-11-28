# CLAUDE.md

generator.js is a static site generator in plain Node.js (18 or newer), without dependencies: one file, `generator.js`. `README.md` documents its options, the content layout, the frontmatter and the template placeholders. The website ivorjuechtern.de (Ivor-Juechtern-UG/www) is built with it.

## Questions: one at a time

The owner asked for this, and it matters more than anything below. A long list of questions is overwhelming, and hard to answer together with its follow-ups.

- Write your questions into `BACKLOG.md` (create it if it does not exist), under **Open questions**, as they come up, not into a reply. A question goes from there once it is resolved; what was decided goes where it belongs (the code, a document, an item of the backlog).
- Ask **one question per message**. Say where you are, for example "Question 2 of 5", and give your recommendation with it when you have one.
- Stay on that question until it is resolved: discuss it, ask its follow-ups, then go on to the next one on the list.
- A new question that comes up along the way, from the discussion or from the work, goes into `BACKLOG.md` too, and is asked in its turn.
- Go on until the list is empty. Questions still open when the work stops stay in `BACKLOG.md`, so the next session picks them up there.

## Working on this repository

- Every change goes through a branch and a pull request; the owner merges. Never push to `main`.
- Refer to a pull request always by its full link, for example `https://github.com/<owner>/<repo>/pull/24`, never by its number alone.
- The owner often dictates by voice, so words can be mistranscribed. Ask when a request is unclear; never guess at something hard to undo.
- Update `README.md` with every change a user of the generator can see: a new option, a frontmatter field, a placeholder.
- Raise the version in `package.json` with every change: the middle number for a new feature (1.4.0 → 1.5.0), the last for a fix (1.4.0 → 1.4.1). Put it in the commit message: `… (1.5.0)`.

## How the website uses it

ivorjuechtern.de pins the generator by commit in its `package-lock.json` (`resolved: …generator.js.git#<commit>`), and statichost.eu builds the site with exactly that commit.

- A pull request here must be merged with **"Create a merge commit"**, never squashed or rebased: otherwise the commit the website pins disappears from `main`, and the website's build breaks later.
- After the merge, the website gets the new version through a pull request of its own that updates `version` and the commit in its `package-lock.json`. Check that `npm ci` installs it and that the site builds.
- A change that alters what the website shows: build the website with it, and compare its pages before and after.

## The code: long JavaScript

All code is written out in full, the generator, the tests and the tools alike. `qa/tools/style.js` checks it, and `npm test` fails on any violation:

- `'use strict'` at the top of every file; `const` and `let`, never `var`.
- No `? :`, `?.`, `??` or `??=`: write `if`/`else`.
- No arrow functions (`=>`): write `function`.
- No `++` or `--`: write `+= 1` and `-= 1`.
- No spread or rest (`...`), no destructuring, no default parameters: parameters are plain names.
- `===` and `!==` only.
- The body of every `if`, `else`, `for`, `while` and `do` is a block in braces.
- `&&` and `||` only in conditions and `return`, never to pick a default value.
- Object literals spell out `key: value`.
- Every function has JSDoc: a description, an `@param` with type and description for each parameter, in order, and an `@returns`.

## Quality checks

All three must pass before a pull request is opened (`npm run qa` runs them in order):

```
npm test            # unit tests (qa/unit/), the style check, the tools' own tests
npm run coverage    # 100 % of lines, branches and functions of generator.js
npm run mutation    # every mutant killed
```

- Tests use `node:test` only, in `qa/unit/*.test.js`; shared helpers are in `qa/helpers/`. Write tests for every change, edge cases included.
- While working, mutate only the lines you changed: `node qa/tools/mutation.js --lines 100-200`; `--rerun` repeats only the last survivors. Run the full mutation check once before the pull request.
- A mutant that cannot change the behaviour (an equivalent mutant) goes into `qa/equivalent-mutants.js` with the reason; the list is empty now, so prefer a test or simpler code. The check also fails on an entry that no longer survives.
- Write the results in the pull request: number of tests, coverage, mutants killed.

## Safety

- The build directory is deleted and rebuilt on every run; the generator refuses one that is the home directory or holds the sources. Keep those checks.
- Published images are stripped of their metadata (EXIF with GPS, XMP, IPTC, comments, PNG text) by default; the sources are never modified. Keep it on by default.
