import assert from "node:assert/strict";

import { parseOpeningBreakout } from "./openingBreakout";

const parsed = parseOpeningBreakout({
  active: true,
  session_phase: "preopen",
  session_label: "تجهيز الافتتاح",
  session_date: "2026-11-26",
  window_label: "09:30–10:00",
  min_opening_rvol: 1.8,
  hint: "أول 30 دقيقة",
  disclaimer: "البيانات المعروضة للاستشراف والتحليل فقط",
  data: [
    {
      symbol: "1120",
      name: "مصرف الراجحي",
      trigger_price: "50.00",
      last_price: 50.55,
      status: "اختراق بضعف سيولة",
      detail: "السعر فوق الاختراق لكن حجم الافتتاح غير مقاس دون 1.8×",
      opening_rvol: null,
      volume_label: "حجم الافتتاح غير مقاس",
      liquidity_label: "السيولة غير مقاسة",
      confidence: 90,
      shariah_status: "PURE",
      shariah_label: "نقي",
    },
    {
      symbol: "1010",
      name: "بنك الرياض",
      trigger_price: "28.00",
      last_price: 28.4,
      status: "اختراق مؤكد",
      detail: "يجب استبعاده",
      opening_rvol: 3.1,
      volume_label: "حجم افتتاح قوي 3.1×",
      liquidity_label: "تدفق داخل موجب",
      confidence: 99,
      shariah_status: "PROHIBITED",
    },
    {
      symbol: "2222",
      name: "أرامكو السعودية",
      trigger_price: "26.10",
      last_price: 26.4,
      status: "اختراق مؤكد",
      detail: "ثبات فوق الاختراق والمتوسط",
      opening_rvol: 2.6,
      volume_label: "حجم افتتاح قوي 2.6×",
      liquidity_label: "تدفق داخل موجب",
      confidence: 81,
      shariah_status: "MIXED",
    },
  ],
});

assert.equal(parsed.active, true);
assert.equal(parsed.confirmed, 1);
assert.equal(parsed.data.some((row) => row.symbol === "1010"), false);
assert.equal(parsed.data.length, 2);
assert.equal(parsed.data[0].lastPrice, 50.55);
assert.equal(parsed.data[0].triggerPrice, "50.00");
assert.equal(parsed.data[0].status, "اختراق بضعف سيولة");
assert.equal(parsed.data[1].volumeLabel, "حجم افتتاح قوي 2.6×");
assert.equal(parsed.data[1].liquidityLabel, "تدفق داخل موجب");
