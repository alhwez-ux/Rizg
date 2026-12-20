import assert from "node:assert/strict";

import type { ReadyGateBook } from "./entryReadyGate";
import { buildEarningsDiscovery, entryPhase, entryStatusLabel, matchesEntryFilter, notableEarnings } from "./earningsDiscovery";
import { strategyPriceTone, type StrategyRow } from "./rizgStrategy";

assert.equal(entryPhase({ price: 2.4, entry: 2.3, stop: 1.62, target1: 3.02 }), "ready");
assert.equal(entryPhase({ price: 2.2, entry: 2.3, stop: 1.62, target1: 3.02 }), "near");
assert.equal(entryPhase({ price: 2.0, entry: 2.3, stop: 1.62, target1: 3.02 }), "other");
assert.equal(entryPhase({ price: 3.02, entry: 2.3, stop: 1.62, target1: 3.02 }), "other");
assert.equal(entryPhase({ price: 1.5, entry: 2.3, stop: 1.62, target1: 3.02 }), "other");

const albilad = { price: 19.98, entry: 25.18, stop: 25.08, target1: 25.41 };
assert.equal(entryPhase(albilad), "other");
assert.equal(strategyPriceTone(albilad), null);
assert.equal(entryStatusLabel({ ...albilad, phase: "other" }), "تحت الوقف");
assert.equal(matchesEntryFilter(entryPhase(albilad), "ready"), false);
assert.equal(matchesEntryFilter(entryPhase(albilad), "near"), false);
assert.equal(entryStatusLabel({ price: 26.14, entry: 26.18, stop: 24, target1: 28, phase: "near" }), "قريبة من الدخول");
assert.equal(entryStatusLabel({ price: 25.2, entry: 26.18, stop: 24, target1: 28, phase: "near" }), "دون الدخول · بانتظار الثبات");
assert.equal(entryStatusLabel({ price: 35.2, entry: 35.19, stop: 33, target1: 36, phase: "ready" }), "جاهزة للدخول");
assert.equal(strategyPriceTone({ price: 35.2, entry: 35.19, target1: 36 }), "entry");

assert.equal(matchesEntryFilter("ready", "all"), true);
assert.equal(matchesEntryFilter("near", "ready"), false);
assert.equal(matchesEntryFilter("near", "near"), true);

assert.equal(notableEarnings({ profitGrowth: 16.3, netIncome: 1000, dividendYield: 2, roe: 12, category: "" }), true);
assert.equal(notableEarnings({ profitGrowth: -4, netIncome: 1000, dividendYield: 1, roe: 4, category: "متوسط" }), false);
assert.equal(notableEarnings({ profitGrowth: 20, netIncome: -5, dividendYield: 3, roe: 10, category: "قلاع" }), false);
assert.equal(notableEarnings({ profitGrowth: null, netIncome: 10, dividendYield: 3, roe: 8, category: "" }), true);
assert.equal(notableEarnings({ profitGrowth: null, netIncome: null, dividendYield: null, roe: null, category: "قلاع النمو" }), true);

const plan: StrategyRow = {
  symbol: "2222",
  name: "أرامكو",
  price: 26,
  entry: 25.5,
  stop: 24,
  target1: 28,
  target2: 30,
  fib: "38.2%",
  confirm: "سحب + BOS",
  liquidity: "strong",
  note: "",
};
const readyGates: ReadyGateBook = {
  feedLive: true,
  coverageIncomplete: false,
  quotes: new Map([["2222", { price: 26, turnover: 5_000_000, volume: 80_000 }]]),
  rsi: new Map([["2222", 62]]),
  turnoverAvg: new Map([["2222", 3_000_000]]),
  sessionFraction: 1,
};
const found = buildEarningsDiscovery(
  [plan],
  [
    {
      symbol: "2222",
      name: "أرامكو",
      profitGrowth: 29.5,
      netIncome: 1000,
      dividendYield: 5,
      roe: 20,
      category: "قلاع",
      price: 26,
      high: 27,
      low: 24,
    },
    {
      symbol: "4701",
      name: "صندوق الخبير للنمو والدخل المتداول",
      profitGrowth: 40,
      netIncome: 10,
      dividendYield: 1,
      roe: 10,
      category: "قلاع",
      price: 2,
      high: 3,
      low: 1.5,
    },
    {
      symbol: "1113",
      name: "صكوك الراجحي",
      profitGrowth: 12,
      netIncome: 10,
      dividendYield: 4,
      roe: 8,
      category: "",
      price: 100,
      high: 110,
      low: 90,
    },
  ],
  new Map([["2222", { value: 5_000_000, inflow: null, outflow: null }]]),
  readyGates,
);
assert.equal(found.length, 1);
assert.equal(found[0]?.symbol, "2222");
assert.equal(found[0]?.phase, "ready");
assert.equal(found[0]?.gateReason, "");
assert.equal(found[0]?.entry, 25.5);
assert.match(found[0]?.note ?? "", /نمو 29.5%/);
assert.match(found[0]?.note ?? "", /سحب \+ BOS/);

const stale = buildEarningsDiscovery(
  [plan],
  [
    {
      symbol: "2222",
      name: "أرامكو",
      profitGrowth: 29.5,
      netIncome: 1000,
      dividendYield: 5,
      roe: 20,
      category: "قلاع",
      price: 26,
      high: 27,
      low: 24,
    },
  ],
  new Map([["2222", { value: 5_000_000, inflow: null, outflow: null }]]),
);
assert.equal(stale[0]?.phase === "ready", false);
assert.match(stale[0]?.gateReason ?? "", /تأخر المصدر/);

const below = buildEarningsDiscovery(
  [plan],
  [
    {
      symbol: "2222",
      name: "أرامكو",
      profitGrowth: 29.5,
      netIncome: 1000,
      dividendYield: 5,
      roe: 20,
      category: "قلاع",
      price: 26,
      high: 27,
      low: 24,
    },
  ],
  new Map([["2222", { value: 5_000_000, inflow: null, outflow: null }]]),
  { ...readyGates, quotes: new Map([["2222", { price: 25.1, turnover: 5_000_000, volume: 80_000 }]]) },
);
assert.equal(below[0]?.phase === "ready", false);
assert.match(below[0]?.gateReason ?? "", /السعر دون الدخول/);
assert.equal(entryStatusLabel(below[0]!), "دون الدخول · بانتظار الثبات");

const nearOnly = found.filter((row) => matchesEntryFilter(row.phase, "near"));
assert.equal(nearOnly.length, 0);
const readyOnly = found.filter((row) => matchesEntryFilter(row.phase, "ready"));
assert.equal(readyOnly.length, 1);

console.log("earnings discovery ok");
