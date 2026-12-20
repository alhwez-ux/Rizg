import assert from "node:assert/strict";

import type { FastReboundRow } from "./fastRebound";
import { aggregateUnrealizedLoss, formatRecoverySar, freezeRecoveryPlan, portfolioLossGap, recoveryAlternatives, recoveryLoss, recoveryPercentValue, recoveryTargetAmount, sizeLot, unrealizedLossView } from "./recoveryAlternatives";
import { roundRiyal } from "./paperPortfolio";

function roundSum(values: number[]): number {
  return roundRiyal(values.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0));
}
import type { ReversalRow } from "./reversalRadar";
import type { StrategySources } from "./rizgStrategy";

assert.equal(recoveryLoss(10, 100, 9), 100);
assert.equal(recoveryLoss(10, 100, 11), 0);
assert.equal(recoveryLoss(10, 0, 9), 0);
assert.deepEqual(unrealizedLossView(100, 10, 90), { amount: -100, percent: -10, loss: 100 });
assert.deepEqual(unrealizedLossView(100, 0, 90), { amount: null, percent: null, loss: 0 });
assert.deepEqual(unrealizedLossView(100, 10, null), { amount: null, percent: null, loss: 0 });
assert.deepEqual(unrealizedLossView(100, 10, Number.NaN), { amount: null, percent: null, loss: 0 });
assert.equal(Number.isFinite(unrealizedLossView(100, 10, 90).percent), true);
assert.deepEqual(
  aggregateUnrealizedLoss([
    { entry: 100, quantity: 10, price: 90 },
    { entry: 50, quantity: 4, price: 40 },
    { entry: 20, quantity: 5, price: null },
  ]),
  { amount: -140, percent: -11.67, loss: 140 },
);
assert.deepEqual(aggregateUnrealizedLoss([{ entry: 100, quantity: 0, price: 90 }]), { amount: null, percent: null, loss: 0 });
assert.deepEqual(aggregateUnrealizedLoss([]), { amount: null, percent: null, loss: 0 });
assert.equal(recoveryTargetAmount(aggregateUnrealizedLoss([]).loss, 50), 0);
assert.equal(Number.isFinite(recoveryTargetAmount(aggregateUnrealizedLoss([]).loss, 100)), true);
assert.equal(recoveryPercentValue(50), 50);
assert.equal(recoveryPercentValue("75"), 75);
assert.equal(recoveryPercentValue(""), 100);
assert.equal(recoveryPercentValue(Number.NaN), 100);
assert.equal(recoveryPercentValue(Number.POSITIVE_INFINITY), 100);
assert.equal(recoveryPercentValue(0), 100);
assert.equal(recoveryPercentValue(140), 100);
assert.equal(recoveryTargetAmount(100, 50), 50);
assert.equal(recoveryTargetAmount(100, 100), 100);
assert.equal(recoveryTargetAmount(Number.NaN, 50), 0);
assert.equal(Number.isFinite(recoveryTargetAmount(100, Number.POSITIVE_INFINITY)), true);
assert.equal(
  portfolioLossGap(
    [
      { id: "a", symbol: "1120", name: "الراجحي", qty: 4, entryPrice: 50, openedAt: "", source: "" },
      { id: "b", symbol: "1120", name: "الراجحي", qty: 6, entryPrice: 40, openedAt: "", source: "" },
    ],
    "1120",
    40,
  ),
  40,
);

const rebound: FastReboundRow = {
  symbol: "2222",
  name: "أرامكو",
  sector: "الطاقة",
  shariahStatus: "PURE",
  score: 80,
  recovery: 1,
  recoverySessions: 2,
  rangePct: 4,
  rangeLabel: "",
  readiness: "confirmed",
  readinessLabel: "",
  guidance: "دخول حذر",
  entry: 25,
  stop: 24,
  target: 27,
  setupKey: "a",
  lastPrice: 25.4,
  sessionOpen: 25,
};

const exitName: FastReboundRow = { ...rebound, symbol: "2010", name: "سابك", guidance: "خروج كلي", entry: 40, stop: 38, target: 44 };
const same: FastReboundRow = { ...rebound, symbol: "1120", name: "الراجحي" };
const blocked: FastReboundRow = { ...rebound, symbol: "4701", name: "صندوق الخبير" };
const prohibited: FastReboundRow = { ...rebound, symbol: "1180", name: "الأهلي السعودي" };
const debt: FastReboundRow = { ...rebound, symbol: "1113", name: "صكوك" };
const pureBank: FastReboundRow = { ...rebound, symbol: "8230", name: "تكافل الراجحي", shariahStatus: "PURE" };

const reversal = {
  symbol: "1211",
  name: "معادن",
  sector: "",
  timeframe: "daily",
  lastPrice: 50,
  ema200: 40,
  rsi: 35,
  lower: 48,
  middle: 52,
  upper: 56,
  entryReady: true,
  exitReady: false,
  partialReady: false,
  stop: 47,
  breakeven: null,
  stopHit: false,
  liquidity: "confirmed",
  entryChecks: [],
  exitChecks: [],
  partialLabel: "",
} as ReversalRow;

const emptyStrategy: StrategySources = { bos: [], fvg: [], amd: [] };
const rows = recoveryAlternatives({
  loss: 300,
  excludeSymbol: "1120",
  filter: "all",
  strategy: emptyStrategy,
  rebound: [rebound, exitName, same, blocked, prohibited, debt, pureBank],
  reversal: [reversal],
});

