# Changelog

All notable changes to the PDF diff viewer. Versions follow
[Semantic Versioning](https://semver.org/) (0.x: the interface may still change);
the format follows [Keep a Changelog](https://keepachangelog.com/).
The running version is shown next to the title in the app (hover for the commit).

## [Unreleased]

## [0.9.1] - 2026-12-24

### Fixed
- "Compare" right after a reload did nothing while the PDFs were still opening.
  The figure now opens as soon as they are ready.
- A tab, filter, zoom level or done tick chosen just before a reload could be
  lost. Clicks are now saved at once.
- Reloading again while a comparison was still opening could lose the scroll
  position.

## [0.9.0] - 2026-12-24

### Added
- The sidebar can be made wider or narrower: drag its edge, or select the edge
  and use the arrow keys. A double click resets it. The width is remembered.
- A search box above the change list. It finds changes by their old or new
  text and figures by their caption in either version. `/` goes to the box,
  Enter and Shift+Enter step through the results, Esc clears it.
- Previous and next buttons in the Compare window (also `k` and `j`), so all
  figures can be checked without closing it. The chosen view stays.

### Changed
- The Compare window keeps its width and position, so its buttons stay in the
  same place.

## [0.8.0] - 2026-12-24

### Added
- A welcome page that explains what the viewer does, how to use it, what
  happens to your PDFs and what to watch out for. The same text is behind the
  new Help button while comparing.
- "Try an example" opens two versions of an invented note with a few review
  comments, so you can look around without PDFs of your own.

### Changed
- The caption of an added or removed figure is part of the figure's entry
  instead of a second entry.
- Long file names no longer push the header onto a second row. Files without a
  version number are shown by the part of the name that differs.

### Fixed
- `g` (go to page) also works when the change list is empty or still loading.
- If a plot or its difference cannot be drawn, the Compare window says so and
  offers to try again. It used to keep waiting.
- `j` and `k` no longer change the selection behind an open window.

## [0.7.0] - 2026-12-24

### Added
- Figure pairs that rest on the caption alone are marked "Uncertain match" when
  another figure's caption fits about as well. The entry names the
  alternatives: select it to pair one of them instead, or keep the pair. The
  Compare dialog and the PDF exports mention it too.

### Changed
- After choosing another pair for a figure, its entry stays selected.

## [0.6.1] - 2026-12-24

### Fixed
- Figures with (almost) the same caption keep their order. When all plots were
  drawn again, neighbours in such a series could be paired crosswise.
- Words that agree by chance inside rewritten paragraphs no longer count as
  unchanged. Highlights of rewritten text are less scattered, and more moved
  text is recognised as moved.
- References to a panel ("Fig. 53(d)"), to subsections and to ranges broken
  across lines are listed under Renumbering, not under Numbers.
- A last contents page with only a few entries is recognised as contents.
- A year at the end of a line in the bibliography, such as "(2014)", is no
  longer taken for an equation number.

## [0.6.0] - 2026-12-01

### Fixed
- Multipart figures with repeated captions can now follow the surrounding prose
  when sections move or figures are renumbered.
- Panels of a numbered figure are paired across continuation pages. Moving a
  page break keeps corresponding panels together in Compare, page highlights
  and PDF exports. The dialog shows the source page on each side.
- Continuation panels can identify a renumbered figure. Insertions and extra
  copies of a panel no longer shift edited panels onto unrelated counterparts.
  Ambiguous panels can be paired by visual similarity or shown separately.
- Wrapped and unnumbered contents entries are recognised by their layout.
  Changes in the length of dot leaders no longer highlight the dots.
- Version labels with a release number (`v4r1`, `v4r2`, LHCb style) are read
  in full from file names and title pages; they showed as `v4 → v4`.
- Scrolling to a page with many plots no longer stutters in Firefox. Each
  font embedded in a plot made the browser lay out the whole page again.
- The figure compare dialog opens much faster and no longer freezes the
  browser: each page is drawn once for all its panels, and difference images
  are computed in the background only when Difference is chosen.

### Changed
- GitHub publishes a release for each commit added directly to the history of
  `main` after the push passes CI.
- Visible pages in both panes take priority during scrolling and paint
  progressively on first visit. Recent pages can reuse a cached preview or
  the full bitmap of a slow page.
- The change list uses the page's highlight colours: light tints in the
  snippets and full colour for the selected entry, number changes in orange and
  renumbering in grey (they were red and green), moved text with the page's
  faint tint and dotted underline.

## [0.5.1] - 2026-10-19

### Changed
- PDF exports use the same highlights as the viewer: the lighter tints, kept
  within their own line, and one block per display formula. The side-by-side
  export multiplies its tints with the page (text under a highlight keeps its
  contrast) and underlines moved text with dots; the annotated export colours
  changed text green like the viewer (the note still says "Changed. Was: …") and
  marks moved text with an underline annotation.

## [0.5.0] - 2026-10-19

### Changed
- Calmer page highlights: lighter tints, the selected change in full colour with
  a bar in the margin instead of a blue outline around every line, and the other
  highlights fade a little while a change is selected. `Esc` clears the selection.

### Fixed
- Highlights of lines with super- or subscripts reached into the lines above and
  below, and display formulas got darker patches where their pieces overlapped.

## [0.4.1] - 2026-10-17

### Fixed
- Compare dialog of a figure that is new (or removed): only its first panel was
  shown; all its panels are shown now.

## [0.4.0] - 2026-10-17

### Changed
- Figure comparison results are remembered in the browser: reopening a comparison
  (or reloading the page) shows figure changes at once instead of rendering every
  figure again. "Clear stored data" removes them as well.

### Fixed
- Figures whose plots changed only a little (contours shifted with a new
  result, a moved data point, a rescaled colour bar, an edited legend) were
  reported as unchanged. Panels are now compared in colour, and close calls get
  a second look at twice the resolution.
- A figure whose panels were rearranged or resized (for example a 2 × 2 grid made
  one column) is reported as changed, even when the graphics are byte-identical.
- Figure comparison takes far less main-thread time, so the page stays
  responsive while figures are compared.
- Pages with a table set sideways (`sidewaystable`) were skipped entirely; their
  text is now compared and highlighted in place.
- Citation lists such as `[13–15]` or `[8, 21, 33]` that only shifted are
  reported as renumbering, not as number changes.
- Footnotes no longer cause false "moved" entries or insert/delete pairs when a
  page break moves them, and renumbered footnotes are not changes.
- Hidden labels of cropped plots no longer stick to caption words
  ("spectrum1") or garble a caption's number.
- Long tables without inner rules are recognised as tables, so their rows are
  not mistaken for running text.
- Asymmetric uncertainties read `+0.31−0.27` in the change list instead of
  `+0−0..3127`; footnote and affiliation marks are no longer glued to words.
- `≠` typeset two ways, or a space shifted next to a math accent, is no longer a change.
- Moved paragraphs are marked completely instead of from the first word that
  the plain diff happened to pair elsewhere.
- Compare dialog: in Firefox, figures with several large panels ran off the bottom of
  the window and could not be scrolled. The dialog now fits the window and scrolls
  (also with Page Down and the arrow keys).

## [0.3.0] - 2026-10-09

### Added
- "← Back" button (and Alt+←, mouse back button) after following a link inside the PDF.
- **Equations** filter: edits inside display equations are their own class
  (number-only changes stay under Numbers).
- "Wrong pair?" / "Pair with…" on a selected figure or renumbering entry: choose
  which figure, table or equation belongs together, or none. Saved with the comparison.
- Pushing a `v*` tag creates the GitHub release from this changelog.
- Main-branch and pull-request CI with public tests and a Firefox smoke test using
  invented PDFs; internal sample tests remain local.
- Synthetic PDF integration tests for exact diff results, reflow, renumbering,
  paragraph moves, removed pages and verification of both exported PDF formats.

### Fixed
- Swapping adjacent paragraphs is reported as a move instead of silently
  treating the reordered text as unchanged.
- PDF workers are released after closing documents and after failed loads;
  opening a comparison no longer leaks a late-arriving display handle.
- Failed figure comparisons show a visible note while keeping the affected
  figures unclassified, instead of reporting false changes or an unhandled error.
- A failed PDF can be loaded again without removing its version first; the
  chosen pair keeps it, and a failed load no longer gets analysis results later.
- Switching comparisons clears the comment undo action and pending scroll
  restoration, so they cannot affect a different comparison.

### Changed
- Figure comparison tolerates a plot that was re-rendered at a slightly different size.

## [0.2.0] - 2026-10-09

### Added
- Links inside the PDF work again (Figure, Table, Section, references, table of
  contents, URLs), drawn with the border colour of the PDF. A click on a link
  wins over a highlight underneath; Alt-click selects the highlight.
- **Contents** tab: section outline with the number of changes per section,
  new and removed sections marked; click shows the section in both panes and
  the current section follows scrolling.
- LaTeX in review comments, quotes and replies is typeset (`$…$`, `$$…$$`).
- The comments list shows the proponents' replies.
- Version number next to the title, with a link to these release notes, and an
  "Update available" button when a newer build is deployed.

### Changed
- The version label comes from the file name first; the title page is the
  fallback. A hint appears when the title page names a different version.
- The compare dialog scrolls when several large panels changed.
- "Moved from page X" is no longer reported for floats; moves are shown compactly.

### Fixed
- Figures, tables and equations with the same number but unrelated content are
  no longer paired; extended or reworded captions still find their partner,
  and series such as zoomed views keep their order. Equations are only paired
  by number when their formulas look alike.

## [0.1.0] - 2026-10-03

### Added
- First public version: side-by-side diff of two PDF versions with
  line-number-aware text alignment, figure comparison (side by side, blink,
  difference, swipe), review-comment tracking across versions, saved
  comparisons in the browser, and export to a side-by-side PDF or an annotated PDF.
