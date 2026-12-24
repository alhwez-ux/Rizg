import assert from "node:assert/strict";

import {
  ENTRY_SLIPPAGE,
  MIN_TURNOVER_SAR,
  bullishConfirmationStrong,
  bullishStructure,
  evaluateLiquidityGate,
  evaluateReadyGate,
  liquidityMeetsBaseline,
  livePriceAtEntry,
  rsiConfirmsUp,
  rsiFromCloses,
  sessionTurnoverFraction,
  trailingTurnoverAverage,
  type ReadyGateBook,
} from "./entryReadyGate";

const row = {
  symbol: "2222",
  price: 26,
  entry: 25.5,
  stop: 24,
  confirm: "سحب + BOS",
};

function book(partial: Partial<ReadyGateBook> = {}): ReadyGateBook {
  return {
    feedLive: true,
    coverageIncomplete: false,
    quotes: new Map([["2222", { price: 26, turnover: 4_000_000, volume: 120_000 }]]),
    rsi: new Map([["2222", 61]]),
    turnoverAvg: new Map([["2222", 3_000_000]]),
    sessionFraction: 1,
    ...partial,
  };
}

assert.equal(ENTRY_SLIPPAGE, 0.002);
assert.equal(livePriceAtEntry(25.5, 25.5), true);
assert.equal(livePriceAtEntry(25.46, 25.5), true);
assert.equal(livePriceAtEntry(25.4, 25.5), false);
assert.equal(livePriceAtEntry(26.77, 25.5), true);
assert.equal(livePriceAtEntry(26.9, 25.5), false);
assert.equal(bullishStructure("سحب + BOS + FVG"), true);
assert.equal(bullishStructure("أرباح وامتداد"), false);
assert.equal(rsiConfirmsUp(61), true);
assert.equal(rsiConfirmsUp(50), false);
assert.equal(rsiConfirmsUp(76), false);
assert.equal(liquidityMeetsBaseline(1_000_000), true);
assert.equal(liquidityMeetsBaseline(999_999), false);
assert.equal(liquidityMeetsBaseline(null), false);
assert.equal(MIN_TURNOVER_SAR, 1_000_000);
assert.equal(bullishConfirmationStrong("سحب + BOS", 61), true);
assert.equal(bullishConfirmationStrong("سحب + BOS", 50), false);

const history = Array.from({ length: 12 }, () => ({ close: 10, volume: 200_000, high: 10, low: 10 }));
assert.equal(trailingTurnoverAverage(history), 2_000_000);
assert.equal(trailingTurnoverAverage(history.slice(0, 8)), null);
assert.equal(sessionTurnoverFraction(new Date("2026-12-20T09:00:00Z")), 0.4);
assert.equal(sessionTurnoverFraction(new Date("2026-12-18T09:00:00Z")), 1);

const relativePass = evaluateLiquidityGate({ current: 4_000_000, average: 3_000_000, sessionFraction: 1, strong: false });
assert.equal(relativePass.ok, true);
assert.equal(relativePass.estimate, false);
const relativeFail = evaluateLiquidityGate({ current: 3_000_000, average: 3_000_000, sessionFraction: 1, strong: false });
assert.equal(relativeFail.reasons.includes("السيولة دون متوسط السهم"), true);
const strongPass = evaluateLiquidityGate({ current: 3_000_000, average: 3_000_000, sessionFraction: 1, strong: true });
assert.equal(strongPass.ok, true);
const floorFail = evaluateLiquidityGate({ current: 800_000, average: 400_000, sessionFraction: 1, strong: true });
assert.equal(floorFail.reasons.includes("دون الحد الأدنى للسيولة"), true);
const estimated = evaluateLiquidityGate({ current: 4_000_000, average: null, sessionFraction: 1, strong: false });
assert.equal(estimated.ok, true);
assert.equal(estimated.estimate, true);

const rising = Array.from({ length: 20 }, (_, index) => 10 + index);
assert.equal((rsiFromCloses(rising) ?? 0) >= 55, true);

const ready = evaluateReadyGate(row, book(), new Map([["2222", { value: 4_000_000, inflow: null, outflow: null }]]));
assert.equal(ready.ok, true);
assert.equal(ready.reasons.length, 0);
assert.equal(ready.estimate, false);

const belowAverage = evaluateReadyGate(
  row,
  book({
    quotes: new Map([["2222", { price: 26, turnover: 3_000_000, volume: 120_000 }]]),
    rsi: new Map([["2222", 50]]),
    turnoverAvg: new Map([["2222", 3_000_000]]),
  }),
);
assert.equal(belowAverage.ok, false);
assert.equal(belowAverage.reasons.includes("السيولة دون متوسط السهم"), true);

const fallback = evaluateReadyGate(row, book({ turnoverAvg: new Map() }));
assert.equal(fallback.ok, true);
assert.equal(fallback.estimate, true);

const stale = evaluateReadyGate(row, book({ feedLive: false }));
assert.equal(stale.ok, false);
assert.equal(stale.reasons.includes("تأخر المصدر"), true);

const missing = evaluateReadyGate(row, book({ quotes: new Map() }));
assert.equal(missing.reasons.includes("صف ناقص"), true);

const incomplete = evaluateReadyGate(row, book({ coverageIncomplete: true }));
assert.equal(incomplete.reasons.includes("صف ناقص"), true);

const below = evaluateReadyGate(row, book({ quotes: new Map([["2222", { price: 25.2, turnover: 4_000_000, volume: 1 }]]) }));
assert.equal(below.ok, false);
assert.equal(below.invalidated, false);
assert.equal(below.reasons.includes("السعر دون الدخول"), true);

const stopped = evaluateReadyGate(row, book({ quotes: new Map([["2222", { price: 24, turnover: 4_000_000, volume: 1 }]]) }));
assert.equal(stopped.invalidated, true);
assert.equal(stopped.reasons.includes("تحت الوقف"), true);

const thin = evaluateReadyGate(
  row,
  book({ quotes: new Map([["2222", { price: 26, turnover: 200_000, volume: 1 }]]) }),
  new Map([["2222", { value: 200_000, inflow: null, outflow: null }]]),
);
assert.equal(thin.reasons.includes("دون الحد الأدنى للسيولة"), true);

const fade = evaluateReadyGate({ ...row, confirm: "أرباح وامتداد" }, book());
assert.equal(fade.reasons.includes("التأكيد غير مكتمل"), true);

const weakRsi = evaluateReadyGate(row, book({ rsi: new Map([["2222", 42]]) }));
assert.equal(weakRsi.reasons.includes("الزخم هابط"), true);

const waitingRsi = evaluateReadyGate(row, book({ rsi: new Map() }));
assert.equal(waitingRsi.reasons.includes("RSI غير مؤكد"), true);

console.log("entry ready gate ok");
