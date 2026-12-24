export interface GraduatedTargets {
  t1: number;
  t2: number;
  t3: number;
}

function cents(value: number): number {
  return Math.round(value * 100);
}

function fromCents(value: number): number {
  return value / 100;
}

function price(value: number | string | null | undefined): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * Three long targets from the displayed entry and stop.
 * Risk is entry − stop. Stations are 1R, 2R and 3R.
 * A real resistance above entry replaces a station only when it falls in that station's band.
 */
export function graduatedTargets(
  entry: number | string | null | undefined,
  stop: number | string | null | undefined,
  resistances: Array<number | string | null | undefined> = [],
): GraduatedTargets | null {
  const entryPrice = price(entry);
  const stopPrice = price(stop);
  if (entryPrice == null || stopPrice == null || !(entryPrice > stopPrice)) return null;
  const entryCents = cents(entryPrice);
  const risk = entryCents - cents(stopPrice);
  if (risk <= 0) return null;
  const at = (multiple: number) => moneyRound(fromCents(entryCents + multiple * risk), "down");
  const levels = resistances
    .map((level) => price(level))
    .filter((level): level is number => level != null && level > entryPrice)
    .sort((left, right) => left - right);

  const picked: number[] = [];
  for (const multiple of [1, 2, 3]) {
    const prior = picked.length ? picked[picked.length - 1] : entryPrice;
    const span = risk / 100;
    const floor = multiple === 1 ? Math.max(prior, entryPrice + 0.5 * span) : entryPrice + (multiple - 0.5) * span;
    const cap = entryPrice + (multiple + 0.5) * span;
    const hit = levels.find((level) => level > prior && level >= floor && level <= cap);
    const next = hit != null ? moneyRound(hit, "down") : at(multiple);
    picked.push(next > prior ? next : at(multiple));
  }
  if (!(picked[0] > entryPrice) || !(picked[1] > picked[0]) || !(picked[2] > picked[1])) return null;
  return { t1: picked[0], t2: picked[1], t3: picked[2] };
}

export interface RadarTradeLevels {
  entry: number;
  stop: number;
  first: number;
  second: number;
}

export interface RadarTradeInput {
  lastPrice?: number | string | null;
  vwap?: number | string | null;
  bid?: number | string | null;
  atr?: number | string | null;
  support?: number | string | null;
  resistance?: number | string | null;
  suggestedEntry?: number | string | null;
  targetPrice?: number | string | null;
  stopLoss?: number | string | null;
  volumeRatio?: number | string | null;
  buyRatio?: number | string | null;
  netFlow?: number | string | null;
  /** Session change in percent; the previous close it implies caps targets at the +10% limit. */
  changePercent?: number | string | null;
}

/** Tadawul price tick, same bands as the backend signal engine. */
export function tickSize(value: number): number {
  if (value < 25) return 0.01;
  if (value < 50) return 0.02;
  if (value < 100) return 0.05;
  return 0.1;
}

export function moneyRound(value: number, mode: "up" | "down" | "near"): number {
  const step = tickSize(value);
  const units = Number((value / step).toFixed(6));
  const rounded = mode === "up" ? Math.ceil(units) : mode === "down" ? Math.floor(units) : Math.round(units);
  return Number((rounded * step).toFixed(2));
}

function limitUp(input: RadarTradeInput): number | null {
  const last = price(input.lastPrice);
  const change = typeof input.changePercent === "number" ? input.changePercent : Number(input.changePercent);
  if (last == null || input.changePercent == null || input.changePercent === "" || !Number.isFinite(change) || change <= -100) {
    return null;
  }
  const previous = last / (1 + change / 100);
  return previous > 0 ? moneyRound(previous * 1.1, "down") : null;
}

function nearReference(candidate: number, reference: number | null, band = 0.04): boolean {
  if (reference == null) return true;
  return Math.abs(candidate - reference) / reference <= band;
}

function chooseEntry(input: RadarTradeInput): number | null {
  const last = price(input.lastPrice);
  const vwap = price(input.vwap);
  const bid = price(input.bid);
  const suggested = price(input.suggestedEntry);
  const anchor = last ?? vwap;

  if (suggested != null && nearReference(suggested, anchor)) {
    return moneyRound(suggested, "near");
  }

  if (last != null && vwap != null && last > vwap && nearReference(vwap, last, 0.08)) {
    if (bid != null && bid > vwap && bid <= last) return moneyRound(Math.max(bid, vwap), "near");
    return moneyRound(vwap, "near");
  }

  if (bid != null && nearReference(bid, last ?? vwap, 0.03) && (last == null || bid <= last * 1.002)) {
    return moneyRound(bid, "near");
  }
  if (last != null) return moneyRound(last, "near");
  if (vwap != null) return moneyRound(vwap, "near");
  if (suggested != null) return moneyRound(suggested, "near");
  return null;
}

function structuralStop(entry: number, atr: number | null, support: number | null): number | null {
  const span = atr != null && atr > 0 && atr <= entry * 0.2 ? Math.min(atr, entry * 0.08) : entry * 0.012;
  let stop = entry - Math.max(span, entry * 0.008);
  if (support != null && support > 0 && support < entry) {
    const structural = support * 0.995;
    const room = entry - structural;
    const near = room > 0 && room <= Math.max(span * 2, entry * 0.025);
    if (near && structural > 0 && structural < entry) stop = Math.min(stop, structural);
  }
  if (!(stop > 0) || stop >= entry) stop = entry * 0.985;
  const rounded = moneyRound(stop, "down");
  if (rounded > 0 && rounded < entry) return rounded;
  const nudged = moneyRound(entry - tickSize(entry), "down");
  return nudged > 0 && nudged < entry ? nudged : null;
}

/**
 * Entry, two targets, and a stop for one radar card.
 * Uses a valid quoted plan when it still sits on the live print.
 * Otherwise builds the levels from last price, VWAP, bid, ATR, and the session range.
 * Returns null when no price reference exists.
 */
export function buildRadarTradePlan(input: RadarTradeInput | null | undefined): RadarTradeLevels | null {
  if (!input) return null;
  const entry = chooseEntry(input);
  if (entry == null) return null;

  const quotedStop = price(input.stopLoss);
  let stop: number | null = null;
  if (quotedStop != null && quotedStop < entry && (entry - quotedStop) / entry <= 0.12) {
    const rounded = moneyRound(quotedStop, "down");
    if (rounded > 0 && rounded < entry) stop = rounded;
  }
  if (stop == null) stop = structuralStop(entry, price(input.atr), price(input.support));
  if (stop == null || !(entry > stop)) return null;

  const ladder = graduatedTargets(entry, stop, [input.resistance, input.targetPrice]);
  if (!ladder || !(ladder.t1 > entry) || !(ladder.t2 > ladder.t1)) return null;
  const ceiling = limitUp(input);
  if (ceiling != null && ladder.t1 > ceiling) return null;
  return { entry, stop, first: ladder.t1, second: ladder.t2 };
}
