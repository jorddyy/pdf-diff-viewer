import type { DocModel, Rect } from '../extract/types';
import { unionAll } from '../extract/geometry';
import { digitSkeleton } from '../extract/normalize';
import { continuedFigures, figureRoots } from './continuedFigures';
import { repeatedFigurePairs } from './repeatedFigures';
import { diffSeq, dropCoincidences, type Op } from './diff';
import { intern, tokenize, type Token } from './tokens';

export type ChangeKind = 'insert' | 'delete' | 'replace' | 'moved';
/** text: ordinary edit; numeric: only numbers changed; renumber: only figure/eq/ref numbers; toc: table of contents. */
export type ChangeClass = 'text' | 'numeric' | 'renumber' | 'toc' | 'equation';

export interface Segment {
  text: string;
  changed: boolean;
}

export interface Change {
  id: number;
  kind: ChangeKind;
  cls: ChangeClass;
  aTokens: number[];
  bTokens: number[];
  /** First changed token, or the insertion point when nothing changed on that side. */
  aAt: number;
  bAt: number;
  aPage: number;
  bPage: number;
  /** Changed words on the first page, or a caret where text was inserted/removed. */
  aBox: Rect;
  bBox: Rect;
  aLines: number[];
  bLines: number[];
  section: string;
  label: string;
  aSegs: Segment[];
  bSegs: Segment[];
  /** For moved blocks: size, opening words and what precedes the block in each version. */
  move?: { words: number; first: string; afterA: string; afterB: string };
}

export const enum TokState {
  Equal = 0,
  Changed = 1,
  Moved = 2,
}

export interface Alignment {
  aLabel: string;
  bLabel: string;
  tokensA: Token[];
  tokensB: Token[];
  /** Counterpart token (equal or moved text), or -1. */
  aToB: Int32Array;
  bToA: Int32Array;
  aState: Uint8Array;
  bState: Uint8Array;
  /** Change id per token, or -1. */
  aChange: Int32Array;
  bChange: Int32Array;
  changes: Change[];
  contextualFigures?: [number, number][];
}

const REF_WORD = /^(fig(ure)?s?|tab(le)?s?|eqs?|equations?|(sub)*sec(tion)?s?|refs?|app(endix)?|appendices|chapters?|lines?|l)\.?$/i;
/**
 * Reference-like number: "3", "3.2", "A.3", "12a", a panel "53(d)", or a range
 * "17-19" (dashes are normalised; "17-" when broken across lines), optionally
 * bracketed or followed by punctuation.
 */
const SECTION_NUM = /^[([]?(?:[A-Z]|\d+)(?:\.\d+)*[a-z]?(?:-(?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?)?(?:\([a-z](?:[-,][a-z])*\))?-?[)\],.;:]*$/;
/** Whole number (no decimals), optionally "A." prefixed, bracketed or followed by punctuation. */
const INT_TOKEN = /^[[(]?(?:[A-Z]\.)?\d+[a-z]?[\])]?[,.;:]?$/;
/** Citation numbers: "[23]", "[7," and "8]" in "[7, 8]". */
const CITATION = /^(\[\d+[\],;]?[,.;:]?|\d+\][,.;:]?)$/;
/** Equation numbers: "(13)", "(A.3)". */
const EQ_NUMBER = /^\((?:[A-Z]\.)?\d+[a-z]?\)[,.;:]?$/;
/** One token of a citation list: "[13-15].", "21,", "34]", "[4,61,62],", "34-" (a range broken across lines). */
const CITE_TOKEN = /^\[?\d+(?:-\d*)?(?:,\d+(?:-\d*)?)*[\],]?[,.;:]?$/;

export type PairClass = 'same' | 'renumber' | 'numeric' | 'text';

/**
 * How a changed token pair differs. `prev` holds the preceding tokens of the
 * old text, nearest first. Only whole numbers in reference positions are
 * renumbering ("Fig. 12", "[23]", "(13)", a heading's number); every other
 * change of digits, such as "(1.23 ± 0.04)" → "(1.31 ± 0.05)", is a number change.
 */