assert.deepEqual(
  rows.map((row) => row.symbol),
  ["2222", "8230", "1211"],
);
assert.equal(new Set(rows.map((row) => row.sector)).size, 3);
assert.equal(rows.every((row) => row.reasons.includes("قطاع مختلف")), true);
assert.equal(rows.find((row) => row.symbol === "8230")?.reasons.includes("تصنيف قوي"), true);
assert.equal(rows.find((row) => row.symbol === "1211")?.reasons.includes("تصنيف قوي"), false);
assert.equal(rows.some((row) => row.reasons.some((reason) => reason.startsWith("سيولة"))), false);
assert.equal(rows.some((row) => row.symbol === "1120" || row.symbol === "2010" || row.symbol === "4701" || row.symbol === "1180" || row.symbol === "1113"), false);
assert.equal(rows.some((row) => row.symbol === "8230"), true);

const pureRows = recoveryAlternatives({
  loss: 100,
  excludeSymbol: "1120",
  filter: "pure",
  strategy: emptyStrategy,
  rebound: [rebound, exitName, same, blocked, prohibited, debt, pureBank],
  reversal: [reversal],
});
assert.deepEqual(
  pureRows.map((row) => row.symbol),
  ["8230"],
);
assert.equal(pureRows.some((row) => row.symbol === "2222" || row.symbol === "1211" || row.symbol === "1180" || row.symbol === "4701"), false);
const aramco = rows.find((row) => row.symbol === "2222");
assert.equal(aramco?.guidance, "دخول حذر");
assert.deepEqual(aramco?.tags, ["الارتداد السريع بعد التصحيح"]);
assert.equal(aramco?.slice, 100);
assert.equal(aramco?.shares, 4);
assert.equal(aramco?.allocation, 100);
assert.equal(aramco?.partialShares, 2);
assert.equal(aramco?.allocation, roundRiyal((aramco?.shares ?? 0) * (aramco?.entry ?? 0)));
assert.equal((aramco?.allocation ?? 0) <= (aramco?.slice ?? 0), true);
assert.equal(Number.isFinite(aramco?.slice) && Number.isFinite(aramco?.shares), true);
assert.deepEqual(sizeLot(336.67, 2.95, 3.04), { shares: 114, allocation: 336.3, gain: 10.26 });
assert.equal(sizeLot(336.67, 2.95, 3.04)?.shares, Math.floor(336.67 / 2.95));
assert.equal(sizeLot(33.33, 50, 56), null);
assert.equal(formatRecoverySar(336.3), "336.30 ر.س");
assert.equal(formatRecoverySar(Number.NaN), "—");
assert.equal(formatRecoverySar(Number.POSITIVE_INFINITY), "—");
assert.equal(roundSum(rows.map((row) => row.slice)), 300);

const liquidRows = recoveryAlternatives({
  loss: 100,
  excludeSymbol: "1120",
  filter: "all",
  strategy: {
    ...emptyStrategy,
    liquidity: new Map([
      ["2222", { value: 12_000_000, inflow: 12_000_000, outflow: 0 }],
      ["8230", { value: 500_000, inflow: 500_000, outflow: 0 }],
    ]),
  },
  rebound: [rebound, pureBank],
  reversal: [],
});
assert.deepEqual(
  liquidRows.map((row) => row.symbol),
  ["2222", "8230"],
);
assert.equal(liquidRows[0]?.reasons.includes("سيولة كبيرة"), true);
assert.equal(liquidRows[1]?.reasons.includes("سيولة قليلة"), true);

const diversified = recoveryAlternatives({
  loss: 100,
  excludeSymbol: "1120",
  filter: "pure",
  strategy: emptyStrategy,
  rebound: [
    pureBank,
    { ...pureBank, symbol: "8260", name: "الخليجية العامة", score: 70 },
    { ...pureBank, symbol: "1182", name: "أم القرى", score: 60 },
  ],
  reversal: [],
});
assert.equal(diversified[0]?.symbol, "8230");
assert.equal(diversified.some((row) => row.symbol === "1182"), true);
assert.equal(diversified.findIndex((row) => row.symbol === "1182") < diversified.findIndex((row) => row.symbol === "8260"), true);
assert.equal(diversified.every((row) => row.reasons.includes("قطاع مختلف")), true);

const halfRows = recoveryAlternatives({
  loss: 100,
  excludeSymbol: "1120",
  excludeSymbols: ["8230"],
  filter: "pure",
  recoveryPercent: 50,
  strategy: emptyStrategy,
  rebound: [pureBank],
  reversal: [],
});
assert.equal(halfRows.length, 0);

const halfOpen = recoveryAlternatives({
  loss: 100,
  excludeSymbol: "1120",
  filter: "pure",
  recoveryPercent: 50,
  strategy: emptyStrategy,
  rebound: [pureBank],
  reversal: [],
});
assert.equal(halfOpen[0]?.symbol, "8230");
assert.equal(halfOpen[0]?.shares, 2);
assert.equal(halfOpen[0]?.allocation, 50);
assert.equal(Number.isFinite(halfOpen[0]?.shares) && Number.isFinite(halfOpen[0]?.allocation), true);

const locked = freezeRecoveryPlan(null, rows, 300);
const drifted = rows.map((row) => ({ ...row, entry: row.entry + 1, shares: 99, allocation: 1 }));
assert.equal(freezeRecoveryPlan(locked, drifted, 140).rows[0]?.entry, locked.rows[0]?.entry);
assert.equal(freezeRecoveryPlan(locked, drifted, 140, true).rows[0]?.entry, drifted[0]?.entry);

console.log("recovery alternatives ok");
