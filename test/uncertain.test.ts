import { describe, expect, it } from 'vitest';
import { matchObjects, type PairOverride } from '../src/align/objects';
import type { DocModel, DocObject } from '../src/extract/types';
import type { Alignment } from '../src/align/align';

const doc = (captions: string[], hashes: string[] = []): DocModel => ({
  objects: captions.map((text, id): DocObject => ({
    id, kind: 'figure', number: String(id + 1), page: id, box: [0, 0, 100, 100], parts: [[0, 0, 100, 100]],
    hashes: [hashes[id] ?? ''], caption: `Figure ${id + 1}: ${text}`, lines: [],
  })),
  lines: [], numPages: 20, sections: [],
}) as unknown as DocModel;
const noAlign = { tokensA: [], tokensB: [], aToB: new Int32Array(0), bToA: new Int32Array(0), aState: new Uint8Array(0), bState: new Uint8Array(0), aChange: new Int32Array(0), bChange: new Int32Array(0), changes: [] } as unknown as Alignment;

/** Uncertain pairs with their alternatives, by figure number: { '1→1': ['1→2'] }. */
function uncertain(A: DocModel, B: DocModel, overrides: PairOverride[] = []): Record<string, string[]> {
  const name = (a: number, b: number) => `${A.objects[a].number}→${B.objects[b].number}`;
  return Object.fromEntries(matchObjects(A, B, noAlign, overrides).filter((m) => m.alternatives).map((m) => [name(m.a!, m.b!), m.alternatives!.map((x) => name(x.a, x.b))]));
}

const seedlings = 'Height of the seedlings in the sheltered bed after watering';
const roses = 'Climbing roses along the southern wall in early summer';

describe('uncertain figure pairs', () => {
  it('names the added figure whose caption fits equally well', () => {
    const found = uncertain(doc([seedlings]), doc([`${seedlings}, morning`, `${seedlings}, evening`]));
    expect(Object.values(found)).toHaveLength(1);
    expect(['1→1', '1→2']).toContain(Object.values(found)[0][0]);
  });

  it('names the removed figure that could take the place of the old one', () => {
    const found = uncertain(doc([`${seedlings}, morning`, `${seedlings}, evening`]), doc([seedlings]));
    expect(Object.values(found)).toHaveLength(1);
    expect(['1→1', '2→1']).toContain(Object.values(found)[0][0]);
  });

  it('notices two rewritten pairs that could exchange partners', () => {
    const next = 'Height of the young plants in the sheltered bed one week after watering';
    expect(uncertain(doc([seedlings, seedlings]), doc([next, next]))).toEqual({ '1→1': ['1→2'], '2→2': ['2→1'] });
  });

  it('trusts clearly different captions', () => {
    expect(uncertain(doc([seedlings, roses]), doc([`${seedlings}, morning`, `${roses}, evening`]))).toEqual({});
  });

  it('trusts an unchanged series in unchanged order', () => {
    expect(uncertain(doc([seedlings, seedlings, seedlings]), doc([seedlings, seedlings, seedlings]))).toEqual({});
  });

  it('sees a single differing character, such as the number of a bed', () => {
    const bed = (n: number, more = '') => `Height of seedlings in bed ${n}${more}`;
    expect(uncertain(doc([bed(1), bed(2)]), doc([bed(1, ' today'), bed(2, ' today')]))).toEqual({});
  });

  it('sees one deciding word in a long caption', () => {
    const plot = (fruit: string, data: string) => `Effect of the frost on the ${fruit} harvest in the village orchard, where the blue points show the ${data} before the cold night and the red points show the ${data} after it, for all trees along the southern wall`;
    expect(uncertain(doc([plot('apple', 'yield'), plot('pear', 'yield')]), doc([plot('apple', 'weight'), plot('pear', 'weight')]))).toEqual({});
  });

  it('trusts figures with the same fingerprint', () => {
    expect(uncertain(doc([seedlings], ['graphic']), doc([seedlings, seedlings], ['graphic', 'other']))).toEqual({});
  });

  it('accepts what the user decided, for the pair and for the alternative', () => {
    const [A, B] = [doc([seedlings]), doc([seedlings, seedlings])];
    expect(Object.keys(uncertain(A, B))).toEqual(['1→1']);
    expect(uncertain(A, B, [{ kind: 'figure', a: '1', b: '1' }])).toEqual({});
    expect(uncertain(A, B, [{ kind: 'figure', a: '1', b: '2' }])).toEqual({});
    expect(uncertain(A, B, [{ kind: 'figure', a: null, b: '2' }])).toEqual({});
  });
});
