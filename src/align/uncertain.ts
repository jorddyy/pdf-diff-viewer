import type { DocModel, DocObject } from '../extract/types';
import type { ObjectMatch } from './objects';

/** Another pairing fits "as well" when its captions agree at most this much less (Dice, 0–1). */
const MARGIN = 0.06;
/** Captions less alike than this are not a candidate at all. */
const RIVAL = 0.3;
/** Captions this alike are practically unchanged. */
const SAME = 0.9;

/**
 * Caption words including single characters: "Run 1" and "Run 2", or panels
 * for K and π, are often the only difference between two figures of a series.
 */
function captionWords(o: DocObject): Map<string, number> {
  const words = new Map<string, number>();
  const text = o.caption.toLowerCase().replace(/^(figure|fig\.)\s*\S+/, '').replace(/\(\d+\)/g, ' ');
  for (const w of text.match(/[^\s.,;:()[\]]+/g) ?? []) words.set(w, (words.get(w) ?? 0) + 1);
  return words;
}

/**
 * Find figure pairs that rest on the caption alone while another figure's
 * caption fits about as well, and list those alternatives. The pairing itself
 * stays as it is. `settledA`/`settledB` are objects the user decided on.
 */
export function markUncertain(matches: ObjectMatch[], A: DocModel, B: DocModel, settledA: Set<number>, settledB: Set<number>): void {
  const figures = matches.filter((m) => m.kind === 'figure' && !(m.a !== null && settledA.has(m.a)) && !(m.b !== null && settledB.has(m.b)));
  // A shared fingerprint proves the pair, so its figures are no alternative for others either.
  const open = figures.flatMap((m) => (m.a !== null && m.b !== null && !m.parts.some((p) => p.sameHash) ? [{ m, a: m.a, b: m.b }] : []));
  if (!open.length) return;
  const removed = figures.flatMap((m) => (m.b === null ? [m.a!] : []));
  const added = figures.flatMap((m) => (m.a === null ? [m.b!] : []));

  const bags = new Map<DocObject, { words: Map<string, number>; n: number }>();
  const bag = (o: DocObject) => {
    let x = bags.get(o);
    if (!x) {
      const words = captionWords(o);
      bags.set(o, (x = { words, n: [...words.values()].reduce((s, c) => s + c, 0) }));
    }
    return x;
  };
  const similarity = (a: number, b: number) => {
    const x = bag(A.objects[a]);
    const y = bag(B.objects[b]);
    if (x.n < 4 || y.n < 4) return 0;
    let shared = 0;
    for (const [w, c] of x.words) shared += Math.min(c, y.words.get(w) ?? 0);
    return (2 * shared) / (x.n + y.n);
  };

  // In a long caption the one word that tells two figures apart hardly changes the similarity:
  // look for a word that both captions of this pair have, and neither caption of the other pair.
  const ownWord = (p: { a: number; b: number }, q: { a: number; b: number }) => {
    const [a, b, c, d] = [A.objects[p.a], B.objects[p.b], A.objects[q.a], B.objects[q.b]].map((o) => bag(o).words);
    return [...a.keys()].some((w) => b.has(w) && !c.has(w) && !d.has(w));
  };

  for (const x of open) {
    const { m, a, b } = x;
    const own = similarity(a, b);
    const rivals: { a: number; b: number; score: number }[] = [];
    // A figure left without counterpart could take the place of either side.
    const consider = (oa: number, ob: number) => {
      const score = similarity(oa, ob);
      if (score >= RIVAL && own - score <= MARGIN) rivals.push({ a: oa, b: ob, score });
    };
    for (const o of added) consider(a, o);
    for (const o of removed) consider(o, b);
    // Two pairs could exchange partners. Unchanged captions in unchanged order leave no doubt, however alike.
    for (const z of open) {
      if (z === x) continue;
      const crossed = (a - z.a) * (b - z.b) < 0;
      if (own >= SAME && !crossed) continue;
      const [u, v] = [similarity(a, z.b), similarity(z.a, b)];
      if (Math.min(u, v) < RIVAL || (own + similarity(z.a, z.b) - u - v) / 2 > MARGIN) continue;
      if (!(ownWord(x, z) && ownWord(z, x))) rivals.push({ a, b: z.b, score: u });
    }
    if (rivals.length) m.alternatives = rivals.sort((r, s) => s.score - r.score).map((r) => ({ a: r.a, b: r.b }));
  }
}
