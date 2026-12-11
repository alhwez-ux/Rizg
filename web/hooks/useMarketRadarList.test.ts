import assert from "node:assert/strict";

import { mergeKeptLists, promoteFollowed, reconcileFollowed, type RadarCompany } from "./useMarketRadarList";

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


const remoteDeleted = reconcileFollowed([kept("2222"), kept("1120")], [kept("2222")], new Set(), new Set(), new Set());
assert.deepEqual(remoteDeleted.companies.map((item) => item.symbol), ["2222"]);
assert.equal(remoteDeleted.removed.has("1120"), true);

const remoteAdded = reconcileFollowed([kept("2222")], [kept("1831"), kept("2222")], new Set(["1831"]), new Set(), new Set());
assert.deepEqual(remoteAdded.companies.map((item) => item.symbol), ["1831", "2222"]);
assert.equal(remoteAdded.removed.has("1831"), false);

const pendingAdd = reconcileFollowed(
  [kept("1831"), kept("2222")],
  [kept("2222")],
  new Set(),
  new Set(["1831"]),
  new Set(),
);
assert.deepEqual(pendingAdd.companies.map((item) => item.symbol), ["1831", "2222"]);
assert.equal(pendingAdd.pendingAdd.has("1831"), true);

const pendingDelete = reconcileFollowed(
  [kept("2222")],
  [kept("2222"), kept("1120")],
  new Set(),
  new Set(),
  new Set(["1120"]),
);
assert.deepEqual(pendingDelete.companies.map((item) => item.symbol), ["2222"]);
assert.equal(pendingDelete.pendingDelete.has("1120"), true);
