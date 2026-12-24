import assert from "node:assert/strict";

import { formatPrice } from "./liquidity";
import type { RadarSetup } from "./radarSetup";
import {
  buildTechnicalReadout,
  clearSessionPrints,
  macdHistogram,
  noteSessionPrint,
  obv,
  rsi,
  sessionPrints,
  technicalAllowed,
  technicalScenarios,
  type TechnicalInput,
} from "./technicalEngine";

function rising(count: number, start = 10, step = 0.4): number[] {
  return Array.from({ length: count }, (_, index) => start + index * step);
}

function falling(count: number, start = 40, step = 0.4): number[] {
  return Array.from({ length: count }, (_, index) => start - index * step);
}

function plan(patch: Partial<RadarSetup> = {}): RadarSetup {
  return {
    status: "active",
    entry: 10,
    exit: 9,
    nextResistance: 11,
    second: 12,
    probes: 0,
    sessionDate: "2026-12-02",
    ...patch,
  };
}

function tape(patch: Partial<TechnicalInput> = {}): TechnicalInput {
  return {
    symbol: "1120",
    name: "الراجحي",
    last: 20,
    vwap: 19,
    open: 19.2,
    high: 20,
    low: 18.4,
    changePercent: 1.2,
    atr: 0.35,
    volumeRatio: 2.1,
    buyVolume: 800,
    sellVolume: 200,
    netFlow: 12_000,
    buyRatio: 0.8,
    ichimoku: "up",
    ...patch,
  };
}

const upRsi = rsi(rising(20), 14);
const downRsi = rsi(falling(20), 14);
assert.ok(upRsi != null && upRsi > 70);
assert.ok(downRsi != null && downRsi < 30);
assert.equal(rsi(rising(14), 14), null);

const turned = [...Array.from({ length: 30 }, () => 20), ...rising(16, 20.2, 0.8)];
const hist = macdHistogram(turned);
assert.ok(hist != null && hist > 0);
assert.equal(macdHistogram(rising(20)), null);

const flow = obv([10, 11, 10.5, 12], [100, 50, 40, 80]);
assert.ok(flow != null && flow > 0);
assert.equal(obv([10, 11], [0, 0]), null);

const levels = buildTechnicalReadout(tape({ last: 15, high: 20, low: 10, vwap: 15, volumeRatio: 1, buyVolume: 100, sellVolume: 100, ichimoku: null }));
assert.equal(levels?.levels.fib500, 15);
assert.equal(levels?.levels.fib382, 16.18);
assert.equal(levels?.levels.fib618, 13.82);

assert.equal(buildTechnicalReadout(tape({ symbol: "1010", name: "بنك الرياض" })), null);
assert.equal(buildTechnicalReadout(tape({ symbol: "1120", name: "صكوك الراجحي" })), null);
assert.equal(buildTechnicalReadout(tape({ symbol: "5274", name: "5274" })), null);
assert.equal(buildTechnicalReadout(tape({ symbol: "5333", name: "سندات" })), null);
assert.equal(technicalAllowed("2222", "أرامكو", "pure"), false);
assert.equal(technicalAllowed("2222", "أرامكو", "all"), true);
assert.equal(technicalAllowed("1120", "الراجحي", "pure"), false);
assert.equal(technicalAllowed("1120", "الراجحي", "all"), true);
assert.equal(technicalAllowed("7010", "اس تي سي", "pure"), true);
assert.equal(technicalAllowed("1010", "بنك الرياض", "all"), false);

const locked = plan();
const scenes = technicalScenarios(locked);
assert.match(scenes.positive, new RegExp(formatPrice(locked.entry)));
assert.match(scenes.positive, new RegExp(formatPrice(locked.nextResistance)));
assert.match(scenes.positive, new RegExp(formatPrice(locked.second)));
assert.match(scenes.positive, new RegExp(formatPrice(locked.exit)));
assert.doesNotMatch(scenes.positive, /15\.00/);
assert.match(scenes.negative, new RegExp(formatPrice(locked.exit)));
assert.match(scenes.negative, new RegExp(formatPrice(locked.entry)));

const waiting = technicalScenarios(null);
assert.match(waiting.positive, /ينتظر قفل الهدف/);
assert.match(waiting.negative, /لا يضع دخولاً/);
assert.equal(technicalScenarios(plan({ second: 10 })).positive, waiting.positive);

const invalidated = technicalScenarios(plan({ status: "invalidated" }));
assert.match(invalidated.positive, /لا يُرسم هدف جديد/);
assert.match(invalidated.negative, new RegExp(formatPrice(9)));

