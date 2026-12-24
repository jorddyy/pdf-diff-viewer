import { beforeAll, describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { alignDocs, type Alignment } from '../src/align/align';
import { makeExample } from '../src/example';
import { extractDocument } from '../src/extract/document';
import type { DocModel } from '../src/extract/types';
import type { Entry } from '../src/ui/ChangeList';
import { fold, searchTexts } from '../src/ui/search';
import { nodeInflate } from '../scripts/node-pdf';

describe('search', () => {
  let docs: DocModel[];
  let al: Alignment;
  let entries: Entry[];
  beforeAll(async () => {
    docs = await Promise.all(
      (await makeExample()).files.map(async (f) => {
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(f.bytes.slice(0)), verbosity: 0 }).promise;
        const doc = await extractDocument(pdf, pdfjs.OPS, f.name, { bytes: new Uint8Array(f.bytes), inflate: nodeInflate });
        await pdf.loadingTask.destroy();
        return doc;
      }),
    );
    al = alignDocs(docs[0], docs[1]);
    entries = al.changes.map((c) => ({ key: `t${c.id}`, type: 'text', change: c, pos: 0, section: '' }));
    entries.push({ key: 'f1', type: 'figure', pos: 0, section: '', fig: { matchId: 1, title: 'Figure 1 → Figure 2', status: 'changed', detail: 'The graphic differs.', aPage: 0, bPage: 0, captions: ['Weight of the ﬁttest penguins', 'Weight of all penguins'] } });
  });
  const find = (q: string) => [...searchTexts(entries, docs[0], docs[1], al)].filter(([, t]) => t.includes(fold(q).trim())).map(([k]) => k);

  it('finds old and new words, whatever the case', () => {
    expect(find('prefered')).toHaveLength(1);
    expect(find('PREFERRED')).toEqual(find('prefered'));
    expect(find('1480')).toHaveLength(1);
    expect(find('no such words')).toEqual([]);
  });

  it('looks through a moved paragraph to its end, which the list does not show', () => {
    const moved = al.changes.find((c) => c.kind === 'moved')!;
    expect(find('its own effort')).toEqual([`t${moved.id}`]);
  });

  it('finds figures by the caption of either version, also with ligatures', () => {
    expect(find('fittest')).toEqual(['f1']);
    expect(find('weight of all')).toEqual(['f1']);
  });

  it('does not find words across two separate texts', () => {
    expect(find('fittest penguins weight')).toEqual([]);
  });

  it('treats dashes and spaces alike', () => {
    expect(fold('Run 1–2 −  3')).toBe('run 1-2 - 3');
  });
});
