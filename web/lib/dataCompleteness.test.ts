import assert from "node:assert/strict";

import { dataCompleteness, financialSheetGaps } from "./dataCompleteness";

const complete = {
  session_open: 12.9,
  last_price: 13.2,
  session_high: 13.49,
  session_low: 12.88,
  ichimoku_trend: "up",
  ichimoku_signal: "watch",
  flow_verified: true,
  net_flow: 1200,
  change_percent: 0.93,
  session_vwap: 13.1,
};

assert.equal(dataCompleteness("1120", complete), null);
assert.equal(dataCompleteness("1120", null), null);
assert.deepEqual(financialSheetGaps("1120"), []);
assert.deepEqual(financialSheetGaps("4147"), ["مكرر الربحية", "دين الفائدة", "صافي الدخل"]);
assert.deepEqual(financialSheetGaps("6012"), ["مكرر الربحية", "دين الفائدة", "صافي الدخل"]);

const reedan = dataCompleteness("6012", complete);
assert.equal(reedan?.label, "6012 ناقص");
assert.equal(reedan?.title, "ناقص: مكرر الربحية، دين الفائدة، صافي الدخل");

const cgs = dataCompleteness("4147", complete);
assert.equal(cgs?.label, "4147 ناقص");
assert.equal(cgs?.title, "ناقص: مكرر الربحية، دين الفائدة، صافي الدخل");

const partial = dataCompleteness("1120", {
  ...complete,
  session_open: null,
  book_open: null,
  ichimoku_trend: null,
  ichimoku_signal: null,
  flow_verified: false,
  net_flow: null,
  session_vwap: null,
  vwap: null,
});
assert.equal(partial?.label, "بيانات ناقصة");
assert.equal(partial?.title, "ناقص: الافتتاح");

const auxiliaryOnly = dataCompleteness("1120", {
  ...complete,
  ichimoku_trend: null,
  ichimoku_signal: null,
  flow_verified: false,
  net_flow: null,
  session_vwap: null,
  vwap: null,
});
assert.equal(auxiliaryOnly, null);

const held = dataCompleteness("1120", { ...complete, session_high: null, book_high: 13.49 });
assert.equal(held, null);

const maharah = dataCompleteness("1831", complete);
assert.equal(maharah?.label, "1831 ناقص");
assert.match(maharah?.title ?? "", /مكرر الربحية/);
assert.match(maharah?.title ?? "", /صافي الدخل/);
assert.doesNotMatch(maharah?.title ?? "", /دين الفائدة/);
