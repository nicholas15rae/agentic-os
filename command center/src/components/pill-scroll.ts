/**
 * The scrollLeft that brings a pill into view inside a sideways pill row, with `pad` px to spare
 * (it moves only as far as needed). Positions are relative to the row's scrolled content. Pure.
 */
export function pillScrollLeft(row: { scrollLeft: number; width: number; scrollWidth: number }, pill: { left: number; width: number }, pad = 16): number {
  const max = Math.max(0, row.scrollWidth - row.width);
  let next = row.scrollLeft;
  if (pill.left - pad < row.scrollLeft) next = pill.left - pad;
  else if (pill.left + pill.width + pad > row.scrollLeft + row.width) next = pill.left + pill.width + pad - row.width;
  return Math.min(max, Math.max(0, next));
}