const breakout = buildTechnicalReadout(tape());
assert.equal(breakout?.state, "breakout");
assert.ok(breakout != null && breakout.reasons.length >= 1 && breakout.reasons.length <= 3);
assert.equal(typeof breakout?.confidence, "number");
assert.ok((breakout?.confidence ?? 0) >= 36 && (breakout?.confidence ?? 0) <= 90);

const accumulation = buildTechnicalReadout(
  tape({
    last: 19.05,
    vwap: 19,
    high: 20.5,
    low: 18.2,
    open: 19.05,
    changePercent: null,
    volumeRatio: 1.1,
    buyVolume: 520,
    sellVolume: 480,
    ichimoku: "range",
    closes: null,
  }),
);
assert.equal(accumulation?.state, "accumulation");
assert.ok((accumulation?.reasons.length ?? 0) <= 3);

const down = buildTechnicalReadout(
  tape({
    last: 18,
    vwap: 19.5,
    high: 20,
    low: 17.8,
    open: 19.4,
    changePercent: -2,
    volumeRatio: 1.2,
    buyVolume: 200,
    sellVolume: 900,
    netFlow: -4000,
    ichimoku: "down",
    closes: falling(16).map((close) => ({ close })),
  }),
);
assert.equal(down?.state, "downtrend");
assert.equal(down?.rsiPeriod, 14);

const thin = buildTechnicalReadout(
  tape({
    last: 21.25,
    vwap: null,
    open: null,
    high: null,
    low: null,
    changePercent: null,
    atr: null,
    volumeRatio: null,
    buyVolume: null,
    sellVolume: null,
    netFlow: null,
    buyRatio: null,
    ichimoku: null,
    closes: null,
  }),
);
assert.equal(thin?.state, "caution");
assert.equal(thin?.confidence, null);
assert.equal(thin?.reasons.length, 0);
assert.match(thin?.unavailable ?? "", /القوة النسبية/);
assert.match(thin?.unavailable ?? "", /الماكد/);
assert.equal(thin?.rsi, null);
assert.equal(thin?.macdHistogram, null);

const session = buildTechnicalReadout(
  tape({
    last: 10,
    vwap: 9.97,
    open: null,
    high: null,
    low: null,
    changePercent: null,
    atr: null,
    volumeRatio: null,
    buyVolume: null,
    sellVolume: null,
    netFlow: 1000,
    ichimoku: null,
    closes: [{ close: 10 }, { close: 9.8 }, { close: 10 }],
  }),
);
assert.equal(session?.rsi, null);
assert.equal(session?.rsiPeriod, null);
assert.match(session?.reasons.join(" ") ?? "", /صافي تدفق السيولة/);
assert.doesNotMatch(JSON.stringify(session), /OBV/);
assert.doesNotMatch(JSON.stringify(session), /القوة النسبية 14/);

const liveLast = 13;
const source = { last: liveLast, closes: [10, 11, 10.5, 11.2, 11.8, 11.4, 12, 12.4, 11.9, 12] };
const synced = buildTechnicalReadout(tape({ last: source.last, closes: source.closes.map((close) => ({ close })), high: 14, vwap: 12 }));
assert.equal(source.last, liveLast);
assert.equal(synced?.rsiPeriod, 10);
assert.equal(synced?.rsi, Math.round((rsi([...source.closes, liveLast], 10) ?? 0) * 10) / 10);

const shortTape = buildTechnicalReadout(tape({ last: 13, closes: [10, 11, 12].map((close) => ({ close })), high: 14, vwap: 12 }));
assert.equal(shortTape?.rsi, null);

const aboveVwap = buildTechnicalReadout(
  tape({
    last: 61.55,
    vwap: 60.2,
    open: 60.4,
    high: 61.55,
    low: 59.4,
    changePercent: 0.33,
    atr: 1.35,
    volumeRatio: null,
    buyVolume: null,
    sellVolume: null,
    netFlow: null,
    ichimoku: "down",
    closes: null,
  }),
);
assert.equal(aboveVwap?.state, "uptrend");
assert.match(aboveVwap?.reasons.join("\n") ?? "", /متوسط الجلسة/);
assert.ok((aboveVwap?.reasons.length ?? 0) >= 1 && (aboveVwap?.reasons.length ?? 0) <= 3);

clearSessionPrints();
noteSessionPrint("1010", 30);
noteSessionPrint("1120", 25);
noteSessionPrint("1120", 25.5);
assert.deepEqual(sessionPrints("1010"), []);
assert.deepEqual(sessionPrints("1120"), [25, 25.5]);
clearSessionPrints("1120");
assert.deepEqual(sessionPrints("1120"), []);

console.log("technical engine ok");
