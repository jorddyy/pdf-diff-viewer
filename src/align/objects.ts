import type { DocModel, DocObject, ObjectKind, Rect } from '../extract/types';
import { continuedFigures, figureRoots } from './continuedFigures';
import { TokState, type Alignment } from './align';
import { markUncertain } from './uncertain';

export type FigureStatus = 'identical' | 'changed' | 'pending' | 'added' | 'removed';

export interface PartMatch {
  a: number | null;
  b: number | null;
  /** Equal fingerprints: certainly identical without rendering. */
  sameHash: boolean;
  /** Fraction of ink that differs, once compared visually. */
  diff?: number;
  /** A one-sided candidate with potential counterparts but insufficient pairing evidence. */
  unresolved?: boolean;
}

export interface ObjectMatch {
  id: number;
  kind: ObjectKind;
  a: number | null;
  b: number | null;
  score: number;
  renumbered: boolean;
  captionChanged: boolean;
  /** Figures only. */
  status: FigureStatus;
  parts: PartMatch[];
  /** Figures only: some panel is placed at another size (a 2 × 2 grid made one column). */
  resized?: boolean;
  /** Figures only: the match is uncertain, these pairs of objects fit about as well (best first). */
  alternatives?: { a: number; b: number }[];
  /** Additional page-local objects belonging to this logical figure, in reading order. */
  continuations?: { a: number[]; b: number[] };
}

/**
 * A pairing chosen by the user (identified by kind and number, so it survives
 * re-analysis). Both numbers: these two belong together. One side null: that
 * object has no counterpart.
 */
export interface PairOverride {
  kind: ObjectKind;
  a: string | null;
  b: string | null;
}

export interface SectionMatch {
  a: number | null;
  b: number | null;
}

/**
 * Pair figures, tables and equations of two versions. Captions are matched
 * through the text alignment (so renumbered and moved floats are found);
 * figures whose graphics are byte-identical are matched even when the caption
 * was rewritten; the number is the last resort.
 */
