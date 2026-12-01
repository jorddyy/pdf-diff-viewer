import type { DocModel, DocObject } from '../extract/types';
import type { Token } from './tokens';

type Pair = [number, number];
interface Series {
  panels: number;
  members: DocObject[];
  terms: Set<string>;
}

function series(doc: DocModel, roots: Map<number, number>): Series[] {
  const counts = new Map<number, number>();
  for (const o of doc.objects) if (o.kind === 'figure') {
    const root = roots.get(o.id) ?? o.id;
    counts.set(root, (counts.get(root) ?? 0) + o.parts.length);
  }
  const groups = new Map<string, Series>();
  for (const [id, panels] of counts) {
    const o = doc.objects[id];
    if (!o.number || panels < 2) continue;
    const words = o.caption.replace(/^fig(?:ure)?\.?\s*\S+\s*/i, '').toLowerCase().match(/[\p{L}\d]+(?:\.\d+)?/gu) ?? [];
    if (words.length < 6) continue;
    // Group repeated caption openings within each edition, allowing an edited ending.
    const key = panels + ' ' + words.slice(0, 6).join(' ');
    const terms = new Set(words.filter(w => w.length > 1));
    const group = groups.get(key);
    if (!group) groups.set(key, { panels, members: [o], terms });
    else {
      group.members.push(o);
      for (const w of group.terms) if (!terms.has(w)) group.terms.delete(w);
    }
  }
  return [...groups.values()].filter(g => g.members.length > 1);
}

function compatible(a: Series, b: Series): boolean {
  if (a.panels !== b.panels) return false;
  let shared = 0;
  for (const w of a.terms) if (b.terms.has(w)) shared++;
  return shared >= 4 && 2 * shared >= 0.4 * (a.terms.size + b.terms.size);
}

// One vote per aligned pair of lines. Isolated matching symbols and numbers
// occur frequently in otherwise unrelated scientific prose.
function bodyLinks(A: DocModel, B: DocModel, ta: Token[], tb: Token[], aToB: Int32Array): Pair[] {
  const counts = new Map<string, number>();
  const pages: Pair[] = [];
  ta.forEach((t, i) => {
    const j = aToB[i];
    if (j < 0 || !/\p{L}{2}/u.test(t.norm)) return;
    const a = A.lines[t.line], b = B.lines[tb[j].line];
    if (a.kind !== 'body' || b.kind !== 'body') return;
    const key = a.id + ':' + b.id;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    if (n === 3) pages.push([a.page, b.page]);
  });
  return pages;
}

// Text halfway between two repetitions gives neither a vote. Bound extrapolation
// beyond the ends by the spacing of the two nearest figures.
function nearest(members: DocObject[], page: number): [number, number] {
  const byDistance = members.map((o, i) => ({ i, d: Math.abs(o.page - page) })).sort((a, b) => a.d - b.d);
  const [a, b] = byDistance;
  const spacing = Math.abs(members[a.i].page - members[b.i].page);
  return [a.i, a.d < spacing ? 1 / (1 + a.d) - 1 / (1 + b.d) : 0];
}

function clearWinner(scores: number[]): number {
  const best = Math.max(...scores);
  const i = scores.indexOf(best);
  const other = Math.max(0, ...scores.filter((_, j) => i !== j));
  return best >= 1 && best >= 2 * other ? i : -1;
}

/** Resolve competing multipart captions using independently aligned prose.
 * A final candidate still needs corresponding figures immediately before and after it. */
export function repeatedFigurePairs(A: DocModel, B: DocModel, rootsA: Map<number, number>, rootsB: Map<number, number>,
  ta: Token[], tb: Token[], aToB: Int32Array, provisional: Pair[]): Pair[] {
  const aa = series(A, rootsA), bb = series(B, rootsB);
  const candidates = aa.flatMap(a => bb.filter(b => compatible(a, b)).map(b => ({ a, b })));
  if (!candidates.length) return [];
  const links = bodyLinks(A, B, ta, tb, aToB);
  const figures = (d: DocModel, roots: Map<number, number>) => d.objects.filter(o => o.kind === 'figure' && o.number && (roots.get(o.id) ?? o.id) === o.id);
  const fa = figures(A, rootsA), fb = figures(B, rootsB);
  const anchor = new Map(provisional);
  const pairs: Pair[] = [];
  for (const { a, b } of candidates) {
    // Several compatible caption templates would make the comparison pool arbitrary.
    if (candidates.some(c => c.a === a && c.b !== b || c.b === b && c.a !== a)) continue;
    const scores = a.members.map(() => b.members.map(() => 0));
    const positionsA = new Map<number, Pair>(), positionsB = new Map<number, Pair>();
    for (const [pa, pb] of links) {
      if (!positionsA.has(pa)) positionsA.set(pa, nearest(a.members, pa));
      if (!positionsB.has(pb)) positionsB.set(pb, nearest(b.members, pb));
      const [i, x] = positionsA.get(pa)!, [j, y] = positionsB.get(pb)!;
      scores[i][j] += Math.min(x, y);
    }
    const usedA = new Set<number>(), usedB = new Set<number>();
    scores.forEach((row, i) => {
      const j = clearWinner(row);
      if (j < 0 || clearWinner(scores.map(r => r[j])) !== i) return;
      usedA.add(i);
      usedB.add(j);
      pairs.push([a.members[i].id, b.members[j].id]);
    });
    if (!usedA.size || a.members.length - usedA.size !== 1 || b.members.length - usedB.size !== 1) continue;
    const left = a.members.find((_, i) => !usedA.has(i))!, right = b.members.find((_, i) => !usedB.has(i))!;
    const x = fa.indexOf(left), y = fb.indexOf(right);
    if ([-1, 1].every(step => {
      const before = fa[x + step], after = fb[y + step];
      return before && after && !a.members.includes(before) && !b.members.includes(after) && anchor.get(before.id) === after.id;
    }))
      pairs.push([left.id, right.id]);
  }
  return pairs;
}
