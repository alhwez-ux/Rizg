import { buildRadarTradePlan, graduatedTargets, moneyRound, tickSize, type RadarTradeInput } from "@/lib/tradeTargets";

export type RadarSetupStatus = "active" | "invalidated";

export interface RadarSetup {
  status: RadarSetupStatus;
  entry: number;
  exit: number;
  nextResistance: number;
  second: number;
  probes: number;
  sessionDate: string;
}

export interface RadarSetupStore {
  read(symbol: string): RadarSetup | null;
  write(symbol: string, setup: RadarSetup): void;
}

const STORAGE_KEY = "rizg-radar-setup-v1";

function price(value: number | string | null | undefined): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function riyadhSessionDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function levelsOf(plan: { entry: number; stop: number; first: number; second: number }, sessionDate: string): RadarSetup {
  return {
    status: "active",
    entry: plan.entry,
    exit: plan.stop,
    nextResistance: plan.first,
    second: plan.second,
    probes: 0,
    sessionDate,
  };
}

/** Price must clear the resistance by more than one noisy tick. */
function breakoutCushion(resistance: number): number {
  return Math.max(resistance * 0.0015, 0.02);
}

function volumeConfirms(snapshot: RadarTradeInput): boolean {
  const volume = price(snapshot.volumeRatio);
  const buy = price(snapshot.buyRatio);
  const flow = typeof snapshot.netFlow === "number" ? snapshot.netFlow : Number(snapshot.netFlow);
  return (volume != null && volume >= 1.2) || (buy != null && buy >= 0.55) || (Number.isFinite(flow) && flow > 0);
}

function qualifies(snapshot: RadarTradeInput | null, sessionDate: string): RadarSetup | null {
  const plan = buildRadarTradePlan(snapshot);
  if (!plan) return null;
  return levelsOf(plan, sessionDate);
}

function raisedExit(previous: RadarSetup, entry: number, broken: number): number | null {
  const underBroken = moneyRound(broken * 0.995, "down");
  let exit = Math.max(previous.exit, underBroken);
  exit = moneyRound(exit, "down");
  if (exit > previous.exit && exit < entry) return exit;
  const lifted = moneyRound(previous.exit + (entry - previous.exit) * 0.5, "down");
  if (lifted > previous.exit && lifted < entry) return lifted;
  const tick = moneyRound(entry - tickSize(entry), "down");
  return tick > previous.exit && tick < entry ? tick : null;
}

function reanchor(previous: RadarSetup, snapshot: RadarTradeInput, last: number): RadarSetup | null {
  const entry = moneyRound(last, "near");
  const broken = previous.nextResistance;
  if (!(entry > broken)) return null;
  const exit = raisedExit(previous, entry, broken);
  if (exit == null) return null;
  const ladder = graduatedTargets(entry, exit, [snapshot.resistance, snapshot.targetPrice]);
  if (!ladder || !(ladder.t1 > entry) || !(ladder.t2 > ladder.t1)) return null;
  const change = Number(snapshot.changePercent);
  if (snapshot.changePercent != null && snapshot.changePercent !== "" && Number.isFinite(change) && change > -100) {
    const limit = moneyRound((last / (1 + change / 100)) * 1.1, "down");
    if (ladder.t1 > limit) return null;
  }
  return {
    status: "active",
    entry,
    exit,
    nextResistance: ladder.t1,
    second: ladder.t2,
    probes: 0,
    sessionDate: previous.sessionDate,
  };
}

/**
 * Keep a qualified long plan fixed.
 * A tick above the next resistance does not move entry or the stop.
 * The plan advances only after a cushioned breakout that is confirmed by volume
 * or by a second print still through that cushion.
 * A print at or under the stop invalidates the setup and leaves its prices in place.
 */
export function advanceRadarSetup(
  previous: RadarSetup | null,
  snapshot: RadarTradeInput | null | undefined,
  sessionDate: string,
): RadarSetup | null {
  if (!previous || previous.sessionDate !== sessionDate) {
    return qualifies(snapshot ?? null, sessionDate);
  }
  if (previous.status === "invalidated") return previous;
  const last = price(snapshot?.lastPrice);
  if (last == null || !snapshot) return previous;
  if (last <= previous.exit) {
    return { ...previous, probes: 0, status: "invalidated" };
  }
  const threshold = previous.nextResistance + breakoutCushion(previous.nextResistance);
  if (!(last >= threshold)) {
    return previous.probes === 0 ? previous : { ...previous, probes: 0 };
  }
  const confirmed = volumeConfirms(snapshot) || previous.probes >= 1;
  if (!confirmed) return { ...previous, probes: previous.probes + 1 };
  return reanchor(previous, snapshot, last) ?? previous;
}

function readStored(symbol: string): RadarSetup | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, RadarSetup>;
    const setup = parsed?.[symbol];
    return setup && typeof setup === "object" ? setup : null;
  } catch {
    return null;
  }
}

function writeStored(symbol: string, setup: RadarSetup) {
  if (typeof window === "undefined") return;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, RadarSetup>) : {};
    parsed[symbol] = setup;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    /* private mode */
  }
}

const browserStore: RadarSetupStore = {
  read: readStored,
  write: writeStored,
};

export function resolveRadarSetup(
  symbol: string,
  snapshot: RadarTradeInput | null | undefined,
  now: Date = new Date(),
  store: RadarSetupStore = browserStore,
): RadarSetup | null {
  const sessionDate = riyadhSessionDate(now);
  const stored = store.read(symbol);
  const previous = stored?.sessionDate === sessionDate ? stored : null;
  const next = advanceRadarSetup(previous, snapshot, sessionDate);
  if (next && next !== previous) store.write(symbol, next);
  return next ?? previous;
}
