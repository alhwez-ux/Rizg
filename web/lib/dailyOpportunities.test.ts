import assert from "node:assert/strict";

import { parseDailyOpportunities } from "./dailyOpportunities";

const parsed = parseDailyOpportunities({
  success: true,
  session_phase: "closed",
  session_label: "السوق مغلق",
  source: "TickChart",
  min_reward_ratio: 1.5,
  hint: "فرص الإغلاق",
  scanned_at: "2026-11-26T16:00:00+03:00",
  data: [
    {
      symbol: "1120",
      name: "الراجحي",
      sector: "البنوك",
      last_price: 90,
      entry_price: "90.00",
      target_price: "93.00",
      stop_loss: "88.00",
      reward_ratio: 1.5,
      timeframe: "جلسة اليوم",
      setup: "ارتداد من دعم رئيسي",
      reason: "ارتداد من دعم رئيسي",
      score: 101.3,
      shariah_status: "PURE",
      shariah_label: "نقي",
      rebound_badge: "ارتداد مؤكد بإغلاق أعلى",
      previous_close: 89,
      change_percent: 1.12,
      confirm_close: 90,
    },
    {
      symbol: "1211",
      name: "معادن",
      last_price: 48,
      entry_price: "48.00",
      target_price: "51.00",
      stop_loss: "46.00",
      reward_ratio: 1.5,
      score: 80,
      shariah_status: "MIXED",
    },
    {
      symbol: "1010",
      name: "بنك الرياض",
      last_price: 28,
      entry_price: "28.00",
      target_price: "32.00",
      stop_loss: "26.00",
      reward_ratio: 2,
      score: 90,
      shariah_status: "PROHIBITED",
      rebound_badge: "ارتداد مؤكد بإغلاق أعلى",
      previous_close: 27,
      change_percent: 3,
    },
    {
      symbol: "1120",
      name: "صكوك الراجحي",
      last_price: 90,
      entry_price: "90.00",
      target_price: "94.00",
      stop_loss: "88.00",
      reward_ratio: 2,
      score: 99,
      shariah_status: "PURE",
      rebound_badge: "ارتداد مؤكد بإغلاق أعلى",
      previous_close: 88,
      change_percent: 2,
    },
  ],
});

assert.deepEqual(
  parsed.data.map((row) => row.symbol),
  ["1120", "1211"],
);
const confirmed = parsed.data[0];
assert.equal(confirmed.rebound_badge, "ارتداد مؤكد بإغلاق أعلى");
assert.equal(confirmed.previous_close, 89);
assert.equal(confirmed.change_percent, 1.12);
assert.equal(confirmed.confirm_close, 90);
assert.equal(confirmed.name, "الراجحي");
assert.equal(parsed.data[1].rebound_badge, "");
assert.equal(parsed.data[1].previous_close, null);
assert.equal(parsed.data.some((row) => row.name.includes("صكوك")), false);
assert.equal(parsed.data.some((row) => row.symbol === "1010"), false);

console.log("daily rebound parser ok");
