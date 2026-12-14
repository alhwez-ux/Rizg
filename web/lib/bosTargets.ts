import type { BosDirection } from "@/lib/bosQuality";

export interface BosTargetLevels {
  target1: number;
  target2: number;
}

function roundPx(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Display targets from the levels already on the row.
 * The first step repeats the sweep-to-entry distance beyond the entry.
 * The second step repeats that distance again. Detection is unchanged.
 */
export function bosTargets(row: {
  direction: BosDirection;
  sweep: number;
  bos: number;
  bosClose: number;
}): BosTargetLevels | null {
  const entry = row.bosClose;
  const sweep = row.sweep;
  const structure = row.bos;
  if (!(entry > 0) || !(sweep > 0) || !(structure > 0)) return null;
  const fromEntry = row.direction === "bullish" ? entry - sweep : sweep - entry;
  const fromStructure = row.direction === "bullish" ? structure - sweep : sweep - structure;
  const span = fromEntry > 0 ? fromEntry : fromStructure;
  if (!(span > 0)) return null;
  const sign = row.direction === "bullish" ? 1 : -1;
  return {
    target1: roundPx(entry + sign * span),
    target2: roundPx(entry + sign * span * 2),
  };
}
