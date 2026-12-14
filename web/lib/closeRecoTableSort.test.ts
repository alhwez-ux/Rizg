import assert from "node:assert/strict";

import type { MarketRecommendation } from "./recommendations";
import { nextCloseRecoSort, orderCloseRecoRows } from "./closeRecoTableSort";

function row(patch: Partial<MarketRecommendation> & Pick<MarketRecommendation, "symbol">): MarketRecommendation {
  return {
    name: patch.symbol,
    close_price: 10,
    signal_type: "الأكثر تجميعاً",
    signal_kind: "bounce",
    confidence: "80%",
    confidence_score: 80,
    entry_price: "10.20",
    target_price: "11.00",
    stop_loss: "9.50",
    reason: "",
    volume_ratio: null,
    mfi: null,
    ...patch,
  };
}

const mixed = [
  row({ symbol: "2222", name: "أرامكو", close_price: 25, confidence_score: 81, entry_price: "26.10" }),
  row({ symbol: "1120", name: "الراجحي", close_price: 65, confidence_score: 92, entry_price: "66.40", signal_type: "سيولة" }),
  row({ symbol: "4147", name: "سي جي إس", close_price: 7, confidence_score: 58, entry_price: "7.18" }),
];

assert.deepEqual(
  orderCloseRecoRows(mixed, null).map((item) => item.symbol),
  ["2222", "1120", "4147"],
);

assert.deepEqual(
  orderCloseRecoRows(mixed, { column: "close", dir: "asc" }).map((item) => item.symbol),
  ["4147", "2222", "1120"],
);

assert.deepEqual(
  orderCloseRecoRows(mixed, { column: "confidence", dir: "desc" }).map((item) => item.symbol),
  ["1120", "2222", "4147"],
);

assert.deepEqual(
  orderCloseRecoRows(mixed, { column: "entry", dir: "asc" }).map((item) => item.symbol),
  ["4147", "2222", "1120"],
);

assert.deepEqual(nextCloseRecoSort(null, "close"), { column: "close", dir: "asc" });
assert.deepEqual(nextCloseRecoSort({ column: "close", dir: "asc" }, "close"), { column: "close", dir: "desc" });
assert.deepEqual(nextCloseRecoSort({ column: "close", dir: "desc" }, "name"), { column: "name", dir: "asc" });

console.log("close reco table sort ok");
