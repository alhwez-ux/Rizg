import assert from "node:assert/strict";

import { compareFollowedMetrics, nextFollowedSort } from "./followedSort";
import { sectorRank, sectorRankForSymbol } from "./sectorOrder";

assert.ok((sectorRank("الطاقة") ?? 99) < (sectorRank("المواد الأساسية") ?? 99));
assert.ok((sectorRank("المواد الأساسية") ?? 99) < (sectorRank("الأسمنت") ?? 99));
assert.ok((sectorRank("المصارف") ?? 99) < (sectorRank("التأمين") ?? 99));
assert.ok((sectorRank("التأمين") ?? 99) < (sectorRank("الاتصالات") ?? 99));
assert.ok((sectorRank("الصناديق العقارية") ?? 99) < (sectorRank("العقارات") ?? 99));
assert.equal(sectorRank("قطاع غير معروف"), null);
assert.equal(sectorRankForSymbol("2222"), sectorRank("الطاقة"));
assert.equal(sectorRankForSymbol("1120"), sectorRank("المصارف"));
assert.equal(sectorRankForSymbol("4701"), null);

const energy = { grade: null, change: null, ichimoku: null, guidance: null, sectorRank: sectorRank("الطاقة") };
const banks = { grade: null, change: null, ichimoku: null, guidance: null, sectorRank: sectorRank("المصارف") };
const missing = { grade: null, change: null, ichimoku: null, guidance: null, sectorRank: null };
assert.ok(compareFollowedMetrics("sector", "asc", energy, banks) < 0);
assert.ok(compareFollowedMetrics("sector", "desc", energy, banks) > 0);
assert.equal(compareFollowedMetrics("sector", "asc", energy, energy), 0);
assert.ok(compareFollowedMetrics("sector", "asc", missing, energy) > 0);
assert.ok(compareFollowedMetrics("sector", "desc", missing, banks) > 0);
assert.deepEqual(nextFollowedSort(null, "sector"), { column: "sector", dir: "asc" });
assert.deepEqual(nextFollowedSort({ column: "sector", dir: "asc" }, "sector"), { column: "sector", dir: "desc" });
assert.equal(nextFollowedSort({ column: "sector", dir: "desc" }, "sector"), null);
assert.deepEqual(nextFollowedSort({ column: "sector", dir: "desc" }, "grade"), { column: "grade", dir: "asc" });

console.log("sector order ok");
