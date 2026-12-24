import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { BUILD, CHANGELOG_URL, ISSUES_URL, REPO_URL } from '../version';

const External = ({ href, children }: { href: string; children: ComponentChildren }) => (
  <a href={href} target="_blank" rel="noopener">
    {children}
  </a>
);

const LEGEND: [string, string, string][] = [
  ['del', 'removed', 'Only in the old version.'],
  ['ins', 'added', 'Only in the new version.'],
  ['num', '1.4 → 1.7', 'Only a number changed, for example a result or a cut.'],
  ['mv', 'moved', 'The same text, now somewhere else.'],
];

/** How the viewer works: on the welcome page and behind the Help button. */
export function Guide() {
  return (
    <div class="guide">
      <section>
        <h3>What the colours mean</h3>
        <dl class="legend-list">
          {LEGEND.map(([cls, word, text]) => (
            <div key={cls}>
              <dt>
                <mark class={cls}>{word}</mark>
              </dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p>
          Line numbers, page numbers and new line breaks are ignored. Figures are recognised even when their number changed, and get a frame when the plot itself looks different. Changes in numbering are found too, but hidden until you turn on <b>Renumbering</b>.
        </p>
      </section>

      <section>
        <h3>How to use it</h3>
        <ol>
          <li>
            <b>Add the PDFs.</b> Drop two or more versions on the page. With more than two, choose the pair to compare at the top.
          </li>
          <li>
            <b>Go through the list.</b> Click a change to see it in both versions, or press <kbd>j</kbd> and <kbd>k</kbd> to step through them. Click a highlight on a page to find it in the list. The search box finds changes and figures by their words.
          </li>
          <li>
            <b>Look at the figures.</b> <b>Compare</b> puts both plots next to each other, on top of each other, or shows only what differs.
          </li>
          <li>
            <b>Pass it on.</b> <b>Export</b> makes a PDF of the comparison, side by side or as notes in the new version.
          </li>
        </ol>
      </section>

      <section>
        <h3>Following up on a review</h3>
        <p>
          Paste your review in the <b>Comments</b> tab. References such as <code>L123</code>, <code>Figure 4</code>, <code>Table 2</code> or <code>Sec. 4.1</code> are looked up in the new version, so you see where each one went and whether the text there changed. Tick off the comments that are settled.
        </p>
      </section>

      <section>
        <h3>What happens to your PDFs</h3>
        <p>
          They stay on your computer. The comparison runs in this browser tab, and neither the PDFs nor your comments are sent anywhere. The page only contacts its own website, for fonts and to see whether a newer version is online.
        </p>
        <p>
          Your comparisons are kept in this browser, so you can close the tab and continue later. On a shared computer, use <b>Clear stored data</b> on the start page when you are done.
        </p>
      </section>

      <section>
        <h3>Good to know</h3>
        <ul>
          <li>It helps you find changes, but it can miss some or pair things wrongly. Check important numbers in the PDF itself.</li>
          <li>
            If two figures are paired wrongly, <b>Wrong pair?</b> lets you choose the right one. <b>Uncertain match</b> marks the pairs to check first.
          </li>
          <li>Two-column papers can be read in the wrong order, and scanned PDFs without text cannot be compared.</li>
          <li>It is made for a computer screen; a phone is too narrow for two pages.</li>
        </ul>
      </section>

      <section>
        <h3>Keyboard</h3>
        <dl class="keys">
          <div>
            <dt>
              <kbd>j</kbd> <kbd>k</kbd>
            </dt>
            <dd>next and previous change, or figure while comparing</dd>
          </div>
          <div>
            <dt>
              <kbd>/</kbd>
            </dt>
            <dd>search the changes</dd>
          </div>
          <div>
            <dt>
              <kbd>g</kbd>
            </dt>
            <dd>go to a page</dd>
          </div>
          <div>
            <dt>
              <kbd>1</kbd> to <kbd>4</kbd>
            </dt>
            <dd>switch views while comparing a figure</dd>
          </div>
          <div>
            <dt>
              <kbd>Esc</kbd>
            </dt>
            <dd>close a window or clear the selection</dd>
          </div>
        </dl>
      </section>

      <section class="about">
        <h3>About</h3>
        <p>
          Made for LHCb analysis notes and paper drafts, as a personal project and not an official LHCb tool. The <External href={REPO_URL}>source code</External> is public. This is version {BUILD.version}; see <External href={CHANGELOG_URL}>what changed</External>.
        </p>
        <p>
          Found a problem or missing something? <External href={ISSUES_URL}>Report it on GitHub</External>. Anyone can read those reports, so please leave out internal documents, screenshots and results.
        </p>
      </section>
    </div>
  );
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    body.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="modal help" role="dialog" aria-label="Help" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <strong>Help</strong>
          <button class="btn icon" title="Close (Esc)" onClick={onClose}>
            ×
          </button>
        </div>
        <div class="modal-body" tabIndex={-1} ref={body}>
          <Guide />
        </div>
      </div>
    </div>
  );
}