export function classifyPair(x: string, y: string, prev: string[], headingFirst: boolean, citation = false): PairClass {
  if (x === y) return 'same';
  if (!/\d/.test(x) || !/\d/.test(y) || digitSkeleton(x) !== digitSkeleton(y)) return 'text';
  const [p1 = '', p2 = '', p3 = ''] = prev;
  if ((headingFirst || REF_WORD.test(p1)) && SECTION_NUM.test(x) && SECTION_NUM.test(y)) return 'renumber';
  if (citation && CITE_TOKEN.test(x) && CITE_TOKEN.test(y)) return 'renumber';
  if (!INT_TOKEN.test(x) || !INT_TOKEN.test(y)) return 'numeric';
  if (CITATION.test(x) && CITATION.test(y)) return 'renumber';
  if (EQ_NUMBER.test(x) && EQ_NUMBER.test(y)) return 'renumber';
  // Lists after a reference word: "Figs. 12 and 13", "Tables 7, 8", "Tables 31-" / "33".
  if (/^(and|&|-|–|to|,)$/.test(p1) && INT_TOKEN.test(p2) && REF_WORD.test(p3)) return 'renumber';
  if (/^\d+[,-]$/.test(p1) && REF_WORD.test(p2)) return 'renumber';
  return 'numeric';
}

/**
 * Captions and table contents are floats: LaTeX may place them elsewhere in
 * a new version without anything changing. They are aligned float by float
 * (paired by content), never as part of the running text, so they cannot be
 * reported as moved.
 */
function isFloatLine(doc: DocModel, lineId: number): boolean {
  const l = doc.lines[lineId];
  if (l.kind !== 'caption' && l.kind !== 'table') return false;
  const o = l.object >= 0 ? doc.objects[l.object] : null;
  return !!o && o.kind !== 'equation';
}

/** Math accents set as glyphs of their own (also after NFKC, which makes them combining marks). */
const ACCENT = /[\u0300-\u036f\u00a8\u00af\u00b4\u02c6-\u02dd]/u;

/** Tokens joined without spaces, with a combining overlay put after its base so NFC composes "̸=" into "≠". */
function squash(tokens: Token[], idx: number[]): string {
  return idx
    .map((t) => tokens[t].norm)
    .join('')
    .replace(/̸(.)/gu, '$1̸')
    .normalize('NFC');
}

interface Segment2 {
  a: number[];
  b: number[];
  sa: Int32Array;
  sb: Int32Array;
  ops: Op[];
}

