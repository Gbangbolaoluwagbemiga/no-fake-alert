/** "3, 7" -> [3, 7]. Blank entries are skipped: an empty AD_IDS means no ads, not ad 0. */
export const parseAdIds = (s: string): number[] =>
  s.split(",").map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number);
