import assert from "node:assert/strict";

import { parseWeeklyGift } from "./weeklyGift";

const levels = {
  close_price: 24.6,
  breakout_price: "24.00",
  target_1: "25.40",
  target_2: "26.10",
  target_3: "26.90",
  stop_loss: "23.70",
};

const parsed = parseWeeklyGift({
  success: true,
  active: true,
  session_phase: "closed",
  session_label: "السوق مغلق",
  session_date: "2026-12-03",
  next_session_date: "2026-12-06",
  hint: "تُختار بعد إغلاق الجلسة",
  message: "",
  disclaimer: "تحليل فقط",
  scanned_at: "2026-12-03T16:00:00+03:00",
  pick: {
    symbol: "1120",
    name: "الراجحي",
    ...levels,
    accumulation: "تدفق صاعد",
    rebound: "قاع أعلى",
    breakout: "إغلاق فوق المقاومة",
    accumulation_met: true,
    rebound_met: true,
    breakout_met: true,
    qualified: true,
    shariah_status: "PURE",
    shariah_label: "نقي",
  },
});

assert.equal(parsed.picks.length, 1);
assert.equal(parsed.pick?.symbol, "1120");
assert.equal(parsed.pick?.name, "الراجحي");
assert.equal(parsed.pick?.closePrice, 24.6);
assert.equal(parsed.pick?.target1, 25.4);
assert.equal(parsed.pick?.qualified, true);
assert.equal(parsed.pick?.accumulationMet, true);
assert.equal(parsed.nextSessionDate, "2026-12-06");
assert.ok(parsed.pick && parsed.pick.stopLoss < parsed.pick.closePrice);
assert.ok(parsed.pick && parsed.pick.target1 < parsed.pick.target2 && parsed.pick.target2 < parsed.pick.target3);

const multi = parseWeeklyGift({
  picks: [
    {
      symbol: "1120",
      name: "مصرف الراجحي",
      ...levels,
      accumulation: "تدفق صاعد",
      rebound: "قاع أعلى",
      breakout: "إغلاق فوق المقاومة",
      accumulation_met: true,
      rebound_met: true,
      breakout_met: true,
      qualified: true,
      shariah_status: "PURE",
    },
    {
      symbol: "1140",
      name: "بنك البلاد",
      ...levels,
      accumulation: "لم يتحقق: السيولة دون العتبة",
      rebound: "قاع أعلى",
      breakout: "إغلاق فوق المقاومة",
      accumulation_met: false,
      rebound_met: true,
      breakout_met: true,
      qualified: false,
      shariah_status: "PURE",
    },
    {
      symbol: "1010",
      name: "بنك الرياض",
      ...levels,
      shariah_status: "PROHIBITED",
    },
    {
      symbol: "1150",
      name: "صكوك الإنماء",
      ...levels,
      shariah_status: "PURE",
    },
  ],
});

assert.deepEqual(
  multi.picks.map((pick) => pick.symbol),
  ["1120", "1140"],
);
assert.equal(multi.picks[0]?.qualified, true);
assert.equal(multi.picks[0]?.breakoutMet, true);
assert.equal(multi.picks[1]?.accumulationMet, false);
assert.equal(multi.picks[1]?.qualified, false);
assert.match(multi.picks[1]?.accumulation ?? "", /لم يتحقق/);
assert.equal(multi.pick?.symbol, "1120");

const blocked = parseWeeklyGift({
  pick: {
    symbol: "1010",
    name: "بنك الرياض",
    ...levels,
    shariah_status: "PROHIBITED",
  },
});
assert.equal(blocked.pick, null);
assert.deepEqual(blocked.picks, []);

const sukuk = parseWeeklyGift({
  message: "لا تتوفر بيانات",
  pick: {
    symbol: "1120",
    name: "صكوك الراجحي",
    ...levels,
    shariah_status: "PURE",
  },
});
assert.equal(sukuk.pick, null);
assert.match(sukuk.message, /لا تتوفر/);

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
