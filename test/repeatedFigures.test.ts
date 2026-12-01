import { describe, expect, it } from 'vitest';
import { repeatedFigurePairs } from '../src/align/repeatedFigures';
import type { Token } from '../src/align/tokens';
import type { DocModel, DocObject } from '../src/extract/types';

const caption = 'Figure 1: Distribution of simulated events across several selected regions and categories';
function figure(id: number, page: number): DocObject {
  return { id, kind: 'figure', number: String(id + 1), page, box: [0, 0, 10, 10],
    parts: [[0, 0, 5, 5], [5, 0, 10, 5]], hashes: ['', ''], caption, lines: [] };
}
function doc(pages: number[]): DocModel {
  return { objects: pages.map((page, id) => figure(id, page)), lines: [], numPages: 25 } as unknown as DocModel;
}
function run(A: DocModel, B: DocModel, links: Array<[number, number]>, provisional: Array<[number, number]> = []) {
  const ta: Token[] = [], tb: Token[] = [];
  for (const [pa, pb] of links) {
    const line = A.lines.length;
    A.lines.push({ id: line, page: pa, kind: 'body' } as DocModel['lines'][number]);
    B.lines.push({ id: line, page: pb, kind: 'body' } as DocModel['lines'][number]);
    for (let word = 0; word < 3; word++) {
      ta.push({ norm: `word${word}`, words: [], line });
      tb.push({ norm: `word${word}`, words: [], line });
    }
  }
  return repeatedFigurePairs(A, B, new Map(), new Map(), ta, tb,
    Int32Array.from(ta, (_, i) => i), provisional);
}

describe('repeated figure pairing', () => {
  const oldPages = [2, 10, 18], newPages = [3, 11, 19];
  const evidence: Array<[number, number]> = [[2, 11], [2, 11], [10, 19], [10, 19], [18, 3], [18, 3]];

  it('pairs a reordered family using independent aligned body lines', () => {
    expect(run(doc(oldPages), doc(newPages), evidence)).toEqual([[0, 1], [1, 2], [2, 0]]);
  });

  it('works with editions reversed', () => {
    expect(run(doc(newPages), doc(oldPages), evidence.map(([a, b]) => [b, a]))).toEqual([[0, 2], [1, 0], [2, 1]]);
  });

  it('refuses a tie between plausible counterparts', () => {
    const links: Array<[number, number]> = [[2, 3], [2, 3], [2, 11], [2, 11]];
    expect(run(doc(oldPages), doc(newPages), links)).toEqual([]);
  });

  it('requires both flanking figures for a final occurrence without prose', () => {
    function edition() {
      const d = doc([2, 9, 10, 11]);
      d.objects[1].caption = 'Cloud cover yesterday';
      d.objects[3].caption = 'Expected rainfall tomorrow';
      return d;
    }
    const links: [number, number][] = [[2, 2], [2, 2]];
    expect(run(edition(), edition(), links, [[1, 1]])).toEqual([[0, 0]]);
    expect(run(edition(), edition(), links, [[1, 1], [3, 3]])).toEqual([[0, 0], [2, 2]]);
  });

  it('refuses to infer a match without aligned prose', () => {
    expect(run(doc(oldPages), doc(newPages), [])).toEqual([]);
  });
});
