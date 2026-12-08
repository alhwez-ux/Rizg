import assert from "node:assert/strict";

import { compareFollowedMetrics, nextFollowedSort, type FollowedSortMetrics } from "./followedSort";

function row(patch: Partial<FollowedSortMetrics> = {}): FollowedSortMetrics {
  return { grade: null, change: null, ichimoku: null, guidance: null, ...patch };
}

const names = ["1120", "2222", "1831", "1180", "1020", "2010"].map((symbol, index) => ({ symbol, index }));

function order(column: "grade" | "change" | "ichimoku" | "guidance", dir: "asc" | "desc", metrics: Record<string, FollowedSortMetrics>) {
  return [...names]
    .sort((left, right) => compareFollowedMetrics(column, dir, metrics[left.symbol], metrics[right.symbol]) || left.index - right.index)
    .map((item) => item.symbol);
}

const metrics: Record<string, FollowedSortMetrics> = {
  "1120": row({ grade: "C", change: 1.2, ichimoku: "range", guidance: "مراقبة" }),
  "2222": row({ grade: "A", change: -0.4, ichimoku: "up", guidance: "دخول آمن" }),
  "1831": row({ grade: "D", change: 3, ichimoku: "down", guidance: "خروج كلي" }),
  "1180": row({ grade: "B", change: 0, ichimoku: "range", guidance: "دخول حذر" }),
  "1020": row({ grade: "E", change: null, ichimoku: null, guidance: "خروج حذر" }),
  "2010": row(),
};

assert.deepEqual(order("grade", "asc", metrics), ["2222", "1180", "1120", "1831", "1020", "2010"]);
assert.deepEqual(order("grade", "desc", metrics), ["1020", "1831", "1120", "1180", "2222", "2010"]);
assert.deepEqual(order("change", "asc", metrics), ["2222", "1180", "1120", "1831", "1020", "2010"]);
assert.deepEqual(order("change", "desc", metrics), ["1831", "1120", "1180", "2222", "1020", "2010"]);
assert.deepEqual(order("ichimoku", "asc", metrics), ["2222", "1120", "1180", "1831", "1020", "2010"]);
assert.deepEqual(order("ichimoku", "desc", metrics), ["1831", "1120", "1180", "2222", "1020", "2010"]);
assert.deepEqual(order("guidance", "asc", metrics), ["2222", "1180", "1120", "1020", "1831", "2010"]);
assert.deepEqual(order("guidance", "desc", metrics), ["1831", "1020", "1120", "1180", "2222", "2010"]);

assert.deepEqual(nextFollowedSort(null, "grade"), { column: "grade", dir: "asc" });
assert.deepEqual(nextFollowedSort({ column: "grade", dir: "asc" }, "grade"), { column: "grade", dir: "desc" });
assert.equal(nextFollowedSort({ column: "grade", dir: "desc" }, "grade"), null);
assert.deepEqual(nextFollowedSort({ column: "grade", dir: "desc" }, "change"), { column: "change", dir: "asc" });

const tied = {
  "1120": row({ grade: "A", change: 1 }),
  "2222": row({ grade: "A", change: 1 }),
};
assert.equal(compareFollowedMetrics("grade", "asc", tied["1120"], tied["2222"]), 0);
assert.equal(compareFollowedMetrics("change", "desc", tied["1120"], tied["2222"]), 0);

console.log("followed sort ok");
