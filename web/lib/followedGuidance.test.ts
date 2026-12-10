import assert from "node:assert/strict";

import { followedGuidance, type GuidanceReading } from "./followedGuidance";

const aligned: GuidanceReading = {
  signal: "entry",
  entry: true,
  flow_verified: true,
  net_flow: 10,
  change_percent: 1.2,
  last_price: 20,
  vwap: 19,
  ichimoku_trend: "up",
  ichimoku_signal: "entry",
};

assert.equal(followedGuidance(aligned), "دخول آمن");
assert.equal(followedGuidance({ ...aligned, flow_verified: false }), "دخول حذر");
assert.equal(followedGuidance({ ...aligned, ichimoku_signal: "watch" }), "دخول حذر");
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.4,
    last_price: 20,
    vwap: 19,
    ichimoku_trend: "up",
  }),
  "دخول حذر",
);

assert.equal(
  followedGuidance({
    signal: "exit",
    exit: true,
    flow_verified: true,
    net_flow: -10,
    change_percent: -1.4,
    last_price: 18,
    vwap: 19,
    ichimoku_trend: "down",
    ichimoku_signal: "exit",
  }),
  "خروج كلي",
);
assert.equal(
  followedGuidance({
    signal: "exit",
    exit: true,
    change_percent: -0.8,
    last_price: 18,
    vwap: 19,
    ichimoku_trend: "up",
    ichimoku_signal: "entry",
  }),
  "خروج حذر",
);
assert.equal(
  followedGuidance({
    signal: "trap",
    change_percent: -0.2,
    ichimoku_trend: "range",
    ichimoku_signal: "watch",
  }),
  "خروج حذر",
);
assert.equal(followedGuidance(null), "مراقبة");
assert.equal(followedGuidance({ signal: "neutral", change_percent: 0.2 }), "مراقبة");
assert.equal(followedGuidance({ ...aligned, ichimoku_signal: "give" }), "دخول آمن");
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.4,
    last_price: 21,
    suggested_entry: 20,
    target_price: 24,
    session_high: 21.2,
    vwap: 19,
  }),
  "دخول آمن",
);
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.2,
    last_price: 20.5,
    suggested_entry: 20,
    target_price: 24,
    session_high: 22,
  }),
  "مراقبة",
);
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.4,
    last_price: 21,
    suggested_entry: 20,
    target_price: 24,
    ichimoku_trend: "down",
  }),
  "مراقبة",
);
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.4,
    last_price: 20.02,
    suggested_entry: 20,
    target_price: 24,
  }),
  "مراقبة",
);
assert.notEqual(
  followedGuidance({
    signal: "neutral",
    change_percent: -0.4,
    last_price: 19.8,
    suggested_entry: 20,
    target_price: 24,
    vwap: 20.4,
  }),
  "دخول آمن",
);
assert.notEqual(
  followedGuidance({
    signal: "trap",
    last_price: 21,
    suggested_entry: 20,
    target_price: 24,
    change_percent: 0.6,
  }),
  "دخول آمن",
);
assert.equal(followedGuidance({ ichimoku_trend: "up", ichimoku_signal: "give" }), "مراقبة");
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 1.89,
    last_price: 20.97,
    book_open: 20.59,
    session_low: 20.59,
    session_high: 21.04,
    ichimoku_trend: "up",
    ichimoku_signal: "give",
  }),
  "دخول آمن",
);
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.52,
    last_price: 26.88,
    book_open: 26.74,
    session_low: 26.62,
    session_high: 26.88,
    ichimoku_trend: "up",
    ichimoku_signal: "give",
  }),
  "دخول حذر",
);
assert.equal(
  followedGuidance({
    signal: "neutral",
    change_percent: 0.05,
    last_price: 20.6,
    book_open: 20.59,
    session_low: 20.59,
    session_high: 20.61,
    ichimoku_trend: "up",
    ichimoku_signal: "give",
  }),
  "دخول حذر",
);
assert.equal(
  followedGuidance({
    change_percent: -0.4,
    last_price: 18,
    vwap: 19,
    ichimoku_signal: "weaken",
  }),
  "خروج حذر",
);
assert.equal(followedGuidance({ ichimoku_signal: "weaken", change_percent: 0.2 }), "مراقبة");
assert.equal(
  followedGuidance({
    signal: "exit",
    exit: true,
    flow_verified: true,
    net_flow: -4,
    change_percent: -1.1,
    last_price: 18,
    vwap: 19,
    ichimoku_trend: "down",
    ichimoku_signal: "exit",
  }),
  "خروج كلي",
);