export function matchObjects(A: DocModel, B: DocModel, al: Alignment, overrides: PairOverride[] = []): ObjectMatch[] {
  const nextA = continuedFigures(A);
  const nextB = continuedFigures(B);
  const rootsA = figureRoots(nextA);
  const rootsB = figureRoots(nextB);
  const parentA = (id: number) => rootsA.get(id) ?? id;
  const parentB = (id: number) => rootsB.get(id) ?? id;
  const votes = new Map<number, Map<number, number>>();
  const sizeA = new Map<number, number>();
  const sizeB = new Map<number, number>();
  al.tokensA.forEach((t, i) => {
    const localA = A.lines[t.line].object;
    if (localA < 0) return;
    const oa = parentA(localA);
    sizeA.set(oa, (sizeA.get(oa) ?? 0) + 1);
    const j = al.aToB[i];
    if (j < 0) return;
    const localB = B.lines[al.tokensB[j].line].object;
    if (localB < 0) return;
    const ob = parentB(localB);
    if (A.objects[oa].kind !== B.objects[ob].kind) return;
    let m = votes.get(oa);
    if (!m) votes.set(oa, (m = new Map()));
    m.set(ob, (m.get(ob) ?? 0) + 1);
  });
  al.tokensB.forEach((t) => {
    const localB = B.lines[t.line].object;
    if (localB >= 0) {
      const ob = parentB(localB);
      sizeB.set(ob, (sizeB.get(ob) ?? 0) + 1);
    }
  });

  const cands: { a: number; b: number; score: number }[] = [];
  for (const [a, m] of votes) {
    for (const [b, n] of m) {
      const sa = sizeA.get(a) ?? 1;
      const sb = sizeB.get(b) ?? 1;
      let score = n / Math.max(sa, sb);
      // A caption that was reworded and extended: a good share of the old words still found in it.
      if (score < 0.25 && n >= 5 && n / Math.min(sa, sb) >= 0.35) score = 0.25;
      cands.push({ a, b, score });
    }
  }
  // Byte-identical figure graphics.
  const hashes = (doc: DocModel, parent: (id: number) => number) => {
    const owners = new Map<string, Set<number>>();
    for (const o of doc.objects) if (o.kind === 'figure') for (const h of o.hashes) {
      if (!h) continue;
      let ids = owners.get(h);
      if (!ids) owners.set(h, (ids = new Set()));
      ids.add(parent(o.id));
    }
    return owners;
  };
  const hashA = hashes(A, parentA);
  const hashB = hashes(B, parentB);
  const hashPairs = new Set<string>();
  for (const [h, aa] of hashA) {
    const bb = hashB.get(h);
    // A repeated background or logo is too weak to identify a figure.
    if (!bb || aa.size !== 1 || bb.size !== 1) continue;
    const a = aa.values().next().value!;
    const b = bb.values().next().value!;
    const key = `${a}:${b}`;
    if (!hashPairs.has(key)) {
      cands.push({ a, b, score: 0.6 });
      hashPairs.add(key);
    }
  }
  for (const [a, b] of al.contextualFigures ?? []) cands.push({ a, b, score: 1 });
  cands.sort((x, y) => y.score - x.score);

  const tailsA = new Set(nextA.values());
  const tailsB = new Set(nextB.values());
  const usedA = new Set(tailsA);
  const usedB = new Set(tailsB);
  const pairs: [number, number, number][] = [];
  const settledA = new Set<number>();
  const settledB = new Set<number>();
  // The user's choices come first and keep their objects out of the automatic matching.
  const find = (doc: DocModel, kind: ObjectKind, number: string) => doc.objects.find((o) => o.kind === kind && o.number === number);
  for (const ov of overrides) {
    const oa = ov.a ? find(A, ov.kind, ov.a) : undefined;
    const ob = ov.b ? find(B, ov.kind, ov.b) : undefined;
    if (oa) usedA.add(oa.id), settledA.add(oa.id);
    if (ob) usedB.add(ob.id), settledB.add(ob.id);
    if (oa && ob) {
      pairs.push([oa.id, ob.id, 1]);
    }
  }
  for (const c of cands) {
    if (c.score < 0.25 || usedA.has(c.a) || usedB.has(c.b)) continue;
    usedA.add(c.a);
    usedB.add(c.b);
    pairs.push([c.a, c.b, c.score]);
  }
  // Captions rewritten so much that the alignment found little: similar wording, in order.
  const loose: { a: number; b: number; score: number }[] = [];
  for (const oa of A.objects) {
    if (usedA.has(oa.id) || oa.kind === 'equation' || !oa.caption) continue;
    for (const ob of B.objects) {
      if (usedB.has(ob.id) || ob.kind !== oa.kind || !ob.caption) continue;
      const s = captionSimilarity(oa, ob);
      if (s >= 0.4) loose.push({ a: oa.id, b: ob.id, score: s - 0.05 * Math.abs(oa.page / A.numPages - ob.page / B.numPages) });
    }
  }
  loose.sort((x, y) => y.score - x.score);
  const chosen: [number, number][] = [];
  for (const c of loose) {
    if (usedA.has(c.a) || usedB.has(c.b)) continue;
    usedA.add(c.a);
    usedB.add(c.b);
    chosen.push([c.a, c.b]);
  }
  // Similar captions of one series (zoomed views, ...) keep their order.
  chosen.sort((x, y) => x[0] - y[0]);
  const sim = (a: number, b: number) => captionSimilarity(A.objects[a], B.objects[b]) >= 0.4;
  for (let i = 0; i < chosen.length; i++)
    for (let j = i + 1; j < chosen.length; j++)
      if (chosen[i][1] > chosen[j][1] && sim(chosen[i][0], chosen[j][1]) && sim(chosen[j][0], chosen[i][1]))
        [chosen[i][1], chosen[j][1]] = [chosen[j][1], chosen[i][1]];
  for (const [a, b] of chosen) pairs.push([a, b, 0]);
  // Same kind and number, both still unmatched.
  for (const oa of A.objects) {
    if (usedA.has(oa.id) || !oa.number) continue;
    const ob = B.objects.find((o) => !usedB.has(o.id) && o.kind === oa.kind && o.number === oa.number && !unrelated(oa, o, A, B));
    if (!ob) continue;
    usedA.add(oa.id);
    usedB.add(ob.id);
    pairs.push([oa.id, ob.id, 0]);
  }

  // Un-numbered graphics (logos, continued floats): same page, overlapping position.
  for (const oa of A.objects) {
    if (usedA.has(oa.id) || oa.kind !== 'figure' || oa.number) continue;
    const ob = B.objects.find((o) => !usedB.has(o.id) && o.kind === 'figure' && !o.number && o.page === oa.page && overlap(o.box, oa.box) > 0.5);
    if (!ob) continue;
    usedA.add(oa.id);
    usedB.add(ob.id);
    pairs.push([oa.id, ob.id, 0]);
  }

  const out: ObjectMatch[] = [];
  const linesA = changedLines(al, 'a');
  const linesB = changedLines(al, 'b');
  const changedA = (o: number) => A.objects[o].lines.some((l) => linesA.has(l));
  const changedB = (o: number) => B.objects[o].lines.some((l) => linesB.has(l));
  for (const [a, b, score] of pairs) {
    const oa = A.objects[a];
    const ob = B.objects[b];
    out.push({
      id: 0,
      kind: oa.kind,
      a,
      b,
      score,
      renumbered: oa.number !== ob.number,
      captionChanged: changedA(a) || changedB(b),
      status: oa.kind === 'figure' ? 'pending' : 'identical',
      parts: [],
    });
  }
  const pairedA = new Set(pairs.map((p) => p[0]));
  const pairedB = new Set(pairs.map((p) => p[1]));
  for (const o of A.objects) if (!pairedA.has(o.id) && !tailsA.has(o.id)) out.push(single(o.kind, o.id, null));
  for (const o of B.objects) if (!pairedB.has(o.id) && !tailsB.has(o.id)) out.push(single(o.kind, null, o.id));
  for (const m of out) {
    if (m.kind !== 'figure') continue;
    const a = continuationIds(nextA, m.a);
    const b = continuationIds(nextB, m.b);
    if (a.length || b.length) m.continuations = { a, b };
    const panelsA = figurePanels(A, m, 'a');
    const panelsB = figurePanels(B, m, 'b');
    m.parts = matchParts(panelsA, panelsB);
    if (m.status !== 'pending') continue;
    m.captionChanged ||= a.some(changedA) || b.some(changedB);
    m.resized = resized({ parts: panelsA.map((p) => p.rect) }, { parts: panelsB.map((p) => p.rect) }, m.parts);
    if (m.parts.length && m.parts.every((p) => p.sameHash)) m.status = m.resized ? 'changed' : 'identical';
  }
  markUncertain(out, A, B, settledA, settledB);
  // Order by position in the new version (removed objects by their old position).
  const pos = (m: ObjectMatch) => (m.b !== null ? B.objects[m.b].page * 1e4 + B.objects[m.b].box[1] : A.objects[m.a!].page * 1e4 + A.objects[m.a!].box[1] - 0.5);
  out.sort((x, y) => pos(x) - pos(y));
  out.forEach((m, i) => (m.id = i));
  return out;
}

