import assert from "node:assert/strict";

import { liveFeedIsFresh, parseLiveFeedBody, LIVE_FEED_MAX_AGE_MS } from "./liveFeed";

const parsed = parseLiveFeedBody({
  tasi: { price: 9920.5, change: 12.4, changePct: 0.13, liquidity: 4_200_000_000, timestamp: "2026-12-20T08:00:00Z" },
  stocks: [
    { symbol: "1120", price: 59.4, changePct: 1.2, volume: 1000, turnover: 59400 },
    { symbol: "4701", price: 10, changePct: 0, volume: 1, turnover: 10 },
    { symbol: "1113", price: 100, changePct: 0, volume: 1, turnover: 100 },
  ],
});

assert.equal(parsed.tasi?.price, 9920.5);
assert.equal(parsed.stocks.length, 1);
assert.equal(parsed.stocks[0]?.symbol, "1120");

const now = new Date("2026-12-20T08:00:20Z");
assert.equal(
  liveFeedIsFresh({ source: "tickerchart-web", receivedAt: "2026-12-20T08:00:00Z", tasi: parsed.tasi, stocks: parsed.stocks }, now),
  true,
);
assert.equal(
  liveFeedIsFresh(
    { source: "tickerchart-web", receivedAt: "2026-12-20T07:59:40Z", tasi: parsed.tasi, stocks: parsed.stocks },
    now,
  ),
  false,
);
assert.equal(LIVE_FEED_MAX_AGE_MS, 30_000);
assert.equal(parseLiveFeedBody({ tasi: { price: 12 } }).tasi, null);

console.log("live feed ok");
