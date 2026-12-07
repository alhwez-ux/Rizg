import assert from "node:assert/strict";

import { mergeKeptLists, promoteFollowed, type RadarCompany } from "./useMarketRadarList";

const kept = (symbol: string): RadarCompany => ({ symbol, symbolName: symbol });

const shortened = mergeKeptLists(
  [kept("2222"), kept("1120")],
  [kept("6012"), kept("1831"), kept("2222")],
  new Set(),
);
assert.deepEqual(
  shortened.map((item) => item.symbol),
  ["2222", "1120", "6012", "1831"],
);

const deleted = mergeKeptLists([kept("2222")], [kept("6012"), kept("2222")], new Set(["6012"]));
assert.deepEqual(
  deleted.map((item) => item.symbol),
  ["2222"],
);

const newest = mergeKeptLists([kept("1831"), kept("2222"), kept("1120")], [kept("2222"), kept("1120")], new Set());
assert.deepEqual(
  newest.map((item) => item.symbol),
  ["1831", "2222", "1120"],
);

const promoted = promoteFollowed([kept("2222"), kept("6012"), kept("1120")], "6012");
assert.deepEqual(
  promoted.map((item) => item.symbol),
  ["6012", "2222", "1120"],
);
assert.equal(promoteFollowed(promoted, "9999"), promoted);
assert.equal(promoteFollowed(promoted, "6012"), promoted);
