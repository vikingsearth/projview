/* pure line-diff helper (no DOM) - importable by tests */

// The lines at the start and at the end that are the same in both texts.
// Only the lines between them changed. head + tail is never more than the
// shorter text, so a line is never counted at both ends.
export function unchangedEnds(before, after) {
  const most = Math.min(before.length, after.length);
  let head = 0;
  while (head < most && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { head, tail };
}
