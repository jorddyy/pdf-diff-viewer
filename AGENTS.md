# AGENTS.md

Instructions for coding agents (Codex and Claude Code both read this file).

Browser-only diff viewer for versions of LHCb analysis notes (ANA-notes) and
paper drafts. Live at https://jorddyy.github.io/pdf-diff-viewer/ (GitHub Pages,
deployed on every push to `main`). The owner uses it in **Firefox**; keep
Firefox the primary target.

## Confidentiality: read first

- The repository is **public**. Real notes, reviews and anything derived from
  them (file names, analysis numbers, quoted comments, expected results)
  must never be committed.
- `examples/` is git-ignored and holds the real sample notes, review Markdown,
  the proponents' replies and `examples/samples.test.ts` (ground-truth tests).
  **Read `examples/NOTES.md`** for what is there and what each sample is good for.
- Unit-test fixtures (`test/fixtures/`) are made-up. Keep them neutral: no
  phrases, record numbers or numbers copied from real reviews.
- The app itself never uploads anything: PDFs and comments stay in the tab
  (IndexedDB cache and localStorage only). Do not add network calls that send
  document content anywhere.

## Commands

```bash
npm run dev            # Vite dev server (http://localhost:5173)
npm run typecheck      # tsc --noEmit (TypeScript 7)
npm test               # vitest: test/** and, locally, examples/**/*.test.ts (slow, ~1 min)
npm run test:public    # test/** only, explicitly excludes examples/**
npm run test:private   # only local examples/**/*.test.ts; fails if absent
npm run build          # dist/index.html, single self-contained file (+ dist/standard_fonts/)
npm run e2e:smoke      # production preview + generated synthetic PDFs in Firefox; BROWSER_PATH overrides executable
npx tsx scripts/inspect.ts file.pdf [page]                # what extraction sees
npx tsx scripts/check-samples.ts old.pdf new.pdf [--list N]  # alignment stats + sample changes
npx tsx scripts/dev/list-changes.ts old.pdf new.pdf numeric|renumber|text|toc [kind]
npx tsx scripts/dev/check-comments.ts review.md target.pdf v1.pdf v2.pdf ...   # ROUND=n filters
npx tsx scripts/dev/parse-comments.ts review.md           # parser output
npx tsx scripts/dev/debug-figure.ts old.pdf new.pdf 59    # why a figure (mis)matches
npx tsx scripts/dev/compare-scan.ts file.pdf              # scanner vs pdf.js operator list
npx tsx scripts/dev/find-hash.ts file.pdf <hash>...       # which figure has a fingerprint
npx tsx scripts/dev/e2e-links.ts <url> <out-dir> old.pdf new.pdf     # finds a PDF link, clicks it, checks the pane scrolled
npx tsx scripts/dev/e2e-contents.ts <url> <out-dir> old.pdf new.pdf  # Contents tab: click a section, both panes scroll
npx tsx scripts/dev/e2e-uncertain.ts <url> <out-dir> old.pdf new.pdf # "Uncertain match" in Firefox: take an alternative, keep a pair, reload (PASS/FAIL)
npx tsx scripts/dev/e2e-welcome.ts <url> <out-dir>                    # welcome page, built-in example, Help, `g`, failed drawings, long names; needs no PDFs (BROWSER=chromium)
npx tsx scripts/dev/e2e-list.ts <url> <out-dir> [old.pdf new.pdf word]   # sidebar width, search, previous/next figure; uses the built-in example without PDFs
npx tsx scripts/dev/e2e-repair.ts <url> <out-dir> old.pdf new.pdf    # "Wrong pair?" on a figure entry: choose none, entries change
```

Browser tests (puppeteer-core, no bundled browser):

