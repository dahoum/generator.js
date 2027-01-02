# CLAUDE.md

LLMs are first-class crew members.

generator.js is a static site generator in plain Node.js (18 or newer), without dependencies: one file, `generator.js`. `README.md` documents its options, the content layout, the frontmatter and the template placeholders. The website ivorjuechtern.de (Ivor-Juechtern-UG/www) is built with it.

## Session

At the start of a session, Claude turns off the prompt suggestions: `"promptSuggestionEnabled": false` in the settings of Claude Code.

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

`qa/qa.js` runs the checks in three ways (README.md, Quality assurance):

- Tests never use the system's temporary folder. They run in `../generator.js-qa/`, the sister folder of the repository (`qa/helpers/sister.js`). Each test keeps a list of the files it makes, deletes exactly those one by one, and then its empty folders with rmdir. Nothing deletes a folder with what is in it: no `rm -r`, no `rm -rf`, no recursive delete in the tests or the tools. A gate in `~/.claude/settings.json` (`~/.claude/hooks/no-recursive-delete.py`) blocks such commands. On the Mac, tests run in a window of the Terminal, never as a background task of Claude; Claude closes the windows it opened. What `node qa/qa.js --all` found stays in `qa/Output.log`, in the repository itself, where Claude reads what there is to fix: the sister folder keeps nothing. Only the `Output.log` of the QA is in `qa/`: an `Output.log` that a run of the generator itself writes is at the root.

```
node qa/qa.js             # the help: what the other two run, where, and how long they take
node qa/qa.js --partial   # npm test: the fast checks, about 5 seconds, anywhere: unit tests, style check, tools' tests
node qa/qa.js --all       # npm run qa: the Mac only: --partial, TypeScript, coverage, Safari and Chrome, mutation
```

- In the cloud, Claude runs `--partial` and the checks of `--all` that run there: the TypeScript check (the `npx` command of `TYPESCRIPT` in `qa/qa.js`), `npm run coverage` (100 % of lines, branches and functions of generator.js) and `npm run mutation` (every mutant killed). Safari runs only on the Mac: the pull request gives the owner the one command, `node qa/qa.js --all`.
- `--partial` runs before each build of a site that uses generator.js, and a failure stops the build: keep it fast (seconds), without the network, without a browser and without anything `npm ci` does not install.
- The TypeScript check reads the JSDoc against the code; it must report no error. Write function types as TypeScript reads them, `(message: string) => void`, never `function(string): void`.
- Tests use `node:test` only, in `qa/unit/*.test.js`; shared helpers are in `qa/helpers/`. Write tests for every change, edge cases included. Tests remove what they write into the temporary folder (`fixtures.tempDir()` does it).
- While working, mutate only the lines you changed: `node qa/tools/mutation.js --lines 100-200`; `--rerun` repeats only the last survivors. Run the full mutation check once before the pull request.
- A mutant that cannot change the behaviour (an equivalent mutant) goes into `qa/equivalent-mutants.js` with the reason; the list is empty now, so prefer a test or simpler code. The check also fails on an entry that no longer survives.
- Write the results in the pull request: number of tests, coverage, mutants killed, TypeScript errors.

## Safety

- The build directory is deleted and rebuilt on every run; the generator refuses one that is the home directory or holds the sources. Keep those checks.
- Published images are stripped of their metadata (EXIF with GPS, XMP, IPTC, comments, PNG text) by default; the sources are never modified. Keep it on by default.
