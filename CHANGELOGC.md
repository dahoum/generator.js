# CHANGELOGC

The changelog of Claude: what Claude changed in generator.js, newest first.

## 4 December 2026: footnotes (1.5.0)

The Markdown renderer of generator.js is its own code (`renderMarkdown` and `inline` in `generator.js`), not a library, and it did not support footnotes: a reference `[^brooks]` stayed as text, and a definition `[^brooks]: …` became a paragraph of its own.

Claude added footnotes in GitHub's syntax. A reference `[^name]` becomes a superscript link with a number, given in the order of first reference. The definitions are taken out of the text and rendered at the end of the article as a `<section class="footnotes">` with an `<hr>` and an ordered list; every list item has a back link to each of its references. Repeated references keep the number of the footnote and get their own ids (`fnref-name`, `fnref-name.2`, …); the dot cannot occur in a name, so the ids of different footnotes never collide. A reference without definition stays as written, a definition without reference is left out, the first of two definitions with the same name counts, and a definition may hold inline Markdown and references to other footnotes. The section has no visible heading, so the website needs no new text per language. An article without footnotes renders byte for byte as before.

The new tests are in `qa/unit/footnotes.test.js`: unit tests, a spy on the link resolver, and two simulators that build a small single-language site and a small bilingual site end to end. The coverage stays at 100 %, and every mutant of the new code is killed. The website ivorjuechtern.de was built with the change: every page is identical to the build with the previous generator, and the footnote of "Writing Software w/ Droids" renders when its draft flag is switched off locally. The website needs its pin of generator.js updated after the merge.
