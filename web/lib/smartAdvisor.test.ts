import assert from "node:assert/strict";

import { writeUserShariah } from "./shariahAssignments";
import {
  alertLevels,
  buildAdvisorPlan,
  customProfitPercent,
  observeTarget,
  readCapital,
  advisorTradeLevels,
  sellPrice,
  sellQuantity,
  type AdvisorCandidate,
} from "./smartAdvisor";

function candidate(patch: Partial<AdvisorCandidate> & Pick<AdvisorCandidate, "symbol" | "sector" | "score" | "buy">): AdvisorCandidate {
  const buy = patch.buy;
  return {
    symbol: patch.symbol,
    name: patch.name ?? patch.symbol,
    sector: patch.sector,
    score: patch.score,
    buy,
    target: patch.target ?? Math.round(buy * 1.02 * 100) / 100,
    stop: patch.stop ?? Math.round(buy * 0.98 * 100) / 100,
    status: patch.status ?? null,
  };
}

const mixed = [
  candidate({ symbol: "1120", name: "الراجحي", sector: "المصارف", score: 70, buy: 80 }),
  candidate({ symbol: "1140", name: "البلاد", sector: "المصارف", score: 90, buy: 40 }),
  candidate({ symbol: "2222", name: "أرامكو", sector: "الطاقة", score: 80, buy: 28 }),
  candidate({ symbol: "2010", name: "سابك", sector: "المواد الأساسية", score: 60, buy: 70 }),
  candidate({ symbol: "1211", name: "معادن", sector: "المواد الأساسية", score: 85, buy: 50 }),
  candidate({ symbol: "1010", name: "بنك الرياض", sector: "المصارف", score: 200, buy: 30 }),
  candidate({ symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", sector: "الصناديق", score: 200, buy: 10 }),
  candidate({ symbol: "5110", name: "صكوك الراجحي", sector: "الصكوك", score: 200, buy: 100 }),
  candidate({ symbol: "9991", name: "صندوق اختبار", sector: "الصناديق", score: 200, buy: 10 }),
];

const all = buildAdvisorPlan(mixed, 15_000, "all");
assert.equal(all.reason, "ok");
assert.deepEqual(
  all.positions.map((row) => row.symbol),
  ["1140", "1211", "2222"],
);
assert.equal(all.positions.find((row) => row.symbol === "1140")?.stop, 39.2);
assert.ok(all.positions.every((row) => row.qty >= 1));
assert.equal(all.positions.reduce((sum, row) => sum + row.qty * row.buy, 0) + all.unallocated, 15_000);

const pure = buildAdvisorPlan(
  [
    candidate({ symbol: "7010", name: "اس تي سي", sector: "الاتصالات", score: 90, buy: 80 }),
    candidate({ symbol: "2222", name: "أرامكو", sector: "الطاقة", score: 99, buy: 28 }),
    candidate({ symbol: "1182", name: "أم القرى", sector: "العقارات", score: 70, buy: 20 }),
  ],
  4_000,
  "pure",
);
assert.deepEqual(
  pure.positions.map((row) => row.symbol),
  ["7010", "1182"],
);

writeUserShariah("1010", "PURE");
const conflict = buildAdvisorPlan([candidate({ symbol: "1010", name: "بنك الرياض", sector: "المصارف", score: 99, buy: 30 })], 10_000, "all");
assert.equal(conflict.reason, "none");

const capped = buildAdvisorPlan(
  ["7010", "1182", "8230", "4330", "7020", "4030"].map((symbol, index) =>
    candidate({
      symbol,
      name: symbol,
      sector: `قطاع ${index}`,
      score: 100 - index,
      buy: 10,
    }),
  ),
  60_000,
  "pure",
);
assert.equal(capped.positions.length, 5);

const small = buildAdvisorPlan([candidate({ symbol: "1120", name: "الراجحي", sector: "المصارف", score: 90, buy: 80 })], 10, "all");
assert.equal(small.reason, "small");

const missingCapital = buildAdvisorPlan([candidate({ symbol: "1120", name: "الراجحي", sector: "المصارف", score: 90, buy: 80 })], null, "all");
assert.equal(missingCapital.reason, "capital");

const buy = 100;
const target = 103.5;
assert.equal(sellPrice(buy, target, null), 103.5);
assert.equal(sellPrice(buy, target, customProfitPercent("2")), 102);
assert.equal(sellPrice(buy, target, customProfitPercent("")), 103.5);
assert.equal(customProfitPercent("0.05"), null);
assert.equal(readCapital("١٠٬٠٠٠"), 10000);
assert.equal(customProfitPercent("٢٫٥"), 2.5);
assert.deepEqual(alertLevels(buy, target, 2), [102, 103.5]);
assert.deepEqual(alertLevels(buy, target, null), [103.5]);
assert.equal(sellQuantity(10, "full", 3), 10);
assert.equal(sellQuantity(10, "partial", null), 5);
assert.equal(sellQuantity(10, "partial", 9), 9);
assert.equal(sellQuantity(1, "partial", null), 1);

const level = 100;
const first = observeTarget(undefined, 100.2, level);
assert.equal(first.fire, false);
assert.equal(first.armed, false);
const wobble = observeTarget(first, 99.9, level);
assert.equal(wobble.fire, false);
assert.equal(wobble.armed, false);
const retreat = observeTarget(wobble, 99.6, level);
assert.equal(retreat.armed, true);
assert.equal(retreat.fire, false);
const hit = observeTarget(retreat, 100, level);
assert.equal(hit.fire, true);
assert.equal(hit.armed, false);
const stay = observeTarget(hit, 100.4, level);
assert.equal(stay.fire, false);

const waiting = observeTarget(undefined, 99, level);
assert.equal(waiting.armed, true);
const cross = observeTarget(waiting, 100, level);
assert.equal(cross.fire, true);

const levels = advisorTradeLevels(80);
assert.equal(levels?.target, 81.44);
assert.equal(levels?.stop, 79.04);
assert.equal(advisorTradeLevels(25)?.target, 25.45);
assert.equal(advisorTradeLevels(25)?.stop, 24.7);
assert.equal(advisorTradeLevels(10)?.target, 10.18);
assert.equal(advisorTradeLevels(10)?.stop, 9.88);
for (const entry of [0.51, 1.05, 40, 96.4, 7.25]) {
  const plan = advisorTradeLevels(entry);
  assert.ok(plan);
  assert.ok(plan.target > entry && entry > plan.stop && plan.stop > 0);
  assert.ok((plan.target - entry) / (entry - plan.stop) >= 1.5 - 1e-9);
}
assert.equal(advisorTradeLevels(0), null);
assert.equal(advisorTradeLevels(Number.NaN), null);

console.log("smart advisor ok");
