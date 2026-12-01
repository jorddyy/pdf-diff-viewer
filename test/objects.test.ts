import { describe, expect, it } from 'vitest';
import { matchObjects, resized } from '../src/align/objects';
import type { DocModel, DocObject } from '../src/extract/types';
import type { Alignment } from '../src/align/align';

const fig = (id: number, number: string, caption: string, page: number): DocObject => ({
  id,
  kind: 'figure',
  number,
  page,
  box: [0, 0, 100, 100],
  parts: [[0, 0, 100, 100]],
  hashes: [''],
  caption,
  lines: [],
});

const doc = (objects: DocObject[]): DocModel => ({ objects, lines: [], numPages: 20, sections: [] }) as unknown as DocModel;

// No aligned text at all: pairing falls back to captions, numbers and the user's choices.
const noAlign = { tokensA: [], tokensB: [], aToB: new Int32Array(0), bToA: new Int32Array(0), aState: new Uint8Array(0), bState: new Uint8Array(0), aChange: new Int32Array(0), bChange: new Int32Array(0), changes: [] } as unknown as Alignment;

describe('matchObjects overrides', () => {
  const A = doc([fig(0, '1', 'Distribution of the alpha mass in simulated events with fit overlaid', 3), fig(1, '2', 'Efficiency of the selection as a function of beta momentum', 5)]);
  const B = doc([fig(0, '1', 'Efficiency of the selection as a function of beta momentum, new binning', 3), fig(1, '2', 'Distribution of the alpha mass in simulated events with fit overlaid', 5)]);
  const pairs = (ov = [] as Parameters<typeof matchObjects>[3]) => matchObjects(A, B, noAlign, ov).filter((m) => m.a !== null || m.b !== null).map((m) => [m.a, m.b]);

  it('pairs by caption wording when nothing is overridden', () => {
    expect(pairs()).toContainEqual([0, 1]);
    expect(pairs()).toContainEqual([1, 0]);
  });

  it('follows a pairing chosen by the user', () => {
    const p = pairs([{ kind: 'figure', a: '1', b: '1' }]);
    expect(p).toContainEqual([0, 0]);
    expect(p).not.toContainEqual([0, 1]);
  });

  it('leaves an object without counterpart when asked to', () => {
    const m = matchObjects(A, B, noAlign, [{ kind: 'figure', a: '1', b: null }]);
    expect(m.find((x) => x.a === 0)?.b).toBeNull();
    expect(m.find((x) => x.a === 0)?.status).toBe('removed');
  });
});

describe('continued figure parent matching', () => {
  const linked = (tailOnA: boolean, evidence: 'hash' | 'vote') => {
    const caption = 'A newly described distribution across several independent regions';
    const old = [fig(0, '4', 'Earlier view of several unrelated shapes', 2)];
    const newer = [fig(0, '9', 'A different description of the displayed image', 2)];
    const extended = fig(1, tailOnA ? '4' : '9', caption, 3);
    if (tailOnA) old.push(extended);
    else newer.push(extended);
    const A = doc(old);
    const B = doc(newer);
    if (evidence === 'hash') {
      const aPart = tailOnA ? 1 : 0;
      const bPart = tailOnA ? 0 : 1;
      A.objects[aPart].hashes = ['unique-continuation-panel'];
      B.objects[bPart].hashes = ['unique-continuation-panel'];
      return { A, B, al: noAlign };
    }
    const n = 7;
    const sourceA = tailOnA ? 1 : 0;
    const sourceB = tailOnA ? 0 : 1;
    A.lines = [{ id: 0, object: sourceA }] as DocModel['lines'];
    B.lines = [{ id: 0, object: sourceB }] as DocModel['lines'];
    A.objects[sourceA].lines = [0];
    B.objects[sourceB].lines = [0];
    const tokens = Array.from({ length: n }, (_, i) => ({ norm: `word${i}`, words: [], line: 0 }));
    const al = {
      ...noAlign,
      tokensA: tokens,
      tokensB: tokens,
      aToB: Int32Array.from({ length: n }, (_, i) => i),
      bToA: Int32Array.from({ length: n }, (_, i) => i),
      aState: new Uint8Array(n),
      bState: new Uint8Array(n),
    } as Alignment;
    return { A, B, al };
  };

  for (const tailOnA of [true, false]) {
    const direction = tailOnA ? 'old' : 'new';
    it(`uses a unique hash on the ${direction} continuation to pair parents`, () => {
      const { A, B, al } = linked(tailOnA, 'hash');
      const matches = matchObjects(A, B, al);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ a: 0, b: 0, continuations: tailOnA ? { a: [1], b: [] } : { a: [], b: [1] } });
    });

    it(`uses caption votes on the ${direction} continuation to pair parents`, () => {
      const { A, B, al } = linked(tailOnA, 'vote');
      const matches = matchObjects(A, B, al);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ a: 0, b: 0, score: 1 });
    });
  }
});

describe('resized', () => {
  const fig = (parts: [number, number, number, number][]): DocObject => ({ id: 0, kind: 'figure', number: '6', page: 0, box: parts[0], parts, hashes: parts.map(() => 'h'), caption: '', lines: [] });
  const same = [0, 1].map((i) => ({ a: i, b: i, sameHash: true }));
  it('reports identical panels shown at another size, not a small shift', () => {
    const grid = fig([[72, 100, 180, 180], [190, 100, 298, 180]]);
    const column = fig([[72, 100, 290, 260], [72, 270, 290, 430]]);
    const nudged = fig([[74, 102, 182, 183], [192, 102, 300, 183]]);
    expect(resized(grid, column, same)).toBe(true);
    expect(resized(grid, nudged, same)).toBe(false);
  });
});