function continuationIds(next: Map<number, number>, root: number | null): number[] {
  const ids: number[] = [];
  for (let id = root === null ? undefined : next.get(root); id !== undefined; id = next.get(id)) ids.push(id);
  return ids;
}

export interface FigurePanel {
  page: number;
  rect: Rect;
  hash: string;
}

/** PartMatch indices address this whole-figure list. Each crop belongs to its own PDF page. */
export function figurePanels(doc: DocModel, match: ObjectMatch, side: 'a' | 'b', fallbackToBox = false): FigurePanel[] {
  const root = match[side];
  if (root === null) return [];
  const ids = [root, ...(match.continuations?.[side] ?? [])];
  const panels = ids.flatMap((id) => {
    const o = doc.objects[id];
    return o.parts.map((rect, i) => ({ page: o.page, rect, hash: o.hashes[i] ?? '' }));
  });
  if (fallbackToBox && !panels.length) {
    const o = doc.objects[root];
    return [{ page: o.page, rect: o.box, hash: '' }];
  }
  return panels;
}

/** Some panel's width or height differs by more than 10% between the versions. */
export function resized(oa: Pick<DocObject, 'parts'>, ob: Pick<DocObject, 'parts'>, parts: PartMatch[]): boolean {
  const off = (x: number, y: number) => Math.abs(x - y) > 0.1 * Math.max(x, y);
  return parts.some((p) => {
    if (p.a === null || p.b === null) return false;
    const [ra, rb] = [oa.parts[p.a], ob.parts[p.b]];
    return off(ra[2] - ra[0], rb[2] - rb[0]) || off(ra[3] - ra[1], rb[3] - rb[1]);
  });
}