```bash
npm run e2e -- <url> <out-dir> old.pdf new.pdf            # screenshots + timings
npm run e2e:comments -- <url> <out-dir> review.md a.pdf b.pdf [...]
npx tsx scripts/e2e-viewer.ts <url> <out-dir> old.pdf new.pdf       # theme, sync scroll, list follows, landscape, selection, click-to-reveal, go to page, panels of new and changed figures (PASS/FAIL)
npx tsx scripts/e2e-session.ts <url> <out-dir> review.md a.pdf b.pdf # comments done/delete/undo, reload restore, recent list (PASS/FAIL)
npx tsx scripts/e2e-export.ts <url> <out-dir> old.pdf new.pdf       # writes export-side.pdf / export-annotated.pdf
# env: BROWSER=firefox, DARK=1 (Chromium), FIGURE="Figure 32", PICK="L477", WAIT=6000, HISTORY=1
```

- `<url>` can be `http://localhost:5173/`, `npx vite preview` (production build over http, like Pages), `file://$PWD/dist/index.html` or the live site.
- Each puppeteer run starts with a fresh browser profile, so saved comparisons start empty.
- `scripts/e2e-smoke.ts` generates invented PDFs under `e2e-tmp/` and runs without
  private samples. CI runs it on pushes to `main` and pull requests. It verifies
  text/number changes, comment persistence, retrying failed loads, worker cleanup, comparison-local
  undo and deletion of stored data. Its PDFs have three invented figures (one new, one
  re-rendered, one unchanged, all renumbered); the first run injects a render
  failure. After reload the test opens the changed figure, checks both side-by-side images
  and the Difference image decode, and closes the dialog. A fourth page has numbered
  display equations (v2 inserts one) and a ruled table with a changed value.
  Pages five and six exercise one figure with an unchanged panel crossing
  the page break, a visual edit and a new panel. The dialog checks both the
  page labels and decoded images, including Difference mode. The final pages
  verify that an edited drawing pairs correctly after an unrelated insertion. Only `main` deploys, after checks pass.
- `test/pipeline.test.ts` generates small PDFs in memory and checks extraction
  through alignment (exact edits, reflow, renumbering, moves, removed pages,
  figures with captions, numbered equations, ruled tables),
  then reopens both PDF exports to verify text, annotations and summary links.
  It runs with `test:public` and uses no private data or extra dependencies.
- Stop a background dev server by its port (`ss -ltnp | grep 5199`, then `kill <pid>`). Do not use `pkill -f` or `pgrep -f` with a pattern: it also matches the shell running it and kills that command.
- Count annotations in exported PDFs with pdf.js (`page.getAnnotations()`); a grep of the file finds nothing because pdf-lib writes object streams.
- Browsers are the snaps: `/snap/bin/chromium` and `/snap/bin/firefox`. The
  chrome-devtools MCP cannot find Chrome on this machine; use these scripts.
- Snap Firefox cannot see `/tmp`, so the scripts put its profile in
  `e2e-tmp/` (ignored). Screenshots also go there; read them to check the UI.

## Architecture

Pipeline: **extract** (per document) → **align** (per pair) → **UI**. All of it
is plain TypeScript running in the browser; Node runs the same code for
scripts and tests (`scripts/node-pdf.ts` provides pdf.js legacy build + zlib).