export function alignDocs(A: DocModel, B: DocModel): Alignment {
  const tokensA = tokenize(A);
  const tokensB = tokenize(B);
  const [ia, ib] = intern(tokensA, tokensB);
  const aToB = new Int32Array(tokensA.length).fill(-1);
  const bToA = new Int32Array(tokensB.length).fill(-1);
  const aState = new Uint8Array(tokensA.length).fill(TokState.Changed);
  const bState = new Uint8Array(tokensB.length).fill(TokState.Changed);

  // Split into the running text, the footnotes and one stream per float.
  const split = (doc: DocModel, tokens: Token[]) => {
    const body: number[] = [];
    const notes: number[] = [];
    const floats = new Map<number, number[]>();
    tokens.forEach((t, i) => {
      if (doc.lines[t.line].kind === 'footnote') notes.push(i);
      else if (!isFloatLine(doc, t.line)) body.push(i);
      else {
        const o = doc.lines[t.line].object;
        if (!floats.has(o)) floats.set(o, []);
        floats.get(o)!.push(i);
      }
    });
    return { body, notes, floats };
  };
  const sA = split(A, tokensA);
  const sB = split(B, tokensB);

  const run = (a: number[], b: number[], prose = false): Segment2 => {
    const sa = Int32Array.from(a, (i) => ia[i]);
    const sb = Int32Array.from(b, (i) => ib[i]);
    let ops = diffSeq(sa, sb);
    // Prose only: a formula or heading is paired through its few common symbols.
    if (prose) ops = dropCoincidences(ops, (k) => A.lines[tokensA[a[k]].line].kind === 'body');
    for (const op of ops) {
      if (op.type !== 'equal') continue;
      for (let k = 0; k < op.a1 - op.a0; k++) {
        const ta = a[op.a0 + k];
        const tb = b[op.b0 + k];
        aToB[ta] = tb;
        bToA[tb] = ta;
        aState[ta] = TokState.Equal;
        bState[tb] = TokState.Equal;
      }
    }
    // A stretch that differs only in how a glyph was composed ("̸ =" vs
    // "≠"), or in where pdf.js put a space next to a math accent ("A ˜K" vs
    // "A˜ K"), is not a change. Other spacing edits ("Run2" → "Run 2") are.
    for (let i = 0; i < ops.length; i++) {
      if (ops[i].type === 'equal') continue;
      let j = i;
      while (j + 1 < ops.length && ops[j + 1].type !== 'equal') j++;
      const ta = ops.slice(i, j + 1).flatMap((op) => a.slice(op.a0, op.a1));
      const tb = ops.slice(i, j + 1).flatMap((op) => b.slice(op.b0, op.b1));
      const same = ta.length && tb.length && squash(tokensA, ta) === squash(tokensB, tb);
      const composed = same && ta.map((t) => tokensA[t].norm).join('') !== tb.map((t) => tokensB[t].norm).join('');
      // The stretch with one neighbour on each side.
      const accent = (tokens: Token[], seq: number[], from: number, to: number) =>
        seq.slice(Math.max(0, from - 1), to + 1).some((t) => ACCENT.test(tokens[t].norm));
      if (same && (composed || accent(tokensA, a, ops[i].a0, ops[j].a1) || accent(tokensB, b, ops[i].b0, ops[j].b1))) {
        ta.forEach((t, k) => {
          aToB[t] = tb[Math.min(k, tb.length - 1)];
          aState[t] = TokState.Equal;
        });
        tb.forEach((t, k) => {
          bToA[t] = ta[Math.min(k, ta.length - 1)];
          bState[t] = TokState.Equal;
        });
      }
      i = j;
    }
    return { a, b, sa, sb, ops };
  };

  const body = run(sA.body, sB.body, true);
  // Position of each running-text token in its stream.
  const posA = new Int32Array(tokensA.length).fill(-1);
  const posB = new Int32Array(tokensB.length).fill(-1);
  sA.body.forEach((t, k) => (posA[t] = k));
  sB.body.forEach((t, k) => (posB[t] = k));
  const moves = mergeMoves(detectMoves(body, tokensA, aToB, bToA, aState, bState));
  // Inside a moved block, leftover pieces that also occur in its new place belong to the move.
  const runLen = (map: Int32Array, t: number) => {
    let n = 1;
    for (let k = 1; t - k >= 0 && map[t - k] >= 0 && map[t - k] === map[t] - k; k++) n++;
    for (let k = 1; t + k < map.length && map[t + k] >= 0 && map[t + k] === map[t] + k; k++) n++;
    return n;
  };
  for (const mv of moves) {
    const lastA = mv.a[mv.a.length - 1];
    const lastB = mv.b[mv.b.length - 1];
    // Common words inside the block that the plain diff paired with text
    // outside it (one or two in a row) are coincidences: try them here first.
    const freed: [number, number][] = [];
    for (const t of sA.body) {
      if (t < mv.a[0] || t > lastA || aState[t] !== TokState.Equal) continue;
      if ((aToB[t] < mv.b[0] || aToB[t] > lastB) && runLen(aToB, t) <= 2) freed.push([t, aToB[t]]);
    }
    for (const t of sB.body) {
      if (t < mv.b[0] || t > lastB || bState[t] !== TokState.Equal) continue;
      if ((bToA[t] < mv.a[0] || bToA[t] > lastA) && runLen(bToA, t) <= 2) freed.push([bToA[t], t]);
    }
    for (const [ta, tb] of freed) {
      aToB[ta] = -1;
      bToA[tb] = -1;
      aState[ta] = TokState.Changed;
      bState[tb] = TokState.Changed;
    }
    const inA = sA.body.filter((t) => t >= mv.a[0] && t <= lastA && aState[t] !== TokState.Equal);
    const inB = sB.body.filter((t) => t >= mv.b[0] && t <= lastB && bState[t] !== TokState.Equal);
    for (const op of diffSeq(Int32Array.from(inA, (t) => ia[t]), Int32Array.from(inB, (t) => ib[t]))) {
      if (op.type !== 'equal') continue;
      for (let k = 0; k < op.a1 - op.a0; k++) {
        const ta = inA[op.a0 + k];
        const tb = inB[op.b0 + k];
        if (aState[ta] !== TokState.Changed || bState[tb] !== TokState.Changed) continue;
        aToB[ta] = tb;
        bToA[tb] = ta;
        aState[ta] = TokState.Moved;
        bState[tb] = TokState.Moved;
        mv.a.push(ta);
        mv.b.push(tb);
      }
    }
    // Restore the freed pairs that found no better partner.
    for (const [ta, tb] of freed) {
      if (aState[ta] !== TokState.Changed || bState[tb] !== TokState.Changed) continue;
      aToB[ta] = tb;
      bToA[tb] = ta;
      aState[ta] = TokState.Equal;
      bState[tb] = TokState.Equal;
    }
    mv.a.sort((x, y) => x - y);
    mv.b.sort((x, y) => x - y);
    // Grow the block over identical words at its edges that the plain diff
    // left unpaired or paired by coincidence ("could in principle be" before
    // a moved "used to determine …").
    for (const dir of [-1, 1]) {
      let ka = posA[dir < 0 ? mv.a[0] : mv.a[mv.a.length - 1]] + dir;
      let kb = posB[dir < 0 ? mv.b[0] : mv.b[mv.b.length - 1]] + dir;
      for (; ka >= 0 && ka < sA.body.length && kb >= 0 && kb < sB.body.length; ka += dir, kb += dir) {
        const ta = sA.body[ka];
        const tb = sB.body[kb];
        const loose = (state: Uint8Array, map: Int32Array, t: number) =>
          state[t] === TokState.Changed || (state[t] === TokState.Equal && runLen(map, t) <= 2);
        if (tokensA[ta].norm !== tokensB[tb].norm || !loose(aState, aToB, ta) || !loose(bState, bToA, tb)) break;
        if (aState[ta] === TokState.Equal) {
          bToA[aToB[ta]] = -1;
          bState[aToB[ta]] = TokState.Changed;
        }
        if (bState[tb] === TokState.Equal) {
          aToB[bToA[tb]] = -1;
          aState[bToA[tb]] = TokState.Changed;
        }
        aToB[ta] = tb;
        bToA[tb] = ta;
        aState[ta] = TokState.Moved;
        bState[tb] = TokState.Moved;
        if (dir < 0) {
          mv.a.unshift(ta);
          mv.b.unshift(tb);
        } else {
          mv.a.push(ta);
          mv.b.push(tb);
        }
      }
    }
  }
  const segs: Segment2[] = [body, run(sA.notes, sB.notes)];
  const pairedA = new Set<number>();
  const pairedB = new Set<number>();
  const { floats, contextualFigures } = pairFloats(A, B, tokensA, tokensB, aToB, sA.floats, sB.floats);
  for (const [x, y] of floats) {
    segs.push(run(sA.floats.get(x)!, sB.floats.get(y)!));
    pairedA.add(x);
    pairedB.add(y);
  }
  for (const [x, t] of sA.floats) if (!pairedA.has(x)) segs.push(run(t, []));
  for (const [y, t] of sB.floats) if (!pairedB.has(y)) segs.push(run([], t));

  // Where a float without partner would sit in the other version: after the
  // counterpart of the closest preceding mapped token.
  const placeInB = (ta: number) => {
    for (let t = ta - 1; t >= 0; t--) if (aToB[t] >= 0) return aToB[t] + 1;
    return 0;
  };
  const placeInA = (tb: number) => {
    for (let t = tb - 1; t >= 0; t--) if (bToA[t] >= 0) return bToA[t] + 1;
    return 0;
  };

  const aChange = new Int32Array(tokensA.length).fill(-1);
  const bChange = new Int32Array(tokensB.length).fill(-1);
  const changes: Change[] = [];
  const ctx = { A, B, tokensA, tokensB, aState, bState };

  // Group changed tokens of each stream, bridging short equal stretches.
  for (const seg of segs) {
    const gA = (k: number) => (k < seg.a.length ? seg.a[k] : seg.a.length ? seg.a[seg.a.length - 1] + 1 : placeInA(seg.b[0] ?? 0));
    const gB = (k: number) => (k < seg.b.length ? seg.b[k] : seg.b.length ? seg.b[seg.b.length - 1] + 1 : placeInB(seg.a[0] ?? 0));
    let groupA: number[] = [];
    let groupB: number[] = [];
    let bridge = 0;
    let lastA = gA(0);
    let lastB = gB(0);
    const flush = () => {
      if (groupA.length || groupB.length) {
        const c = buildChange(ctx, changes.length, groupA, groupB, lastA, lastB);
        for (const t of groupA) aChange[t] = c.id;
        for (const t of groupB) bChange[t] = c.id;
        changes.push(c);
      }
      groupA = [];
      groupB = [];
      bridge = 0;
    };
    for (const op of seg.ops) {
      if (op.type === 'equal') {
        bridge += op.a1 - op.a0;
        if (bridge > 3) flush();
        lastA = gA(op.a1);
        lastB = gB(op.b1);
        continue;
      }
      for (let k = op.a0; k < op.a1; k++) if (aState[seg.a[k]] === TokState.Changed) groupA.push(seg.a[k]);
      for (let k = op.b0; k < op.b1; k++) if (bState[seg.b[k]] === TokState.Changed) groupB.push(seg.b[k]);
      if (op.a1 > op.a0 || op.b1 > op.b0) bridge = 0;
      lastA = gA(op.a1);
      lastB = gB(op.b1);
    }
    flush();
  }

  const text = (doc: DocModel, tokens: Token[], from: number, to: number) =>
    tokens
      .slice(Math.max(0, from), Math.max(0, to))
      .map((t) => t.words.map((w) => doc.words[w].text).join(''))
      .join(' ');
  for (const mv of moves) {
    const c = buildChange(ctx, changes.length, mv.a, mv.b, mv.a[0], mv.b[0]);
    c.kind = 'moved';
    c.cls = c.cls === 'toc' ? 'toc' : 'text';
    c.move = {
      words: mv.a.length,
      first: text(A, tokensA, mv.a[0], mv.a[0] + 10),
      afterA: text(A, tokensA, mv.a[0] - 6, mv.a[0]),
      afterB: text(B, tokensB, mv.b[0] - 6, mv.b[0]),
    };
    for (const t of mv.a) aChange[t] = c.id;
    for (const t of mv.b) bChange[t] = c.id;
    changes.push(c);
  }
  changes.sort((x, y) => x.bAt - y.bAt || x.aAt - y.aAt);
  // Re-number in display order and fix the token → change maps.
  const remap = new Map<number, number>();
  changes.forEach((c, i) => {
    remap.set(c.id, i);
    c.id = i;
  });
  for (let t = 0; t < aChange.length; t++) if (aChange[t] >= 0) aChange[t] = remap.get(aChange[t])!;
  for (let t = 0; t < bChange.length; t++) if (bChange[t] >= 0) bChange[t] = remap.get(bChange[t])!;

  return { aLabel: A.label, bLabel: B.label, tokensA, tokensB, aToB, bToA, aState, bState, aChange, bChange, changes, contextualFigures };
}

