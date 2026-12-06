import assert from "node:assert/strict";

import { anchorBreakoutPrice, parseExpectedRatios } from "./expectedRatios";

const parsed = parseExpectedRatios({
  success: true,
  session_phase: "closed",
  session_label: "السوق مغلق",
  session_date: "2026-11-26",
  source: "eod",
  min_confidence: 75,
  hint: "تُحدَّث من إغلاق الجلسة",
  disclaimer: "البيانات المعروضة للاستشراف والتحليل فقط",
  scanned_at: "2026-11-26T16:00:00+03:00",
  data: [
    {
      symbol: "2222",
      name: "أرامكو السعودية",
      confidence: 81,
      expected_low: 2.4,
      expected_high: 4.1,
      expected_label: "+2.4% إلى +4.1%",
      trigger_price: "26.10",
      reason: "إغلاق قرب القمة",
      close_price: 25.7,
      session_date: "2026-11-26",
      shariah_status: "MIXED",
      shariah_label: "مختلط",
    },
    {
      symbol: "1120",
      name: "مصرف الراجحي",
      confidence: 92,
      expected_low: 5.8,
      expected_high: 9.5,
      expected_label: "+5.8% إلى +9.5%",
      trigger_price: "66.40",
      reason: "إغلاق عند القمة + سيولة تجميعية 2.2x",
      close_price: 65.2,
      session_date: "2026-11-26",
      shariah_status: "PURE",
      shariah_label: "نقي",
      rebound_badge: "ارتداد مؤكد بإغلاق أعلى",
      previous_close: 63.4,
      change_percent: 2.84,
    },
    {
      symbol: "1010",
      name: "بنك الرياض",
      confidence: 99,
      expected_low: 6.0,
      expected_high: 9.0,
      expected_label: "+6.0% إلى +9.0%",
      trigger_price: "28.00",
      reason: "يجب استبعاده",
      close_price: 27.4,
      session_date: "2026-11-26",
      shariah_status: "PROHIBITED",
      shariah_label: "محرم",
    },
    {
      symbol: "1120",
      name: "صكوك الراجحي",
      confidence: 96,
      expected_low: 4.0,
      expected_high: 7.0,
      expected_label: "+4.0% إلى +7.0%",
      trigger_price: "67.00",
      reason: "يجب استبعاده",
      close_price: 66.0,
      session_date: "2026-11-26",
      shariah_status: "PURE",
      shariah_label: "نقي",
    },
    {
      symbol: "4147",
      name: "سي جي إس",
      confidence: 58,
      strong_close: true,
      expected_low: 2.1,
      expected_high: 4.4,
      expected_label: "+2.1% إلى +4.4%",
      trigger_price: "7.18",
      reason: "إغلاق عند القمة",
      close_price: 7.11,
      session_date: "2026-12-06",
      shariah_status: null,
      shariah_label: "",
    },
    {
      symbol: "1211",
      name: "معادن",
      confidence: 49,
      strong_close: true,
      expected_low: 1.2,
      expected_high: 2.4,
      expected_label: "+1.2% إلى +2.4%",
      trigger_price: "49.00",
      reason: "إغلاق عند القمة",
      close_price: 48.2,
      session_date: "2026-12-06",
    },
    {
      symbol: "2010",
      name: "سابك",
      confidence: 62,
      expected_low: 1.2,
      expected_high: 2.4,
      expected_label: "+1.2% إلى +2.4%",
      trigger_price: "50.00",
      reason: "بصمة ما قبل الاختراق",
      close_price: 49.5,
    },
  ],
  first_hour: true,
  surprises: [
    {
      symbol: "1211",
      name: "معادن",
      last_price: 48.5,
      change_percent: 4.2,
      liquidity_multiple: 2.4,
      badge: "انطلاقة الساعة الأولى / مفاجأة افتتاحية",
      origin: "opening_surprise",
      reason: "ارتفع 4.2% مع سيولة 2.4× في الساعة الأولى",
      shariah_status: "MIXED",
    },
    {
      symbol: "5274",
      name: "صكوك",
      last_price: 100,
      change_percent: 3,
      liquidity_multiple: 2,
      shariah_status: "MIXED",
    },
    {
      symbol: "1120",
      name: "الراجحي",
      last_price: 70,
      change_percent: 5,
      liquidity_multiple: 3,
    },
  ],
});

assert.equal(parsed.data.length, 3);
assert.equal(parsed.data[2].symbol, "4147");
assert.equal(parsed.data[2].confidence, 58);
assert.equal(parsed.data.some((row) => row.symbol === "1211"), false);
assert.equal(parsed.data.some((row) => row.symbol === "1010"), false);
assert.equal(parsed.data[0].symbol, "1120");
assert.equal(parsed.data[0].confidence, 92);
assert.equal(parsed.data[0].expectedLabel, "+5.8% إلى +9.5%");
assert.equal(parsed.data[0].triggerPrice, "66.40");
assert.equal(parsed.data[1].symbol, "2222");
assert.equal(parsed.data[0].badge, "مرشح إغلاق سابق");
assert.equal(parsed.data[0].reboundBadge, "ارتداد مؤكد بإغلاق أعلى");
assert.equal(parsed.data[0].previousClose, 63.4);
assert.equal(parsed.data[0].changePercent, 2.84);
assert.equal(parsed.data[0].name, "مصرف الراجحي");
assert.equal(parsed.data[1].reboundBadge, "");
assert.equal(parsed.data[1].previousClose, null);
assert.equal(parsed.surprises.length, 1);
assert.equal(parsed.surprises[0].symbol, "1211");
assert.equal(parsed.surprises[0].lastPrice, 48.5);
assert.equal(parsed.surprises[0].badge, "انطلاقة الساعة الأولى / مفاجأة افتتاحية");
assert.equal(parsed.firstHour, true);
assert.equal(parsed.sessionDate, "2026-11-26");
assert.equal(parsed.minConfidence, 75);
assert.equal(anchorBreakoutPrice(27.8, 38.42), 30.02);
assert.equal(anchorBreakoutPrice(65.2, 66.4), 66.4);
assert.equal(anchorBreakoutPrice(27.8, 20), 28.08);
