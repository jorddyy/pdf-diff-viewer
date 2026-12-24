import type { Alignment } from '../align/align';
import type { DocModel } from '../extract/types';
import type { Entry } from './ChangeList';

/** One spelling for what looks the same: case, ligatures, dashes and spaces. */
export function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ');
}

/**
 * What the search box looks through, per entry: everything the list shows, the
 * complete text of a change (the list shortens long ones) and the captions of
 * a figure in both versions.
 */
export function searchTexts(entries: Entry[], A: DocModel, B: DocModel, al: Alignment): Map<string, string> {
  const words = (doc: DocModel, tokens: Alignment['tokensA'], group: number[]) => group.flatMap((t) => tokens[t].words.map((w) => doc.words[w].text)).join(' ');
  const out = new Map<string, string>();
  for (const e of entries) {
    const parts: (string | undefined)[] = [];
    if (e.type === 'renum') parts.push(e.label);
    else if (e.type === 'figure') parts.push(e.fig.title, e.fig.caption, ...(e.fig.captions ?? []));
    else {
      const c = e.change;
      const shown = (segs: typeof c.aSegs) => segs.map((s) => s.text).join(' ');
      parts.push(c.label, shown(c.aSegs), shown(c.bSegs), words(A, al.tokensA, c.aTokens), words(B, al.tokensB, c.bTokens));
    }
    // A separator, so that nothing is found across two texts.
    out.set(e.key, fold(parts.filter(Boolean).join(' \n\u0000 ')));
  }
  return out;
}

/** Mark the searched words in the list (CSS Custom Highlight API; nothing happens without it). */
export function markFound(list: HTMLElement | null, query: string): void {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return;
  CSS.highlights.delete('found');
  const q = fold(query).trim();
  if (!list || !q) return;
  const ranges: Range[] = [];
  const walk = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = n.nodeValue!.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-');
    // Lowercasing changed the length (rare letters): positions no longer fit.
    if (text.length !== n.nodeValue!.length || n.parentElement?.closest('button, .badge, .sec, .pages')) continue;
    for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
      const r = new Range();
      r.setStart(n, i);
      r.setEnd(n, i + q.length);
      ranges.push(r);
    }
  }
  if (ranges.length) CSS.highlights.set('found', new Highlight(...ranges));
}
