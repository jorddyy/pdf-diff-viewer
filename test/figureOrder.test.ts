import { expect, it } from 'vitest';
import { alignDocs } from '../src/align/align';
import { matchObjects } from '../src/align/objects';
import type { DocModel, Rect } from '../src/extract/types';

/** A document with one captioned figure per page. */
function edition(captions: string[]): DocModel {
  const d = { name: '', label: '', numPages: captions.length, pages: [], words: [], lines: [], objects: [], sections: [] } as unknown as DocModel;
  captions.forEach((text, id) => {
    const box: Rect = [72, 300, 500, 312];
    const caption = `Figure ${id + 1}: ${text}`;
    const words = caption.split(' ').map((w, i) =>
      d.words.push({ id: d.words.length, text: w, norm: w, page: id, line: id, box: [72 + 20 * i, 300, 90 + 20 * i, 312] }) - 1);
    d.lines.push({ id, page: id, num: null, box, base: 310, size: 10, kind: 'caption', words, text: caption, section: -1, object: id });
    d.objects.push({ id, kind: 'figure', number: String(id + 1), page: id, box, parts: [[72, 100, 300, 280]], hashes: [''], caption, lines: [id] });
  });
  return d;
}
function pairs(A: DocModel, B: DocModel): string[] {
  return matchObjects(A, B, alignDocs(A, B)).map((m) => `${m.a === null ? '-' : A.objects[m.a].number}→${m.b === null ? '-' : B.objects[m.b].number}`).sort();
}

const series = 'Height of the seedlings in the sheltered bed after watering';

const rest = ['Tools hanging beside the workshop door', 'Boats returning through the calm harbour', 'Clay pots drying under a linen cover', 'Apple harvest by orchard row and month', 'Birds counted around the shallow pond'];

it('keeps figures with the same caption in order when a figure is inserted before them', () => {
  // Number and position alone favour Figure 2 → Figure 2, which leaves Figure 1 → Figure 3.
  const old = edition([series, series, ...rest]);
  const next = edition(['Rainfall recorded near the old village library', series, series, ...rest]);
  expect(pairs(old, next).slice(0, 4)).toEqual(['-→1', '1→2', '2→3', '3→4']);
});

it('follows clearly different captions that change places', () => {
  const roses = 'Climbing roses along the southern wall in early summer';
  expect(pairs(edition([series, roses]), edition([roses, series]))).toEqual(['1→2', '2→1']);
});