function words(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of s.toLowerCase().replace(/^(figure|table|fig\.)\s*\S+/, '').replace(/\(\d+\)/g, ' ').match(/[^\s.,;:()[\]]+/g) ?? []) if (t.length > 1) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

/** Shared caption words (Dice); 0 when a caption is too short to tell. */
export function captionSimilarity(a: DocObject, b: DocObject): number {
  const x = words(a.caption);
  const y = words(b.caption);
  const nx = [...x.values()].reduce((s, c) => s + c, 0);
  const ny = [...y.values()].reduce((s, c) => s + c, 0);
  if (nx < 4 || ny < 4) return 0;
  let inter = 0;
  for (const [k, c] of x) inter += Math.min(c, y.get(k) ?? 0);
  return (2 * inter) / (nx + ny);
}

/** Figures and tables with the same number but different captions and places: a coincidence. */
function unrelated(a: DocObject, b: DocObject, A: DocModel, B: DocModel): boolean {
  const nx = words(a.caption).size;
  const ny = words(b.caption).size;
  // A short formula against a long one is not the same formula.
  if (a.kind === 'equation' && (nx < 4) !== (ny < 4)) return true;
  if (nx < 4 || ny < 4) return false;
  const sim = captionSimilarity(a, b);
  // Equation numbers shift all the time, so the place says nothing: only the formula counts.
  if (a.kind === 'equation') return sim < 0.2;
  // Same number is enough evidence only when the captions agree or the object sits at the same place.
  const moved = Math.abs(a.page / A.numPages - b.page / B.numPages);
  return sim < 0.15 || (sim < 0.3 && moved > 0.04);
}

/** Intersection over union of two boxes. */
function overlap(a: number[], b: number[]): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter);
}

function single(kind: ObjectKind, a: number | null, b: number | null): ObjectMatch {
  return {
    id: 0,
    kind,
    a,
    b,
    score: 0,
    renumbered: false,
    captionChanged: false,
    status: a === null ? 'added' : 'removed',
    parts: [],
  };
}

/** Lines with a change other than renumbering. */
function changedLines(al: Alignment, side: 'a' | 'b'): Set<number> {
  const tokens = side === 'a' ? al.tokensA : al.tokensB;
  const state = side === 'a' ? al.aState : al.bState;
  const change = side === 'a' ? al.aChange : al.bChange;
  const out = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    if (state[i] === TokState.Equal) continue;
    const c = al.changes[change[i]];
    if (c && c.cls !== 'renumber') out.add(tokens[i].line);
  }
  return out;
}

