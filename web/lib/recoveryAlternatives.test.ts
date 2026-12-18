import assert from "node:assert/strict";

import type { FastReboundRow } from "./fastRebound";
import { aggregateUnrealizedLoss, portfolioLossGap, recoveryAlternatives, recoveryLoss, recoveryPercentValue, recoveryTargetAmount, unrealizedLossView } from "./recoveryAlternatives";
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
const pureBank: FastReboundRow = { ...rebound, symbol: "1140", name: "بنك البلاد", shariahStatus: "PURE" };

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
  loss: 100,
  excludeSymbol: "1120",
  filter: "all",
  strategy: emptyStrategy,
  rebound: [rebound, exitName, same, blocked, prohibited, debt, pureBank],
  reversal: [reversal],
});

assert.deepEqual(
  rows.map((row) => row.symbol),
  ["1211", "1140", "2222"],
);
assert.equal(rows.some((row) => row.symbol === "1120" || row.symbol === "2010" || row.symbol === "4701" || row.symbol === "1180" || row.symbol === "1113"), false);
assert.equal(rows.some((row) => row.symbol === "1140"), true);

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
  ["1140"],
);
assert.equal(pureRows.some((row) => row.symbol === "2222" || row.symbol === "1211" || row.symbol === "1180" || row.symbol === "4701"), false);
const aramco = rows.find((row) => row.symbol === "2222");
assert.equal(aramco?.guidance, "دخول حذر");
assert.deepEqual(aramco?.tags, ["الارتداد السريع بعد التصحيح"]);
assert.equal(aramco?.shares, 50);
assert.equal(aramco?.allocation, 1250);
assert.equal(aramco?.partialShares, 25);

const halfRows = recoveryAlternatives({
  loss: 100,
  excludeSymbol: "1120",
  excludeSymbols: ["1140"],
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
assert.equal(halfOpen[0]?.symbol, "1140");
assert.equal(halfOpen[0]?.shares, 25);
assert.equal(halfOpen[0]?.allocation, 625);
assert.equal(Number.isFinite(halfOpen[0]?.shares) && Number.isFinite(halfOpen[0]?.allocation), true);

console.log("recovery alternatives ok");