| Stage | Files | Notes |
|---|---|---|
| Load | `src/pdf/load.ts` | pdf.js with inline workers; extraction spreads pages over 2–4 workers; `openForCompare` gives figure rendering its own workers so panes stay responsive |
| Fast figure/rule finder | `src/pdf/scan.ts` | Own minimal PDF reader (xref tables/streams, object streams, Flate + PNG predictors, q/Q/cm/Do/re/m/l). Gives XObject placements, table rules and **fingerprints** (hash of raw XObject bytes + nested XObjects). Falls back to pdf.js `getOperatorList` (`src/extract/graphics.ts`) per page on any error. ~3× faster than pdf.js for plot-heavy notes |
| Words | `src/extract/words.ts` | pdf.js text runs split at whitespace; word boxes estimated with Computer Modern widths; each piece keeps its pdf.js font id. `sidewaysTurn` detects pages whose text mostly reads up or down (a `sidewaystable` on a portrait page) |
| Line numbers | `src/extract/linenumbers.ts` | lineno column = margin integers aligned on one edge, mostly +1 in reading order |
| Lines | `src/extract/lines.ts` | numbered baselines anchor lines; sub/superscripts attach to the nearest main row; `√` is shifted onto its radicand's baseline. Footnote marks become words of their own (`RawWord.note`, compared as `#fn`); stacked scripts are read run by run (the one starting further left first, the upper one on a tie: `4.52+0.31−0.27`, not `4.52+0−0..3127`) |
| Structure | `src/extract/structure.ts` | headers/footers, TOC, footnotes (`markFootnotes`: small unnumbered lines at the page bottom from the first footnote mark), captions, figures (graphics under/over captions), tables (rules; a long table without inner rules is bridged when every line between has columns), numbered equations, sections from the PDF outline |
| Document | `src/extract/document.ts` | orchestrates the above into `DocModel` (`src/extract/types.ts`). Sideways pages are analysed in their turned frame and `turnBack` maps every box back to the page as displayed. Text in fonts that only plots on the page use is dropped within 60 pt of a graphic (hidden tick labels of cropped panels) |
| Tokens | `src/align/tokens.ts` | reading-order words, hyphenation undone, decorative leader dots before a TOC destination skipped, thin-space digit groups merged (`497 052` = `497052`) |
| Diff | `src/align/diff.ts` | unique 4-shingle anchors (LIS) + exact LCS in gaps (≤ `MAX_CELLS`), recursive unique-token anchors for big gaps. `dropCoincidences` then removes runs of ≤ 3 equal tokens with ≥ 4× as many changed tokens on each side; `align.ts` applies it to body lines only (formulas and headings are paired through such short runs) |
| Changes | `src/align/align.ts` | Running text, footnotes and floats (captions, table contents) are separate streams: floats are paired by content (`pairFloats`) and aligned pair by pair, so LaTeX float placement never shows as a move. `uncross` restores the order of figures whose captions score within 0.05 of each other. Moved blocks (running text only) are merged (`mergeMoves`), refined and grown over identical words at their edges, carrying `move` info for the list. Differences only in glyph composition (`̸=`/`≠`) or in spacing next to a math accent are not changes; other spacing edits (`Run2` → `Run 2`) are. Grouping (bridges ≤ 3 equal tokens), classes `text`/`numeric`/`equation`/`renumber`/`toc` (`equation` = text edits inside a display equation; pure number changes there stay `numeric`), snippets for the list |
| Objects | `src/align/objects.ts` | figure/table/equation matching: caption-token votes (an extended caption still counts with ≥ 5 shared words and ≥ 35 % of the shorter caption), then fingerprints, then a similar-wording pass (Dice ≥ 0.4, order kept), then same number **only if** `unrelated()` is false, then same-page position; section matching. `matchObjects(A, B, al, overrides)` takes the user's `PairOverride`s (kind + number, per `oldHash:newHash`, stored in the workspace): forced pairs, or "no counterpart"; edited through `ui/PairDialog.tsx` ("Wrong pair?" / "Pair with…" on the selected figure or renumbering entry). They change figure comparison and renumbering, not the caption text diff, which comes from `pairFloats` |
| Captions of new figures | `src/align/captions.ts` | `captionsOfNewFigures`: text changes that are only the caption of an added or removed figure. They have no entry of their own (the figure's entry shows the caption) and follow the Figures filter; a caption partly aligned with another figure's stays a text change |
| Uncertain pairs | `src/align/uncertain.ts` | `markUncertain` (last step of `matchObjects`) sets `ObjectMatch.alternatives` on figure pairs without a shared fingerprint when another caption fits within `MARGIN` (0.06 Dice, single characters counted): an added/removed figure, or two pairs that could exchange partners, unless each has a word of its own (`ownWord`) or practically unchanged captions kept their order. It never changes a pairing; user overrides are settled. Shown by `Uncertain` in `ui/ChangeList.tsx`, in the Compare title and in both exports. Tuned on wrong *and* right pairs of several notes: when changing it, count both (missed wrong pairs, labels on right ones) |
| Figures | `src/figures/compare.ts` | render once per page, crop panels, register (`register()`: global shift plus a small global scale 0.9–1.1, only when it clearly lowers the cost; a scaled match gets a 2 % noise allowance and a 2 px edge tolerance), colour ink-difference ratio > `CHANGED_THRESHOLD` = changed (`panelDiff`; luminance alone missed contours moving between translucent fills). `comparePanels` renders at 240 px and gives panels that differ a little a second look at 480 px (`FINE_THRESHOLD`): moved points, rescaled colour bars and legend edits are below 1% at 240 px. Panels are compared at a fixed width, so `resized()` in `objects.ts` separately reports a panel placed at another size (a 2 × 2 grid made one column), also when its bytes are identical. Results are cached per PDF pair in IndexedDB (`getFigureResults` in `src/pdf/cache.ts`), keyed by `figureKey()` in `app.tsx` (pages, regions, byte-identical panels); failures are not cached |
| Comments | `src/comments/` | `parse.ts` (Markdown → items + refs + snippets), `assign.ts` (round → version), `resolve.ts` (ref → location + status in target), `export.ts` (annotated Markdown) |
| UI | `src/app.tsx`, `src/ui/*` | Preact. Each pane header has a `PageBox` (current page, type a number to jump; `g` focuses it; `PaneControl.listeners` update it on scroll). The compare dialog steps through the listed figures (`compareSteps` in `app.tsx`, buttons and `j`/`k`), keeping the view; panels are keyed by figure so no image of the previous one stays. It hides blink/difference/swipe when no panel exists in both versions; it renders each page once per version and cuts all panels from it (`renderRegionsToCanvases`), and computes difference images only in Difference mode, in a worker (`figures/diffWorker.ts`, `registerLarge`: search at ~240 px, then refine per doubling). Panes render pages lazily (IntersectionObserver) with a pdf.js `TextLayer` (selectable text, browser find). Marks are drawn under the text layer with `pointer-events: none`; `sideMarks` clips each run to its line's baseline band (`lineBand`, scripts no longer reach into neighbouring lines) and unites overlapping runs of one change (`uniteOverlaps`, stacked formula pieces). The selected text change gets full colour and one `.sel-bar` in the right margin; the others fade (`.has-sel`); Esc clears the selection; a click on a page hit-tests them (`onMarkClick`), switches the sidebar tab and bumps `reveal`, which centres and flashes the entry (`revealEntry`), even if it was already selected. The other way round, user scrolling of the PDFs calls `followRef` with the visible range of the new version; the open list marks entries on screen (`.inview`, `followList`) and scrolls the first one to the top (`scrollToTop`). Only user scrolls trigger it (the sync leader), never navigation. Keys: `t<change>`, `f<figure match>`, `r<renumbered object>`, `c<comment>`. Sidebar tabs: Changes, Contents, Comments (`tab` is saved in the workspace) |
| Saved comparisons | `src/pdf/workspaces.ts` | IndexedDB: PDFs by SHA-256 plus a workspace per comparison (pair, filters, zoom, scroll, comments, round overrides, done ticks). Auto-saved (clicks at once, typing and scrolling debounced; a save started on `pagehide` does not finish in Firefox), the newest is restored on load, the start page lists them (max 15) |
| Page rendering | `src/pdf/pageRendering.ts`, `src/ui/PdfPane.tsx` | Both panes share visible-first scheduling for PDF.js starts and continuations. Nearby pages and background figure comparisons yield to visible pages and pause during scrolling. A 32 MiB in-memory cache keeps small previews, or the completed bitmap for slow pages that fit. |
| Links | `src/ui/PdfPane.tsx` | `page.getAnnotations()` gives the PDF's Link annotations per visible page; `PageLink` boxes are drawn with the PDF's own border (colour/width) in `.overlay.links`. A click goes to `resolveDest` (named or explicit destination → page + y, `PaneControl.scrollToDest`) or opens the URL in a new tab. A link wins over a highlight; Alt-click picks the highlight. Following a link pushes the scroll position on `PaneControl.history`; the "← Back" button (only shown then), Alt+← or the mouse back button return, and the other pane follows |
| Contents | `src/ui/ContentsPanel.tsx` | Third sidebar tab: outline of the new version's sections (`matchSections`), removed old sections after their closest surviving predecessor, per-section change counts that follow the filters; click → `goToSection` in `app.tsx` scrolls both panes (one-sided sections via the sync map); the current section follows scrolling through `followRef` |
| LaTeX | `src/ui/Tex.tsx` | Temml (MathML, no fonts to bundle) typesets `$…$`, `$$…$$`, `\(…\)`, `\[…\]` in comment text, quotes and replies. `$` next to a space or digit is money; unparsable formulas stay as typed |
| Version | `src/version.ts`, `vite.config.ts` | `BUILD` (package version, git commit, build time) is injected via `define`; the build writes `dist/version.json`; the app fetches it (https only, GET only) and offers "Update available · reload" when the deployed commit is newer |
| Sidebar width | `src/ui/Splitter.tsx` | Writes the grid's `--side` variable while dragging; the pages keep their size (`resizing` in `app.tsx` pauses the measuring) and are fitted once at the end, because refitting redraws them. Stored in localStorage (`pdfdiff.sidebar`) |
| Search | `src/ui/search.ts` | `searchTexts`: per entry what the list shows, the complete changed text (the list shortens it) and the captions of both versions; compared after `fold`. The search filters the list, its counts, `j`/`k` and the figure window's steps (`found` in `app.tsx`), not the highlights on the pages or the Contents tab. Clicking a highlight whose entry is filtered out clears it. `markFound` underlines the words with the CSS Custom Highlight API |
| Welcome and Help | `src/ui/Guide.tsx`, `src/example.ts` | `Guide` is shown under the drop area on the start page and in `HelpDialog`; keep it in step with the features and limitations. `makeExample` draws the invented example with pdf-lib when it is opened (fixed dates, so the same hashes every time and one saved comparison). `test/example.test.ts` checks that it still shows every kind of change |
| Short names | `src/ui/shortNames.ts` | `differingParts`: labels in the header's chips and selectors when files have no version number |
| Export | `src/export/` | `@pdfme/pdf-lib` (maintained pdf-lib fork). `sideBySide.ts`: old/new pages embedded as vector via the stored viewport transform, viewer marks redrawn (`TINTS`, the on-screen opacities, multiplied), summary pages with links. `annotated.ts`: new PDF + Highlight/Underline (moved)/Caret/Square/Text annotations on the viewer's rectangles (`changeRuns` in `ui/marks.ts`), highlight colours pre-mixed from `TONES`×`TINTS` (viewer coords → user space by inverting the viewport transform). `pairing.ts`: which old page goes next to each new page |

Key decisions (and why):

- **Line-number anchoring.** The lineno numbers give each body line its number
  and baseline. Captions, equations and table rows have none, which is how they
  are recognised in numbered documents.
- **Text inside figure regions is excluded from the text diff.** Axis labels
  and legends would otherwise flood the change list. Figures are compared
  visually instead.
- **Fingerprints first, rendering only when needed.** Most figures are
  byte-identical between versions; only the rest are rendered.
- **Float and equation numbers are placeholders in the alignment** (`tokens.ts`). The captions `Figure 35:` and equation numbers `(13)` would otherwise anchor wrong figures when everything shifted by one. Renumbering is reported from `matchObjects` instead (`r…` entries).
- **Sync scroll is driven by input, not by scroll events.** Wheel, keys, pointer or touch on a pane makes it the leader (`onUserInput`); scroll events of the other pane are ignored, so panes cannot push each other. Navigation (`select`) clears the leader. Mapping is piecewise linear in continuous document coordinates over a strictly increasing anchor chain (`ui/sync.ts`).
- **Fit to width uses the median page width**; pages wider than the pane (landscape) get their own scale (`PaneControl.scales`).
- **Comment status = the leading reference's status.** In "L242: … like
  Fig. 2", the figure is incidental context.
- **Round coupling** (`assign.ts`) scores each version by quoted snippets found
  on the cited line (1 point) or within ±3 lines (½ point). Rounds without
  evidence are slotted in order between neighbours, or left unassigned.
- **Alignments are computed per pair on demand and cached** (`alignCache` in
  `app.tsx`). Comment history resolves source → each later version directly,
  not by chaining.

## Gotchas learned the hard way

- **pdf.js 6 API.** `PDFDocumentProxy` has no `destroy()`; use
  `pdf.loadingTask.destroy()`. The `PDFWorker({ port })` typing is wrong, so
  cast it.
- **Worker ownership.** pdf.js does not destroy supplied workers, and a
  `PDFWorker` does not terminate a supplied port. `startDocument()` wraps the
  loading task's `destroy()` to release both, including failed loads. Extraction
  cleans up all loading tasks even if one fails; `?workers=` is capped at four.
- Failed PDF loads release their deduplication entry; re-adding the same file
  replaces the failed version. Failed figure comparisons stay pending with a
  visible failure note, including rendering failures; they are never evidence
  that a figure changed.
- **pdf.js render `transform`** is applied in device pixels (after the viewport
  transform). `constructPath` args are `[paintOp, [pathData], minMax]`.
- **pdf.js wraps pages that have a transparency group** in
  `paintFormXObjectBegin` with a `null` bbox. That is not a figure; see
  `realForms` in `graphics.ts`.
- **Workers must be classic (IIFE).** `vite.config.ts` sets
  `worker.format: 'iife'`; module workers from blob URLs fail when the build is
  opened via `file://` in Chromium.
- **`disableFontFace: true`** (`load.ts`). With pdf.js FontFaces, every
  embedded font added to `document.fonts` made Firefox reflow the whole
  document (both text layers and the change list), 0.2–0.5 s per font while
  a plot page drew. Glyphs as paths draw equally fast and look the same
  (checked at 1× and 2×). The text layer is unaffected.
- **Standard fonts on `file://`.** `standard_fonts/` fetches are disabled there
  (CORS); pdf.js then uses system fonts.
- **Bump `EXTRACT_VERSION` in `src/pdf/cache.ts`** whenever extraction output
  changes. Otherwise browsers keep serving cached `DocModel`s from IndexedDB.
  Likewise **bump `COMPARE_VERSION` in `src/figures/compare.ts`** when rendering,
  registration or the ink comparison changes: figure results are cached too.
- **"L0" is the LHCb trigger, not a line.** The parser skips line 0 and
  "L0Hadron"-like tokens. Figure, table and equation words must be capitalised
  or abbreviated with a dot ("figure 2 columns" is not a reference).
- **Snippets:** in `"old" -> "new"` only the old text is searched. Reviewers are
  sometimes one line off, so the nearest occurrence within ±3 lines wins.
- **Renumbering vs numbers:** a number change is `renumber` when preceded by
  Fig./Table/Eq./Sec./Ref., bracketed (`[23]`, `(13)`), or the first word of a
  heading. Otherwise it is `numeric`; those matter (changed results).
- **Moves:** an equal run must be ≥ 10 tokens with ≥ 6 real words. Otherwise
  shared formulas like "B0 → D−π+" create false moves. Pieces of one block are
  merged. Inside a block, leftover words are re-aligned, and one- or two-word
  coincidental pairings with text outside the block are freed and only kept
  if nothing better is found. A real reorder (e.g. two groups of paragraphs
  swapped) is reported once, for the smaller group.
- A delete/equal/insert sequence crossing substantial unchanged prose is a
  move, even though the delete and insert are only two operations apart.
- **Floats are not running text.** Caption and table lines (with a figure or table object) are aligned only against their paired float. Sync-scroll anchors skip them too.
- **Footnotes are not running text either.** Where a footnote lands depends on page breaks, so in the token stream it interrupted paragraphs and showed up as moves or insert/delete pairs. Footnotes form one stream of their own (in order), and footnote numbers are placeholders like float numbers.
- **Number classification** is `classifyPair()` in `align.ts`. Only whole numbers or ranges (`Figs. 17–19`) in reference positions are `renumber`; decimals or values inside expressions are always `numeric`. Example: `(1.23 ± 0.04)` → `(1.31 ± 0.05)` must be a number change. Citation lists (`[13–15]`, `[8, 21, 33, 34]`, `inCitation()`) are renumbering outside equations; in tables only with a range or three or more entries, and two plain numbers after `=`/`∈` or before a unit are an interval (`[41, 56]◦`).
- **Rotated pages:** orientation comes from `text transform × viewport transform` (`words.ts`). `/Rotate 90` landscape tables are upright on screen but rotated in PDF space.
- **Table superscripts** attach by their *start* x, with the row growing as pieces join (`lines.ts`). Unanchored text rows count as main rows in numbered documents too, so tables build identically with and without line numbers.
- **Captions** ending in "." need caption text and a caption font or nearby graphics (`captionStart()`). "Fig. 23." can start a body line after a wrap.
- **Cropped plots** keep their titles and tick labels as invisible text outside the graphic, sometimes on top of the caption ("spectrum1", "Figure −1−27:"). Small text within 12 pt of a graphic is excluded, and so is text within 60 pt in a font used only inside graphics on that page (`document.ts`).
- **Sideways tables** (`sidewaystable`, no `/Rotate`): rotated text is normally skipped (axis labels), which made whole landscape pages invisible. `sidewaysTurn()` turns a page whose text mostly reads up or down; scanners keep vertical rules too, and only rules horizontal in the analysis frame count as table rules.
- **Standard PDF fonts** only cover WinAnsi; `export/text.ts` spells out Greek letters and arrows for the summary pages. Annotation contents use UTF-16 (`PDFHexString.fromText`), so they need no sanitising.
- **Fit to width:** the default zoom is `null` (fit page width). With fixed
  zoom, line ends can be off-screen; `PaneControl.scrollTo` also scrolls
  horizontally to the target.

- **Tabs by name in scripts.** The sidebar tabs are Changes / Contents /
  Comments; e2e scripts must find them by text, not by index.
- Repeated figure numbers on consecutive pages link continuation pages to
  their first figure (`src/align/continuedFigures.ts`). Captions align by
  continuation order. Graphics use one ObjectMatch for the whole figure.
  Part indices address `figurePanels(doc, match, side)` in reading order.
  Each crop retains its own page for decisions, rendering, marks and exports.
  Caption and fingerprint evidence on continuation pages contributes to the parent.
  For repeated multipart captions, `align/repeatedFigures.ts` compares the
  proximity of independently aligned prose to each occurrence. A remaining
  occurrence needs paired figures on both sides in reading order. Both float
  alignment and object matching use the result. Unique shared fingerprints
  and explicit figure pairing overrides take precedence over this evidence.
  Ordered exact panel fingerprints anchor gaps on single and multi-page figures.
  Surplus copies of shared fingerprints stay separate. Unequal gaps require a
  clear mutual visual match at thumbnail resolution (up to 64 combinations).
  Unresolved alternatives appear separately in the dialog and highlights.
- On a contents page, aligned destination page numbers also identify entries
  without dot leaders, including the final line of a wrapped entry. A following
  page with fewer than five leaders continues the list only from its top, for
  lines in the same page-number column that start like an entry.
- **Order is only a tie-breaker for figures.** Two stronger versions were tried
  and dropped: a bonus for order-preserving pairs, and extending certain pairs
  to their neighbours. Both looked perfect on figures with known fingerprints
  but paired removed figures and overrode better captions in reorganised notes.
  Test pairing changes on heavily rewritten notes and check the pairs by caption.
- **Same number is weak evidence.** Figures, tables and equations of two
  versions often keep a number while the content changed or moved
  (`unrelated()` in `objects.ts`): figures/tables need caption similarity ≥ 0.3,
  or ≥ 0.15 and about the same relative page; equations need formula
  similarity ≥ 0.2 (a short formula never pairs with a long one). Caption
  words are compared without punctuation (`m(D0K+),` = `m(D0K+).`), one-letter
  tokens ignored.
- **Version label.** The file name wins over the title page
  (`resolveLabel` in `app.tsx`, patterns in `src/extract/versionLabel.ts`:
  `v3.5`, `v3_5`, `v4r1`); a hint shows when the title page differs
  (`v1`, `v1.0`, `v1.0.0` count as equal, and so do `v4r1` and `v4.1`). `DocModel.label` stores the
  title-page label, so a change to its patterns needs an `EXTRACT_VERSION` bump.
- **Compare dialog** panels use `flex: none`; otherwise several large panels
  are squeezed instead of scrolling.

## Known limitations / ideas

- Equations are paired by votes and formula similarity only; renumbered or
  split equations in heavily rewritten notes can still be unpaired (the
  "Wrong pair?" dialog only reaches equations that show up as a renumbering).
- Figure registration handles one global shift and scale; a plot re-rendered
  with different relative proportions (axis ranges) still counts as changed.
  The 2% noise allowance for rescaled plots can hide a small real change in a
  plot that was also resized (the 480 px second look catches most of them).
- Two-column layouts: reading order is by rows; columns are not split.
- Display equations: maths token order can give noisy "Edited" entries;
  maybe give equations their own class.
- Broken text layers (browser re-prints with private-use glyphs) are only
  flagged (`quality.ok`). `repairText()` in `src/extract/normalize.ts` is the
  hook for glyph-map learning or OCR.
- Page analysis of 100 pages takes ~7–10 s; text extraction (pdf.js
  `getTextContent`) is now the bulk.
- The single-file build is ~2.6 MB (865 kB gzip): pdf-lib and Temml are the large additions.

## Releases

- `package.json` holds the version (SemVer, 0.x). `vite.config.ts` injects it
  with the git commit and build time (`src/version.ts`, shown next to the title)
  and writes `dist/version.json`; the running app compares itself with it and
  offers a reload.
- User-visible changes go into `CHANGELOG.md` under "Unreleased" as you work (the 0.2.0 section was written at its first release).
- **Every commit that changes the app gets a new version**: a patch (0.6.1)
  for fixes, a minor (0.7.0) for new features. In the same commit, bump
  `package.json` and `package-lock.json` (`npm version X.Y.Z --no-git-tag-version`)
  and move the Unreleased entries into a dated changelog section. Commits that
  only touch tests, docs or CI keep the version.
- After a successful push to `main`, CI deploys the site and publishes a
  `vX.Y.Z` release for each new first-parent commit that changes the package
  version, with the matching changelog section as notes
  (`scripts/release-main.sh`). Other commits are deployed without a release;
  the app offers the reload for them too, because it compares commits.
- To recover a missed release range, run CI and GitHub Pages on `main` with
  `release_base` set to the full SHA immediately before the first missing
  release. GitHub may require a maintainer to push the release tag first if the
  target commit has different workflow files from the current default branch.

## Conventions

- TypeScript strict, Preact function components with hooks; no UI or CSS
  framework. Colours are CSS custom properties in `src/styles.css`, with light
  and dark mode.
- Comments explain *why*, sparingly; match the surrounding density.
- **Keep the documentation up to date in the same change:** `AGENTS.md`
  (architecture table, gotchas, commands), `README.md` (user-facing features)
  and `CHANGELOG.md` ("Unreleased" section) whenever behaviour, commands,
  files or limitations change. Do not leave it for later.
- Commit only when asked. Commits in this repo use the owner's GitHub
  no-reply address (set in the local git config). End messages with the
  `Co-Authored-By` line given by the harness.
- Before pushing: `npm run typecheck && npm test && npm run build`, and run the
  e2e script in Firefox for UI changes. CI runs typecheck, public tests, build
  and the synthetic Firefox smoke test before deploying. Private sample tests
  and any output derived from them stay local.
