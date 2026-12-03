export type ContinuationRead =
  | { kind: "up" | "down"; level: number }
  | { kind: "range"; low: number; high: number };

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** Local session structure. Missing bounds stay unlabeled instead of inventing a level. */
export function continuationRead(input: {
  price?: number | null;
  vwap?: number | null;
  high?: number | null;
  low?: number | null;
  change?: number | null;
}): ContinuationRead | null {
  const price = finite(input.price);
  const vwap = finite(input.vwap);
  const high = finite(input.high);
  const low = finite(input.low);
  const change = typeof input.change === "number" && Number.isFinite(input.change) ? input.change : null;
  if (price == null) return null;
  if (high != null && low != null && high > low) {
    const width = (high - low) / price;
    const inside = price > low && price < high;
    const muted = change == null || Math.abs(change) < 0.4;
    if (inside && muted && width >= 0.004 && width <= 0.03) {
      return { kind: "range", low, high };
    }
  }
  if (vwap != null && change != null && change >= 0.15 && price >= vwap) {
    const floor = low != null && low <= price ? Math.max(low, Math.min(vwap, price)) : vwap;
    return { kind: "up", level: floor };
  }
  if (vwap != null && change != null && change <= -0.15 && price < vwap) {
    return { kind: "down", level: vwap };
  }
  return null;
}