/**
 * Pair the floats of two versions by content (shared words, identical
 * figure graphics), preferring the same relative position and number.
 */
function pairFloats(A: DocModel, B: DocModel, tokensA: Token[], tokensB: Token[], aToB: Int32Array, fa: Map<number, number[]>, fb: Map<number, number[]>) {
  const bag = (tokens: Token[], idx: number[]) => {
    const m = new Map<string, number>();
    for (const i of idx) {
      // Punctuation after a word must not make "m(D0K+)," differ from "m(D0K+).".
      const n = tokens[i].norm.toLowerCase().replace(/^[(\[]+|[.,;:)\]]+$/g, '');
      m.set(n, (m.get(n) ?? 0) + 1);
    }
    return m;
  };
  const nextA = continuedFigures(A);
  const nextB = continuedFigures(B);
  const rootsA = figureRoots(nextA);
  const rootsB = figureRoots(nextB);
  const logical = (floats: Map<number, number[]>, roots: Map<number, number>, tokens: Token[]) => {
    const groups = new Map<number, number[]>();
    for (const [o, idx] of floats) {
      const root = roots.get(o) ?? o;
      groups.set(root, [...(groups.get(root) ?? []), ...idx]);
    }
    return [...groups].map(([o, idx], k) => ({ o, bag: bag(tokens, idx), n: idx.length, rel: k / Math.max(1, groups.size - 1) }));
  };
  const listA = logical(fa, rootsA, tokensA);
  const listB = logical(fb, rootsB, tokensB);
  const cands: { a: number; b: number; score: number }[] = [];
  const allHashes = (doc: DocModel, roots: Map<number, number>) => {
    const result = new Map<number, Set<string>>();
    const owners = new Map<string, Set<number>>();
    for (const o of doc.objects) if (o.kind === 'figure') for (const h of o.hashes) {
      if (!h) continue;
      const root = roots.get(o.id) ?? o.id;
      if (!result.has(root)) result.set(root, new Set());
      result.get(root)!.add(h);
      if (!owners.has(h)) owners.set(h, new Set());
      owners.get(h)!.add(root);
    }
    return { result, owners };
  };
  const hashesA = allHashes(A, rootsA);
  const hashesB = allHashes(B, rootsB);
  const usedA = new Set(nextA.values());
  const usedB = new Set(nextB.values());
  for (const x of listA) {
    if (usedA.has(x.o)) continue;
    const oa = A.objects[x.o];
    for (const y of listB) {
      const ob = B.objects[y.o];
      if (oa.kind !== ob.kind || usedB.has(y.o)) continue;
      let inter = 0;
      for (const [k, c] of x.bag) inter += Math.min(c, y.bag.get(k) ?? 0);
      let score = (2 * inter) / (x.n + y.n);
      if (oa.kind === 'figure' && [...hashesA.result.get(x.o) ?? []].some((h) => hashesB.result.get(y.o)?.has(h) && hashesA.owners.get(h)?.size === 1 && hashesB.owners.get(h)?.size === 1)) score += 0.3;
      if (oa.number === ob.number) score += 0.02;
      score -= 0.05 * Math.abs(x.rel - y.rel);
      cands.push({ a: x.o, b: y.o, score });
    }
  }
  cands.sort((x, y) => y.score - x.score);
  function select(preferred: [number, number][]) {
    const takenA = new Set(preferred.map(([a]) => a));
    const takenB = new Set(preferred.map(([, b]) => b));
    const pairs = [...preferred];
    for (const c of cands) {
      if (c.score < 0.4 || takenA.has(c.a) || takenB.has(c.b)) continue;
      takenA.add(c.a);
      takenB.add(c.b);
      pairs.push([c.a, c.b]);
    }
    return pairs;
  }
  /**
   * Captions of a series ("… for Run 1", "… for Run 2") can score almost the
   * same for each other's figures; then the order in the document decides. Only
   * exchanges the partners of two pairs, so it never creates or drops a pair.
   */
  function uncross(pairs: [number, number][], fixed: number): [number, number][] {
    const scores = new Map(cands.map((c) => [`${c.a}:${c.b}`, c.score]));
    const score = (a: number, b: number) => scores.get(`${a}:${b}`) ?? 0;
    const free = pairs.slice(fixed).filter(([a]) => A.objects[a].kind === 'figure').sort((x, y) => x[0] - y[0]);
    // Every exchange removes a crossing of its two pairs; the limit only guards against cycles.
    for (let pass = 0, again = true; again && pass < 20; pass++) {
      again = false;
      for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
        const [p, q] = [free[i], free[j]];
        if (p[1] < q[1]) continue;
        const [x, y] = [score(p[0], q[1]), score(q[0], p[1])];
        if (Math.min(x, y) < 0.4 || x + y < score(...p) + score(...q) - 0.05) continue;
        [p[1], q[1]] = [q[1], p[1]];
        again = true;
      }
    }
    return pairs;
  }
  const initial = select([]);
  const hasConflict = (id: number, other: number, from: typeof hashesA, to: typeof hashesB) =>
    [...from.result.get(id) ?? []].some(h => from.owners.get(h)?.size === 1 && to.owners.get(h)?.size === 1 && !to.result.get(other)?.has(h));
  const contextualFigures = repeatedFigurePairs(A, B, rootsA, rootsB, tokensA, tokensB, aToB, initial)
    .filter(([a, b]) => fa.has(a) && fb.has(b) && !hasConflict(a, b, hashesA, hashesB) && !hasConflict(b, a, hashesB, hashesA));
  // The surrounding prose goes before the order: whole sections can change places.
  const out = uncross(contextualFigures.length ? select(contextualFigures) : initial, contextualFigures.length);
  // Appending the next pair also visits it, following continuations of any length.
  for (const [a, b] of out) {
    const x = nextA.get(a);
    const y = nextB.get(b);
    if (x !== undefined && y !== undefined && fa.has(x) && fb.has(y)) out.push([x, y]);
  }
  return { floats: out, contextualFigures };
}

