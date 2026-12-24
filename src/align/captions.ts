import { continuedFigures } from './continuedFigures';
import type { Alignment } from './align';
import type { ObjectMatch } from './objects';
import type { DocModel } from '../extract/types';

/**
 * Text changes that are nothing but the caption of an added or removed figure
 * (change id → match id). The figure's own entry already says so. Only when the
 * whole caption is new or gone: a caption partly aligned with another figure's
 * stays in the list.
 */
export function captionsOfNewFigures(A: DocModel, B: DocModel, al: Alignment, matches: ObjectMatch[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const side of ['a', 'b'] as const) {
    const doc = side === 'a' ? A : B;
    const [tokens, change] = side === 'a' ? [al.tokensA, al.aChange] : [al.tokensB, al.bChange];
    const next = continuedFigures(doc);
    const owner = new Map<number, number>();
    for (const m of matches) {
      if (m.kind !== 'figure' || m[side] === null || m[side === 'a' ? 'b' : 'a'] !== null) continue;
      for (let id: number | undefined = m[side]!; id !== undefined; id = next.get(id)) owner.set(id, m.id);
    }
    if (!owner.size) continue;
    const captions = new Map<number, Set<number>>(); // match → its changes, −1 for unchanged words
    tokens.forEach((t, i) => {
      const m = owner.get(doc.lines[t.line].object);
      if (m !== undefined) captions.set(m, (captions.get(m) ?? new Set()).add(change[i]));
    });
    const kind = side === 'a' ? 'delete' : 'insert';
    for (const [m, ids] of captions) {
      const whole = [...ids].every((id) => {
        const c = al.changes[id];
        return c?.kind === kind && (side === 'a' ? c.aTokens : c.bTokens).every((t) => owner.get(doc.lines[tokens[t].line].object) === m);
      });
      if (whole) for (const id of ids) out.set(id, m);
    }
  }
  return out;
}
