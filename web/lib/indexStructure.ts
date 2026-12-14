import type { TasiCorrectionState } from "@/lib/tasiCorrection";
import { tasiSessionPhase } from "@/lib/tasiClock";

const CUSHION = 0.0015;
const STALE_MS = 15 * 60 * 1000;

export type IndexStructure = {
  side: "down" | "up";
  note: "profit" | "correction" | "room" | "breakout";
  level: number;
  points: number;
};

/** A live-session quote that has stopped printing. A closed-market close is not stale. */
export function indexQuoteStale(marketTime: string | null | undefined, now = new Date()): boolean {
  const phase = tasiSessionPhase(now);
  if (phase !== "preopen" && phase !== "open" && phase !== "auction") return false;
  if (!marketTime) return false;
  const at = new Date(marketTime);
  if (Number.isNaN(at.getTime())) return false;
  return now.getTime() - at.getTime() > STALE_MS;
}

/** Support on a down print, resistance on an up print. The lamp formulas stay untouched. */
export function indexStructureReading(input: {
  live: number | null | undefined;
  change: number | null | undefined;
  support: number | null | undefined;
  resistance: number | null | undefined;
  state?: TasiCorrectionState | null;
}): IndexStructure | null {
  const live = finite(input.live);
  const change = finite(input.change);
  if (live == null || change == null || change === 0) return null;
  if (change < 0) {
    const support = finite(input.support);
    if (support == null) return null;
    const broken = live < support * (1 - CUSHION) || input.state === "confirmed";
    return {
      side: "down",
      note: broken ? "correction" : "profit",
      level: support,
      points: roundPoints(Math.abs(live - support)),
    };
  }
  const resistance = finite(input.resistance);
  if (resistance == null) return null;
  const broke = live > resistance * (1 + CUSHION);
  return {
    side: "up",
    note: broke ? "breakout" : "room",
    level: resistance,
    points: roundPoints(Math.abs(resistance - live)),
  };
}

export function holdIndexStructure(
  published: IndexStructure | null,
  pendingKey: string | null,
  votes: number,
  next: IndexStructure | null,
): { published: IndexStructure | null; pendingKey: string | null; votes: number } {
  if (next == null) return { published, pendingKey, votes };
  if (published == null || structureKey(next) === structureKey(published)) {
    return { published: next, pendingKey: null, votes: 0 };
  }
  const key = structureKey(next);
  const count = pendingKey === key ? votes + 1 : 1;
  if (count >= 2) return { published: next, pendingKey: null, votes: 0 };
  return { published, pendingKey: key, votes: count };
}

export function formatIndexPoints(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function structureKey(row: IndexStructure): string {
  return `${row.side}:${row.note}`;
}

function finite(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value;
}

function roundPoints(value: number): number {
  return Math.round(value * 100) / 100;
}