interface Move {
  a: number[];
  b: number[];
}

/** Pieces of one moved block (split by small edits) become one move. */
function mergeMoves(moves: Move[]): Move[] {
  const out: Move[] = [];
  for (const m of moves.filter((x) => x.a.length).sort((x, y) => x.a[0] - y.a[0])) {
    const last = out[out.length - 1];
    const gapA = last ? m.a[0] - last.a[last.a.length - 1] : Infinity;
    const gapB = last ? m.b[0] - last.b[last.b.length - 1] : Infinity;
    if (last && gapA <= 80 && gapB >= 0 && gapB <= 80) {
      last.a.push(...m.a);
      last.b.push(...m.b);
    } else out.push({ a: [...m.a], b: [...m.b] });
  }
  return out;
}

/** Long deleted and inserted stretches of the running text that share text are reported as moved blocks. */
function detectMoves(seg: Segment2, tokensA: Token[], aToB: Int32Array, bToA: Int32Array, aState: Uint8Array, bState: Uint8Array): Move[] {
  const { ops, sa: ia, sb: ib } = seg;
  const K = 5;
  const delRuns: { a0: number; a1: number; op: number }[] = [];
  const insRuns: { b0: number; b1: number; op: number }[] = [];
  ops.forEach((op, k) => {
    if (op.type === 'delete' && op.a1 - op.a0 >= 8) delRuns.push({ a0: op.a0, a1: op.a1, op: k });
    if (op.type === 'insert' && op.b1 - op.b0 >= 8) insRuns.push({ b0: op.b0, b1: op.b1, op: k });
  });
  if (!delRuns.length || !insRuns.length) return [];
  const key = (s: Int32Array, i: number) => `${s[i]},${s[i + 1]},${s[i + 2]},${s[i + 3]},${s[i + 4]}`;
  const index = new Map<string, number[]>();
  insRuns.forEach((r, ri) => {
    for (let j = r.b0; j + K <= r.b1; j++) {
      const h = key(ib, j);
      const list = index.get(h);
      if (list) {
        if (list[list.length - 1] !== ri) list.push(ri);
      } else index.set(h, [ri]);
    }
  });

  const moves: Move[] = [];
  for (const d of delRuns) {
    const hits = new Map<number, number>();
    for (let i = d.a0; i + K <= d.a1; i++) for (const ri of index.get(key(ia, i)) ?? []) hits.set(ri, (hits.get(ri) ?? 0) + 1);
    for (const [ri, n] of [...hits].sort((x, y) => y[1] - x[1])) {
      if (n < 3) break;
      const r = insRuns[ri];
      // Adjacent paragraphs swapped produce delete/equal/insert. Crossing a
      // substantial unchanged passage is a move, even with only three ops.
      const crossed = ops.slice(Math.min(r.op, d.op) + 1, Math.max(r.op, d.op));
      const crossesProse = crossed.some((op) => op.type === 'equal' && op.a1 - op.a0 >= 10 &&
        seg.a.slice(op.a0, op.a1).filter((t) => /^[A-Za-z]{3,}[,.;:]?$/.test(tokensA[t].norm)).length >= 6);
      const inPlace = Math.abs(r.op - d.op) <= 2 && !crossesProse;
      const sub = diffSeq(ia.subarray(d.a0, d.a1), ib.subarray(r.b0, r.b1));
      const mv: Move = { a: [], b: [] };
      for (const op of sub) {
        if (op.type !== 'equal' || op.a1 - op.a0 < (inPlace ? 3 : 10)) continue;
        // A move needs real prose, not a shared formula like "B0 → D−π+ and Bs0 → Ds−π+".
        if (!inPlace) {
          let words = 0;
          for (let k = d.a0 + op.a0; k < d.a0 + op.a1; k++) if (/^[A-Za-z]{3,}[,.;:]?$/.test(tokensA[seg.a[k]].norm)) words++;
          if (words < 6) continue;
        }
        for (let k = 0; k < op.a1 - op.a0; k++) {
          const ta = seg.a[d.a0 + op.a0 + k];
          const tb = seg.b[r.b0 + op.b0 + k];
          if (aState[ta] !== TokState.Changed || bState[tb] !== TokState.Changed) continue;
          aToB[ta] = tb;
          bToA[tb] = ta;
          aState[ta] = inPlace ? TokState.Equal : TokState.Moved;
          bState[tb] = inPlace ? TokState.Equal : TokState.Moved;
          if (!inPlace) {
            mv.a.push(ta);
            mv.b.push(tb);
          }
        }
      }
      if (mv.a.length) moves.push(mv);
    }
  }
  return moves;
}

