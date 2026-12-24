/** Longer names are shortened to where they differ. */
const LONG = 18;

/**
 * Names for a narrow place: when files have no version number their labels are
 * whole file names, alike except for one part. Leaves out the words that all
 * of them start with ("Garden_note_final_draft", "Garden_note_after_review" →
 * "…final_draft", "…after_review"). Short names stay as they are.
 */
export function differingParts(names: string[]): string[] {
  if (names.length < 2 || !names.some((n) => n.length > LONG)) return names;
  const [first, ...rest] = names;
  let n = 0;
  while (n < first.length && rest.every((x) => x[n] === first[n])) n++;
  // Whole words only, and something must be left of every name.
  while (n > 0 && !/[-_ .]/.test(first[n - 1])) n--;
  if (n < 4 || names.some((x) => x.length <= n)) return names;
  return names.map((x) => `…${x.slice(n)}`);
}
