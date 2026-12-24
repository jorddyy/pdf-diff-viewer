import { beforeAll, describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { alignDocs, type Alignment } from '../src/align/align';
import { captionsOfNewFigures } from '../src/align/captions';
import { matchObjects, matchSections, type ObjectMatch } from '../src/align/objects';
import { parseComments } from '../src/comments/parse';
import { makeExample, type Example } from '../src/example';
import { extractDocument } from '../src/extract/document';
import type { DocModel } from '../src/extract/types';
import { differingParts } from '../src/ui/shortNames';
import { nodeInflate } from '../scripts/node-pdf';

async function extract(bytes: ArrayBuffer, name: string): Promise<DocModel> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), verbosity: 0 }).promise;
  try {
    return await extractDocument(pdf, pdfjs.OPS, name, { bytes: new Uint8Array(bytes), inflate: nodeInflate });
  } finally {
    await pdf.loadingTask.destroy();
  }
}

describe('the built-in example', () => {
  let example: Example;
  let A: DocModel;
  let B: DocModel;
  let al: Alignment;
  let matches: ObjectMatch[];
  beforeAll(async () => {
    example = await makeExample();
    [A, B] = await Promise.all(example.files.map((f) => extract(f.bytes, f.name)));
    al = alignDocs(A, B);
    matches = matchObjects(A, B, al);
  });
  const text = (side: 'a' | 'b', ids: number[]) => ids.map((t) => (side === 'a' ? al.tokensA : al.tokensB)[t].norm).join(' ');

  it('is the same every time, so it is stored once', async () => {
    const again = await makeExample();
    example.files.forEach((f, i) => expect(Buffer.from(again.files[i].bytes).equals(Buffer.from(f.bytes))).toBe(true));
  });

  it('shows every kind of change', () => {
    const numbers = al.changes.filter((c) => c.cls === 'numeric').map((c) => `${text('a', c.aTokens)} → ${text('b', c.bTokens)}`);
    expect(numbers.join('\n')).toMatch(/1250 → 1480/);
    expect(numbers.join('\n')).toMatch(/2\.1 → 1\.4/);
    const moved = al.changes.filter((c) => c.kind === 'moved');
    expect(moved).toHaveLength(1);
    expect(text('b', moved[0].bTokens)).toMatch(/calm days/);
    expect(al.changes.some((c) => c.cls === 'text' && /prefered/.test(text('a', c.aTokens)))).toBe(true);
    expect(matchSections(A, B, al).filter((s) => s.a !== null && s.b !== null)).toHaveLength(3);
  });

  it('has a new, a changed and an unchanged figure', () => {
    const figs = matches.filter((m) => m.kind === 'figure').map((m) => [m.a === null ? null : A.objects[m.a].number, m.b === null ? null : B.objects[m.b].number, m.status]);
    expect(figs).toHaveLength(3);
    expect(figs).toContainEqual([null, '1', 'added']);
    expect(figs.find((f) => f[0] === '1')?.[1]).toBe('2');
    expect(figs).toContainEqual(['2', '3', 'identical']);
  });

  it('comments on lines that say what the comment quotes', () => {
    const items = parseComments(example.comments).items;
    expect(items).toHaveLength(5);
    for (const [, line, quoted] of example.comments.matchAll(/L(\d+):.*?"([^"]+)"/g)) {
      expect(A.lines.find((l) => l.num === Number(line))?.text).toContain(quoted);
    }
  });

  it('lists the caption of a new figure only with that figure', () => {
    const captions = captionsOfNewFigures(A, B, al, matches);
    const added = matches.find((m) => m.kind === 'figure' && m.status === 'added')!;
    expect(captions.size).toBeGreaterThan(0);
    expect([...new Set(captions.values())]).toEqual([added.id]);
    const words = [...captions.keys()].map((id) => text('b', al.changes[id].bTokens)).join(' ');
    expect(words).toMatch(/Sketch of the marked track/);
    // And the other way round for a figure that was removed.
    const back = alignDocs(B, A);
    expect(captionsOfNewFigures(B, A, back, matchObjects(B, A, back)).size).toBeGreaterThan(0);
  });
});

describe('short names for files without a version number', () => {
  it('keeps where long names differ, in whole words', () => {
    expect(differingParts(['Garden_note_final_draft', 'Garden_note_after_review'])).toEqual(['…final_draft', '…after_review']);
  });
  it('leaves short, single and unrelated names alone', () => {
    for (const names of [['v1', 'v2'], ['A_very_long_name_of_one_file'], ['Orchard_and_garden_plan', 'Harbour_and_lighthouse_plan']]) expect(differingParts(names)).toEqual(names);
  });
  it('never leaves a name empty', () => {
    const names = ['Garden_note_of_the_village_', 'Garden_note_of_the_village_second'];
    expect(differingParts(names).every((n) => n.length > 1)).toBe(true);
  });
});