interface Ctx {
  A: DocModel;
  B: DocModel;
  tokensA: Token[];
  tokensB: Token[];
  aState: Uint8Array;
  bState: Uint8Array;
}

function buildChange(ctx: Ctx, id: number, ga: number[], gb: number[], atA: number, atB: number): Change {
  const { A, B, tokensA, tokensB } = ctx;
  const kind: ChangeKind = ga.length && gb.length ? 'replace' : ga.length ? 'delete' : 'insert';
  const [aPage, aBox, aLines] = locate(A, tokensA, ga, atA);
  const [bPage, bBox, bLines] = locate(B, tokensB, gb, atB);
  const firstLine = ga.length ? A.lines[tokensA[ga[0]].line] : gb.length ? B.lines[tokensB[gb[0]].line] : null;
  const doc = ga.length ? A : B;
  const sec = firstLine && firstLine.section >= 0 ? doc.sections[firstLine.section] : null;
  const obj = firstLine && firstLine.object >= 0 ? doc.objects[firstLine.object] : null;
  const label = obj
    ? obj.kind === 'figure'
      ? `Figure ${obj.number} caption`
      : obj.kind === 'table'
        ? `Table ${obj.number}`
        : `Eq. (${obj.number})`
    : firstLine?.kind === 'heading'
      ? 'Heading'
      : firstLine?.kind === 'footnote'
        ? 'Footnote'
        : '';
  // Maths token order is noisy: edits inside a display equation get their own class.
  // Pure number changes stay "numeric" (results are often written as equations).
  const inEquation = [firstLine, gb.length ? B.lines[tokensB[gb[0]].line] : null].some((l) => l && l.object >= 0 && (l === firstLine ? doc : B).objects[l.object].kind === 'equation');
  let cls = classify(ctx, ga, gb);
  if (cls === 'text' && inEquation) cls = 'equation';
  return {
    id,
    kind,
    cls,
    aTokens: ga,
    bTokens: gb,
    aAt: ga.length ? ga[0] : atA,
    bAt: gb.length ? gb[0] : atB,
    aPage,
    bPage,
    aBox,
    bBox,
    aLines,
    bLines,
    section: sec ? `${sec.number} ${sec.title}`.trim() : '',
    label,
    aSegs: segments(A, tokensA, ctx.aState, ga, atA),
    bSegs: segments(B, tokensB, ctx.bState, gb, atB),
  };
}

