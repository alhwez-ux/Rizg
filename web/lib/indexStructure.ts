import type { TasiCorrectionState } from "@/lib/tasiCorrection";
import { tasiSessionPhase } from "@/lib/tasiClock";

const CUSHION = 0.0015;
const STALE_MS = 15 * 60 * 1000;
/** Still above support, with about two percent of lead before the breakdown. */
const DROP_LEAD = 0.02;
/** Closer than the drop lead, and still above the rebound print. */
const REBOUND_LEAD = 0.008;
/** Under resistance by this much counts as a rejection while support is still below. */
const REJECTION = 0.005;

export type IndexStructure = {
  side: "down" | "up";
  note: "profit" | "correction" | "room" | "breakout";
  level: number;
  points: number;
};

export type EarlyIndexWarning = {
  kind: "pre_drop" | "pre_rebound";
  level: number;
  points: number;
};

export type IndexPathLevels = {
  rebound: number | null;
  continuation: number | null;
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

const EARLY_LOCKED = new Set<TasiCorrectionState>(["approach", "confirmed", "ending", "rebound"]);

/** Lead warning while the print is still above support. Classification formulas stay as they are. */
export function earlyIndexWarning(input: {
  live: number | null | undefined;
  change: number | null | undefined;
  support: number | null | undefined;
  resistance: number | null | undefined;
  state?: TasiCorrectionState | null;
  citedLevel?: number | null;
}): EarlyIndexWarning | null {
  if (input.state != null && EARLY_LOCKED.has(input.state)) return null;
  const live = finite(input.live);
  const support = finite(input.support);
  if (live == null || support == null || live <= support * (1 + CUSHION)) return null;
  const gap = (live - support) / live;
  const change = finite(input.change);
  const down = change != null && change < 0;
  const flat = change == null || change === 0;
  const resistance = finite(input.resistance);
  const rejected =
    resistance != null &&
    live < resistance &&
    (resistance - live) / resistance <= REJECTION &&
    (down || flat);
  const cited = finite(input.citedLevel);
  const citedLate = input.state === "continue_down" && cited != null && cited > live * (1 + CUSHION);
  const approaching = down || rejected || citedLate;
  if (!approaching) return null;
  const beforeRebound = gap <= REBOUND_LEAD && (down || citedLate);
  const beforeDrop = (down && gap <= DROP_LEAD) || rejected || citedLate;
  if (!beforeRebound && !beforeDrop) return null;
  return {
    kind: beforeRebound ? "pre_rebound" : "pre_drop",
    level: support,
    points: roundPoints(live - support),
  };
}

export function holdEarlyWarning(
  published: EarlyIndexWarning | null,
  pendingKey: string | null,
  votes: number,
  next: EarlyIndexWarning | null,
): { published: EarlyIndexWarning | null; pendingKey: string | null; votes: number } {
  if (published == null && next == null) return { published: null, pendingKey: null, votes: 0 };
  if (published == null && next != null) return { published: next, pendingKey: null, votes: 0 };
  if (published != null && next != null && next.kind === published.kind) {
    return { published: next, pendingKey: null, votes: 0 };
  }
  const key = next == null ? "clear" : next.kind;
  const count = pendingKey === key ? votes + 1 : 1;
  if (count >= 2) return { published: next, pendingKey: null, votes: 0 };
  return { published, pendingKey: key, votes: count };
}

/**
 * Display references only. The rebound is the published strong support.
 * Continuation is that same support while a decline is still above it, or the
 * published resistance while a rise is still below it. No new level is calculated.
 */
export function indexPathLevels(input: {
  live: number | null | undefined;
  change: number | null | undefined;
  support: number | null | undefined;
  resistance: number | null | undefined;
}): IndexPathLevels {
  const live = finite(input.live);
  const change = finite(input.change);
  const support = finite(input.support);
  const resistance = finite(input.resistance);
  if (live == null || change == null || change === 0) return { rebound: null, continuation: null };
  if (change < 0) {
    const ahead = support != null && support < live ? support : null;
    return { rebound: support, continuation: ahead };
  }
  return {
    rebound: support != null && support < live ? support : null,
    continuation: resistance != null && resistance > live ? resistance : null,
  };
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
