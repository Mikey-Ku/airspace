import type { Row } from "./types";

export const n = (r: Row, k: string) => (r[k] == null ? null : Number(r[k]));

/** Weighted mean of a column over rows, weights from another column (skips missing values). */
export function weighted(rows: Row[], col: string, w: string): number | null {
  let s = 0, d = 0;
  for (const r of rows) {
    const v = n(r, col), ww = n(r, w);
    if (v == null || ww == null) continue;
    s += v * ww;
    d += ww;
  }
  return d ? s / d : null;
}