function locate(doc: DocModel, tokens: Token[], group: number[], at: number): [number, Rect, number[]] {
  if (group.length) {
    const words = group.flatMap((t) => tokens[t].words).map((w) => doc.words[w]);
    const page = words[0].page;
    const box = unionAll(words.filter((w) => w.page === page).map((w) => w.box))!;
    const lines = [...new Set(group.map((t) => tokens[t].line))];
    return [page, box, lines];
  }
  // Insertion point: a caret after the preceding token (or before the next one).
  const prev = tokens[Math.min(at, tokens.length) - 1];
  const next = tokens[at];
  const ref = prev ?? next;
  if (!ref) return [0, [0, 0, 0, 0], []];
  const w = doc.words[prev ? ref.words[ref.words.length - 1] : ref.words[0]];
  const x = prev ? w.box[2] + 1 : w.box[0] - 1;
  return [w.page, [x - 1, w.box[1], x + 1, w.box[3]], []];
}

/** Text of the change with a little context, for the change list. */
function segments(doc: DocModel, tokens: Token[], state: Uint8Array, group: number[], at: number): Segment[] {
  const from = group.length ? group[0] : at;
  const to = group.length ? group[group.length - 1] + 1 : at;
  const segs: Segment[] = [];
  const add = (text: string, changed: boolean) => {
    const last = segs[segs.length - 1];
    if (last && last.changed === changed) last.text += ' ' + text;
    else segs.push({ text, changed });
  };
  const inGroup = new Set(group);
  const ctxN = 4;
  for (let t = Math.max(0, from - ctxN); t < Math.min(tokens.length, to + ctxN); t++) {
    const text = tokens[t].words.map((w) => doc.words[w].text).join('');
    add(text, inGroup.has(t) && state[t] !== TokState.Equal);
  }
  return segs;
}

