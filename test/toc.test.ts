import { expect, it } from 'vitest';
import { markToc } from '../src/extract/structure';
import type { DocModel, Line, Word } from '../src/extract/types';

it('uses the destination column to recognise wrapped and unnumbered contents entries', () => {
  const words: Word[] = [];
  const lines: Line[] = [];
  function row(text: string, left = 72, right = 504, gap = 36, page = 0) {
    const id = lines.length;
    const base = 100 + id * 14;
    const pieces = text.split(' ');
    const last = pieces.pop()!;
    const wordIds = [pieces.join(' '), last].map((part, i) => {
      const wid = words.length;
      const start = right - last.length * 5;
      words.push({ id: wid, page, line: id, text: part, norm: part, box: [i ? start : left, base - 10, i ? right : start - gap, base] });
      return wid;
    });
    lines.push({ id, page, text, num: null, box: [left, base - 10, right, base], base, size: 12,
      kind: 'body', words: wordIds, section: -1, object: -1 });
  }

  for (const [i, name] of ['Clay', 'Tools', 'Glazing', 'Firing', 'Pigments'].entries()) row(`${name} . . . . . . ${i + 1}`);
  row('B Preparing a batch of stoneware using');
  row('locally sourced pigments 36', 90);
  row('Further reading 41');
  row('The firing cycle finished at 19', 72, 504, 3);
  row('Spare tiles in crate 28', 72, 320);
  row('Only this entry . . . . . . 44', 72, 504, 36, 1);
  row('The final shelf held 12', 72, 504, 36, 1);

  markToc({ numPages: 2, lines, words } as DocModel);
  expect(lines.map((l) => l.kind)).toEqual([...Array(8).fill('toc'), 'body', 'body', 'toc', 'body']);
});
