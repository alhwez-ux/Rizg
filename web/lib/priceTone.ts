import { amdTargetNotice } from "@/lib/amdRadar";
import type { BosDirection } from "@/lib/bosQuality";
import { fvgTargetNotice } from "@/lib/fvgRadar";

export type PriceTone = "entry" | "sell";

/**
 * Display reading of prices already on the row.
 * A bullish entry is met when the live price is at or above that entry.
 * A bearish break is the sell signal when the live price is at or under that close.
 */
export function bosPriceTone(row: {
  lastPrice: number;
  bosClose: number;
  direction: BosDirection;
  target1?: number | null;
}): PriceTone | null {
  const price = row.lastPrice;
  const entry = row.bosClose;
  if (!(price > 0) || !(entry > 0)) return null;
  if (row.direction === "bearish") return price <= entry ? "sell" : null;
  if (row.target1 != null && row.target1 > 0 && price >= row.target1) return "sell";
  return price >= entry ? "entry" : null;
}

/**
 * Display reading. The sell side uses the existing target notice, and it covers the entry color.
 */
export function fvgPriceTone(row: { lastPrice: number; entry: number | null; target: number | null; stop: number | null }): PriceTone | null {
  const price = row.lastPrice;
  if (!(price > 0)) return null;
  if (fvgTargetNotice(row)?.achieved) return "sell";
  if (row.entry != null && row.entry > 0 && price >= row.entry) return "entry";
  return null;
}

/** Display reading. The AMD sell side uses the existing target notice, and it covers the entry color. */
export function amdPriceTone(row: { lastPrice: number; entry: number | null; target: number | null; stop: number | null }): PriceTone | null {
  const price = row.lastPrice;
  if (!(price > 0)) return null;
  if (amdTargetNotice(row)?.achieved) return "sell";
  if (row.entry != null && row.entry > 0 && price >= row.entry) return "entry";
  return null;
}
