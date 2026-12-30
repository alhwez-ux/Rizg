import assert from "node:assert/strict";

import { liveFeedCoverage, liveFeedIsFresh, parseLiveFeedBody, LIVE_FEED_MAX_AGE_MS, LIVE_FEED_UI_MAX_AGE_MS } from "./liveFeed";

const parsed = parseLiveFeedBody({
  tasi: { price: 9920.5, change: 12.4, changePct: 0.13, liquidity: 4_200_000_000, timestamp: "2026-12-20T08:00:00Z" },
  stocks: [
    { symbol: "1120", price: 59.4, changePct: 1.2, volume: 1000, turnover: 59400 },
    { symbol: "4701", price: 10, changePct: 0, volume: 1, turnover: 10 },
    { symbol: "1113", price: 100, changePct: 0, volume: 1, turnover: 100 },
  ],
});

assert.equal(parsed.tasi?.price, 9920.5);
assert.equal(parsed.tasi?.turnover, 4_200_000_000);
assert.equal(parsed.tasi?.liquidity, 4_200_000_000);
assert.equal(parsed.tasi?.marketFlowPct, null);
assert.equal(parsed.stocks.length, 1);
assert.equal(parsed.stocks[0]?.symbol, "1120");

const mapped = parseLiveFeedBody({
  tasi: {
    price: 9965.87,
    change: 134.84,
    changePct: 1.37,
    turnover: 1_206_709_191,
    volume: 70_201_992,
    trades: 120_120,
    advances: 261,
    unchanged: 2,
    declines: 8,
    marketFlowPct: 60.52,
    liquidity: 60.52,
    timestamp: "2026-12-20T08:20:00Z",
  },
  stocks: [
    {
      symbol: "2222",
      name: "أرامكو السعودية",
      price: 26.22,
      change: 0.12,
      changePct: 0.46,
      volume: 2_318_538,
      turnover: 60_396_635,
      trades: 4120,
      open: 26.1,
    },
    { symbol: "1113", name: "صكوك", price: 100, changePct: 0, volume: 1, turnover: 100 },
    { symbol: "4701", name: "صندوق", price: 10, changePct: 0 },
  ],
});

assert.equal(mapped.tasi?.price, 9965.87);
assert.equal(mapped.tasi?.change, 134.84);
assert.equal(mapped.tasi?.changePct, 1.37);
assert.equal(mapped.tasi?.turnover, 1_206_709_191);
assert.equal(mapped.tasi?.liquidity, 1_206_709_191);
assert.equal(mapped.tasi?.marketFlowPct, 60.52);
assert.equal(mapped.tasi?.volume, 70_201_992);
assert.equal(mapped.tasi?.trades, 120_120);
assert.equal(mapped.tasi?.advances, 261);
assert.equal(mapped.tasi?.declines, 8);
assert.equal(mapped.stocks.length, 1);
assert.equal(mapped.stocks[0]?.name, "أرامكو السعودية");
assert.equal(mapped.stocks[0]?.change, 0.12);
assert.equal(mapped.stocks[0]?.trades, 4120);
assert.equal(mapped.stocks[0]?.open, 26.1);
assert.equal(mapped.stocks[0]?.high, null);
assert.equal(mapped.stocks[0]?.low, null);

const conflated = parseLiveFeedBody({
  tasi: { price: 9965.87, liquidity: 60.52, marketFlowPct: 60.52 },
});
assert.equal(conflated.tasi?.turnover, null);
assert.equal(conflated.tasi?.liquidity, null);
assert.equal(conflated.tasi?.marketFlowPct, 60.52);

const now = new Date("2026-12-20T08:00:20Z");
assert.equal(
  liveFeedIsFresh({ source: "tickerchart-web", receivedAt: "2026-12-20T08:00:00Z", tasi: parsed.tasi, stocks: parsed.stocks, fidelity: "watch", expectedCount: null }, now),
  true,
);
assert.equal(
  liveFeedIsFresh(
    { source: "tickerchart-web", receivedAt: "2026-12-20T07:59:40Z", tasi: parsed.tasi, stocks: parsed.stocks, fidelity: "watch", expectedCount: null },
    now,
  ),
  true,
);
assert.equal(
  liveFeedIsFresh(
    { source: "tickerchart-web", receivedAt: "2026-12-20T07:57:00Z", tasi: parsed.tasi, stocks: parsed.stocks, fidelity: "watch", expectedCount: null },
    now,
  ),
  false,
);
assert.equal(LIVE_FEED_MAX_AGE_MS, 30_000);
assert.equal(LIVE_FEED_UI_MAX_AGE_MS, 150_000);
assert.equal(parseLiveFeedBody({ tasi: { price: 12 } }).tasi, null);
assert.equal(parseLiveFeedBody({ fidelity: "depth", expectedCount: 261, tasi: { price: 9965.87 } }).fidelity, "depth");
assert.equal(parseLiveFeedBody({ tasi: { price: 9965.87, advances: 261, unchanged: 2, declines: 8 } }).expectedCount, 271);
assert.equal(
  liveFeedCoverage({
    source: "tickerchart-web",
    receivedAt: "2026-12-20T08:00:00Z",
    tasi: mapped.tasi,
    stocks: mapped.stocks,
    fidelity: "watch",
    expectedCount: 261,
  }).incomplete,
  true,
);

console.log("live feed ok");