/**
 * Whether token t sits in a bracketed citation list: "[13-15]", "[8, 21,
 * 33, 34]". Two plain numbers are an interval in a table, or after "=" or
 * "∈", or before a unit ("θ ∈ [41, 56]◦"), not citations.
 */
export function inCitation(doc: DocModel, tokens: Token[], t: number): boolean {
  const kind = doc.lines[tokens[t].line].kind;
  if (kind === 'equation') return false;
  let start = t;
  while (start > 0 && start > t - 30 && !tokens[start].norm.startsWith('[')) {
    const prev = tokens[start - 1].norm;
    if (!CITE_TOKEN.test(prev) || prev.includes(']')) return false;
    start--;
  }
  if (!tokens[start].norm.startsWith('[')) return false;
  let end = start;
  while (end < tokens.length && end < start + 30 && CITE_TOKEN.test(tokens[end].norm) && !tokens[end].norm.includes(']')) end++;
  if (end >= tokens.length || end < t || !CITE_TOKEN.test(tokens[end].norm) || !tokens[end].norm.includes(']')) return false;
  const items = tokens.slice(start, end + 1).flatMap((x) => x.norm.replace(/[^\d,-]/g, '').split(',').filter(Boolean));
  if (items.length !== 2 || items.some((i) => i.includes('-'))) return true;
  if (kind === 'table') return false;
  const before = tokens[start - 1]?.norm ?? '';
  const after = tokens[end + 1]?.norm ?? '';
  return !/^[=∈≈<>≤≥]$/.test(before) && !/^(◦|°|%|mrad|rad|deg)/.test(after);
}

function classify(ctx: Ctx, ga: number[], gb: number[]): ChangeClass {
  const { A, B, tokensA, tokensB } = ctx;
  const lineKinds = [...ga.map((t) => A.lines[tokensA[t].line].kind), ...gb.map((t) => B.lines[tokensB[t].line].kind)];
  if (lineKinds.length && lineKinds.every((k) => k === 'toc')) return 'toc';
  if (ga.length !== gb.length || !ga.length) return 'text';
  let renumber = true;
  for (let k = 0; k < ga.length; k++) {
    const t = ga[k];
    const prev = [1, 2, 3].map((d) => (t - d >= 0 ? tokensA[t - d].norm : ''));
    const line = A.lines[tokensA[t].line];
    const headingFirst = line.kind === 'heading' && line.words[0] === tokensA[t].words[0];
    const c = classifyPair(tokensA[t].norm, tokensB[gb[k]].norm, prev, headingFirst, inCitation(A, tokensA, t));
    if (c === 'text') return 'text';
    if (c === 'numeric') renumber = false;
  }
  return renumber ? 'renumber' : 'numeric';
}
