import type { DocModel, DocObject } from '../extract/types';

/** Link consecutive pages of a numbered figure. Each page keeps its own crop coordinates. */
export function continuedFigures(doc: DocModel): Map<number, number> {
  const next = new Map<number, number>();
  let previous: DocObject | undefined;
  for (const object of doc.objects) {
    if (object.kind !== 'figure') continue;
    if (previous && object.number && object.number === previous.number && object.page === previous.page + 1) {
      next.set(previous.id, object.id);
    }
    previous = object;
  }
  return next;
}

/** Map every page-local figure to the first page of its logical figure. */
export function figureRoots(next: Map<number, number>): Map<number, number> {
  const roots = new Map<number, number>();
  const tails = new Set(next.values());
  for (const first of next.keys()) {
    if (tails.has(first)) continue;
    for (let id: number | undefined = first; id !== undefined; id = next.get(id)) roots.set(id, first);
  }
  return roots;
}
