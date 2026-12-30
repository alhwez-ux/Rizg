import assert from "node:assert/strict";

import { liveFeedClientFresh, liveFeedClientHold, liveStockQuote, newerLiveFeed } from "./liveFeedQuote";

const stocks = [
  { symbol: "4030", name: "البحري", price: 35.32, change: 1, changePct: 2.91, volume: 1, turnover: 2000, trades: 1, open: 34.64, high: 35.4, low: 34.4 },
];

assert.equal(liveStockQuote(stocks, "4030")?.price, 35.32);
assert.equal(liveStockQuote(stocks, "4030")?.changePct, 2.91);
assert.equal(liveStockQuote(stocks, "4030")?.open, 34.64);
assert.equal(liveStockQuote(stocks, "1120"), null);

const now = new Date("2026-12-20T10:24:20Z");
assert.equal(liveFeedClientFresh({ live: true, receivedAt: "2026-12-20T10:24:00Z" }, now), true);
assert.equal(liveFeedClientFresh({ live: true, receivedAt: "2026-12-20T10:23:40Z" }, now), true);
assert.equal(liveFeedClientFresh({ live: true, receivedAt: "2026-12-20T10:21:00Z" }, now), false);
assert.equal(liveFeedClientFresh({ live: false, receivedAt: "2026-12-20T10:24:10Z" }, now), false);
assert.equal(liveFeedClientHold({ live: true, receivedAt: "2026-12-20T10:24:00Z" }, now), true);
assert.equal(liveFeedClientHold({ live: false, receivedAt: "2026-12-20T10:24:00Z" }, now), false);

assert.equal(
  newerLiveFeed({ receivedAt: "2026-12-20T10:24:10Z" }, { receivedAt: "2026-12-20T08:50:32Z" })?.receivedAt,
  "2026-12-20T10:24:10Z",
);

console.log("live feed quote ok");
