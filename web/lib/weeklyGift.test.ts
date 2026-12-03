import assert from "node:assert/strict";

import { parseWeeklyGift } from "./weeklyGift";

const parsed = parseWeeklyGift({
  success: true,
  active: true,
  session_phase: "closed",
  session_label: "السوق مغلق",
  session_date: "2026-12-03",
  hint: "تُثبَّت عند إغلاق الخميس",
  message: "",
  disclaimer: "تحليل فقط",
  scanned_at: "2026-12-03T16:00:00+03:00",
  pick: {
    symbol: "1120",
    name: "الراجحي",
    close_price: 24.6,
    breakout_price: "24.00",
    target_1: "25.40",
    target_2: "26.10",
    target_3: "26.90",
    stop_loss: "23.70",
    accumulation: "تدفق صاعد",
    rebound: "قاع أعلى",
    breakout: "إغلاق فوق المقاومة",
    shariah_status: "PURE",
    shariah_label: "نقي",
  },
});

assert.equal(parsed.pick?.symbol, "1120");
assert.equal(parsed.pick?.name, "الراجحي");
assert.equal(parsed.pick?.closePrice, 24.6);
assert.equal(parsed.pick?.target1, 25.4);
assert.ok(parsed.pick && parsed.pick.stopLoss < parsed.pick.closePrice);
assert.ok(parsed.pick && parsed.pick.target1 < parsed.pick.target2 && parsed.pick.target2 < parsed.pick.target3);

const blocked = parseWeeklyGift({
  pick: {
    symbol: "1010",
    name: "بنك الرياض",
    close_price: 24.6,
    breakout_price: "24.00",
    target_1: "25.40",
    target_2: "26.10",
    target_3: "26.90",
    stop_loss: "23.70",
    shariah_status: "PROHIBITED",
  },
});
assert.equal(blocked.pick, null);

const sukuk = parseWeeklyGift({
  message: "لا يوجد سهم",
  pick: {
    symbol: "1120",
    name: "صكوك الراجحي",
    close_price: 24.6,
    breakout_price: "24.00",
    target_1: "25.40",
    target_2: "26.10",
    target_3: "26.90",
    stop_loss: "23.70",
    shariah_status: "PURE",
  },
});
assert.equal(sukuk.pick, null);
assert.match(sukuk.message, /لا يوجد/);

const distant = parseWeeklyGift({
  pick: {
    symbol: "1120",
    name: "الراجحي",
    close_price: 27.8,
    breakout_price: "24.00",
    target_1: "32.00",
    target_2: "36.00",
    target_3: "38.42",
    stop_loss: "20.00",
    shariah_status: "PURE",
  },
});
assert.equal(distant.pick, null);

console.log("weekly gift parser ok");
