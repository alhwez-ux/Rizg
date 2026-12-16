import assert from "node:assert/strict";

import {
  fastReboundClassLabel,
  fastReboundOhlcTone,
  fastReboundPriceTone,
  fastReboundSessionsLabel,
  holdFastReboundLevels,
  isStrongFastRebound,
  parseFastRebound,
  visibleFastReboundRows,
  type FastReboundRow,
} from "./fastRebound";
import { nextFastReboundSort, orderFastReboundRows } from "./fastReboundTableSort";

function row(patch: Partial<FastReboundRow> & Pick<FastReboundRow, "symbol">): FastReboundRow {
  return {
    name: patch.symbol,
    sector: "",
    shariahStatus: "MIXED",
    score: 80,
    recovery: 80,
    recoverySessions: 1,
    rangePct: 2.4,
    rangeLabel: "متزن",
    readiness: "confirmed",
    readinessLabel: "تأكيد الارتداد",
    guidance: null,
    entry: 21.2,
    stop: 20.39,
    target: 22.4,
    setupKey: `${patch.symbol}:pullback:sweep`,
    lastPrice: 21.5,
    sessionOpen: 21.0,
    ...patch,
  };
}

const parsed = parseFastRebound({
  hint: "ترصد",
  data: [
    {
      symbol: "2222",
      name: "أرامكو",
      shariah_status: "MIXED",
      score: 88,
      recovery: 90,
      recovery_sessions: 1,
      range_pct: 2.5,
      range_label: "متزن",
      readiness: "confirmed",
      readiness_label: "تأكيد الارتداد",
      guidance: "دخول آمن",
      entry: 21.2,
      stop: 20.39,
      target: 22.4,
      setup_key: "2222:pullback:sweep",
      last_price: 21.8,
      session_open: 21.4,
    },
    {
      symbol: "4701",
      name: "غير مدرج",
      score: 99,
      recovery: 99,
      recovery_sessions: 1,
      range_pct: 2,
      readiness: "confirmed",
      last_price: 10,
    },
    {
      symbol: "1010",
      name: "بنك الرياض",
      score: 99,
      recovery: 99,
      recovery_sessions: 1,
      range_pct: 2,
      readiness: "confirmed",
      last_price: 10,
    },
    {
      symbol: "1113",
      name: "صكوك",
      score: 99,
      recovery: 99,
      recovery_sessions: 1,
      range_pct: 2,
      readiness: "confirmed",
      last_price: 10,
    },
    {
      symbol: "8230",
      name: "صندوق اختبار",
      shariah_status: "PURE",
      score: 99,
      recovery: 99,
      recovery_sessions: 1,
      range_pct: 2,
      readiness: "confirmed",
      guidance: "شراء",
      last_price: 10,
    },
    {
      symbol: "8230",
      name: "تكافل الراجحي",
      shariah_status: "PURE",
      score: 60,
      recovery: 70,
      recovery_sessions: 4,
      range_pct: 1.8,
      range_label: "متزن",
      readiness: "waiting",
      readiness_label: "بانتظار الاستقرار",
      guidance: "مراقبة",
      entry: null,
      target: null,
      setup_key: "8230:none",
      last_price: 80,
      session_open: 81,
    },
  ],
});

assert.deepEqual(
  parsed.data.map((item) => item.symbol),
  ["2222", "8230"],
);
assert.equal(parsed.data[0]?.guidance, "دخول آمن");
assert.equal(parsed.data[1]?.guidance, "مراقبة");
assert.equal(fastReboundClassLabel("2222", "MIXED"), "مختلطة");
assert.equal(fastReboundClassLabel("8230", "PURE"), "نقية");
assert.equal(fastReboundPriceTone({ lastPrice: 21.8, entry: 21.2, target: 22.4 }), "entry");
assert.equal(fastReboundPriceTone({ lastPrice: 22.4, entry: 21.2, target: 22.4 }), "sell");
assert.equal(fastReboundPriceTone({ lastPrice: 20, entry: 21.2, target: 22.4 }), null);
assert.equal(fastReboundOhlcTone({ lastPrice: 21.8, sessionOpen: 21.4 }), "up");
assert.equal(fastReboundOhlcTone({ lastPrice: 80, sessionOpen: 81 }), "down");
assert.equal(fastReboundSessionsLabel(1), "جلسة");
assert.equal(fastReboundSessionsLabel(2), "جلستان");
assert.equal(isStrongFastRebound(row({ symbol: "2222", score: 88, readiness: "confirmed" })), true);
assert.equal(isStrongFastRebound(row({ symbol: "8230", score: 90, readiness: "waiting" })), false);
assert.deepEqual(
  visibleFastReboundRows(parsed.data, "all", "pure").map((item) => item.symbol),
  ["8230"],
);
assert.deepEqual(
  visibleFastReboundRows(parsed.data, "strong", "all").map((item) => item.symbol),
  ["2222"],
);

const locked = holdFastReboundLevels(new Map(), [row({ symbol: "2222", entry: 21.2, lastPrice: 21.6 })]);
const drifted = holdFastReboundLevels(locked.locks, [row({ symbol: "2222", entry: 30, lastPrice: 29, target: 40, stop: 19 })]);
assert.equal(drifted.rows[0]?.entry, 21.2);
assert.equal(drifted.rows[0]?.target, 22.4);
const stopped = holdFastReboundLevels(drifted.locks, [row({ symbol: "2222", entry: 18, lastPrice: 18, stop: 19, target: 20 })]);
assert.equal(stopped.rows[0]?.entry, 21.2);
const nextPlan = holdFastReboundLevels(stopped.locks, [row({ symbol: "2222", entry: 18, lastPrice: 18.4, stop: 17, target: 19 })]);
assert.equal(nextPlan.rows[0]?.entry, 18);

const sorted = orderFastReboundRows(
  [row({ symbol: "2222", score: 40, name: "أرامكو" }), row({ symbol: "8230", score: 90, name: "تكافل" })],
  nextFastReboundSort(null, "score"),
);
assert.equal(sorted[0]?.symbol, "2222");
assert.equal(orderFastReboundRows(sorted, nextFastReboundSort({ column: "score", dir: "asc" }, "score"))[0]?.symbol, "8230");

console.log("fast rebound ok");
