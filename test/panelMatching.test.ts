import { expect, it } from 'vitest';
import type { Alignment } from '../src/align/align';
import { matchObjects, resolvePanelMatches } from '../src/align/objects';
import type { DocModel, DocObject } from '../src/extract/types';

const alignment = { tokensA: [], tokensB: [], changes: [] } as unknown as Alignment;

function figure(pages: string[][]): DocModel {
  const objects = pages.map((hashes, page): DocObject => ({
    kind: 'figure', id: page, number: '1', page, caption: 'Winter garden.', lines: [],
    hashes, parts: hashes.map(() => [0, 0, 64, 64]), box: [0, 0, 64, 64],
  }));
  return { objects, lines: [], numPages: pages.length } as unknown as DocModel;
}

function pairs(a: string[][], b: string[][]) {
  const matches = matchObjects(figure(a), figure(b), alignment);
  expect(matches).toHaveLength(1);
  return matches[0].parts;
}

it.each([false, true])('anchors an edit after a stable panel with a page split of %s', split => {
  const a = [['gate', 'bench', 'tree']];
  const b = split ? [['snow', 'gate'], ['seat', 'tree']] : [['snow', 'gate', 'seat', 'tree']];
  expect(pairs(a, b)).toContainEqual({ a: 1, b: 2, sameHash: false });
  expect(pairs(b, a)).toContainEqual({ a: 2, b: 1, sameHash: false });
});

it('defers a choice between two unmatched panels before the same anchor', () => {
  const a = [['bench', 'tree']];
  const b = [['snow', 'seat'], ['tree']];
  for (const matches of [pairs(a, b), pairs(b, a)]) {
    expect(matches.filter(p => p.a !== null && p.b !== null)).toHaveLength(1);
    expect(matches.filter(p => p.unresolved)).toHaveLength(3);
  }
});

it('keeps a surplus copy of an exact fingerprint out of the candidates for an edited panel', () => {
  const a = [['leaf', 'bench'], ['leaf', 'gate']];
  const b = [['leaf', 'seat'], ['leaf', 'leaf', 'door']];
  expect(pairs(a, b)).toContainEqual({ a: 3, b: 4, sameHash: false });
  expect(pairs(a, b)).toContainEqual({ a: null, b: 3, sameHash: false });
  expect(pairs(b, a)).toContainEqual({ a: 4, b: 3, sameHash: false });
  expect(pairs(b, a)).toContainEqual({ a: 3, b: null, sameHash: false });
});

it('requires evidence to pair leftovers across different gaps', () => {
  const matches = pairs([['shed', 'gate'], ['tree', 'bench']], [['cabin', 'tree'], ['seat', 'snow']]);
  expect(matches.filter(p => p.a !== null && p.b !== null)).toEqual([{ a: 2, b: 1, sameHash: true }]);
});

it('keeps residual uncertainty after confirming only some visual counterparts', () => {
  const original = pairs([['shed', 'gate', 'tree']], [['snow', 'cabin', 'door', 'tree']]);
  const partial = resolvePanelMatches(original, [[0, 1]]);
  expect(partial.filter(p => p.unresolved)).toHaveLength(3);
  expect(partial).toContainEqual({ a: 0, b: 1, sameHash: false });
  const resolved = resolvePanelMatches(partial, [[1, 2]]);
  expect(resolved.some(p => p.unresolved)).toBe(false);
  expect(resolved).toContainEqual({ a: null, b: 0, sameHash: false });
});