/** Pair sub-figures: equal fingerprints first, then reading order. */
function matchParts(pa: FigurePanel[], pb: FigurePanel[]): PartMatch[] {
  const out: PartMatch[] = [];
  const usedB = new Set<number>();
  const matchedA = new Set<number>();
  pa.forEach(({ hash: h }, i) => {
    if (!h) return;
    const j = pb.findIndex((p, k) => p.hash === h && !usedB.has(k));
    if (j < 0) return;
    usedB.add(j);
    matchedA.add(i);
    out.push({ a: i, b: j, sameHash: true });
  });
  // Extra copies of a shared fingerprint have already been accounted for.
  // They cannot be the edited version of a different graphic.
  const shared = new Set(out.map(p => pa[p.a!].hash));
  const eligible = (panels: FigurePanel[], start: number, end: number) => {
    const ids: number[] = [];
    for (let i = start; i < end; i++) if (!shared.has(panels[i].hash)) ids.push(i);
    return ids;
  };
  if (out.every((p, i) => !i || p.b! > out[i - 1].b!)) {
    let a = 0, b = 0;
    for (const end of [...out, { a: pa.length, b: pb.length }]) {
      const x = eligible(pa, a, end.a!);
      const y = eligible(pb, b, end.b!);
      if (x.length === y.length) {
        x.forEach((id, k) => {
          matchedA.add(id);
          usedB.add(y[k]);
          out.push({ a: id, b: y[k], sameHash: false });
        });
      }
      a = end.a! + 1;
      b = end.b! + 1;
    }
  }
  const restA = pa.map((_, i) => i).filter(i => !matchedA.has(i));
  const restB = pb.map((_, i) => i).filter(i => !usedB.has(i));
  const ambiguous = restA.some(i => !shared.has(pa[i].hash)) && restB.some(i => !shared.has(pb[i].hash));
  for (const i of restA) {
    const part: PartMatch = { a: i, b: null, sameHash: false };
    if (ambiguous && !shared.has(pa[i].hash)) part.unresolved = true;
    out.push(part);
  }
  for (const i of restB) {
    const part: PartMatch = { a: null, b: i, sameHash: false };
    if (ambiguous && !shared.has(pb[i].hash)) part.unresolved = true;
    out.push(part);
  }
  return out.sort(panelOrder);
}

function panelOrder(x: PartMatch, y: PartMatch): number {
  return (x.b ?? Infinity) - (y.b ?? Infinity) || (x.a ?? Infinity) - (y.a ?? Infinity);
}

/** Combine image-backed pairs with structural matches, retaining ambiguity when both sides have leftovers. */
export function resolvePanelMatches(parts: PartMatch[], confirmed: [number, number][]): PartMatch[] {
  const takenA = new Set(confirmed.map(([a]) => a));
  const takenB = new Set(confirmed.map(([, b]) => b));
  const remaining = parts.filter(p => !p.unresolved ||
    !(p.a !== null && takenA.has(p.a) || p.b !== null && takenB.has(p.b)));
  const ambiguous = remaining.some(p => p.unresolved && p.a !== null) && remaining.some(p => p.unresolved && p.b !== null);
  const out = remaining.map(p => !ambiguous && p.unresolved ? { a: p.a, b: p.b, sameHash: false } : p);
  for (const [a, b] of confirmed) out.push({ a, b, sameHash: false });
  return out.sort(panelOrder);
}

/** Pair section headings through the alignment of their text. */
export function matchSections(A: DocModel, B: DocModel, al: Alignment): SectionMatch[] {
  const out: SectionMatch[] = [];
  const usedB = new Set<number>();
  for (const sa of A.sections) {
    const votes = new Map<number, number>();
    al.tokensA.forEach((t, i) => {
      if (t.line !== sa.line || al.aToB[i] < 0) return;
      const lb = B.lines[al.tokensB[al.aToB[i]].line];
      const sb = B.sections.findIndex((s) => s.line === lb.id);
      if (sb >= 0) votes.set(sb, (votes.get(sb) ?? 0) + 1);
    });
    const best = [...votes].sort((x, y) => y[1] - x[1])[0];
    if (best && !usedB.has(best[0])) {
      usedB.add(best[0]);
      out.push({ a: sa.id, b: best[0] });
    } else out.push({ a: sa.id, b: null });
  }
  for (const sb of B.sections) if (!usedB.has(sb.id)) out.push({ a: null, b: sb.id });
  return out;
}
