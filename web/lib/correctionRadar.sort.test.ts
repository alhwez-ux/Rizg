import assert from "node:assert/strict";

import { isBlockedSymbol } from "./shariah";
import {
  correctionAlertLabel,
  parseCorrectionRow,
  sortCorrectionRows,
  type CorrectionRadarRow,
} from "./correctionRadar";

function row(symbol: string, kind: CorrectionRadarRow["signal_kind"], price = 10): CorrectionRadarRow {
  return {
    symbol,
    name: symbol,
    sector: "",
    last_price: price,
    signal: correctionAlertLabel(kind),
    signal_kind: kind,
    reasons: ["شرط"],
    pillars: 2,
  };
}

const mixed = [row("2222", "rebound", 28.2), row("1120", "approach", 61.55), row("2010", "rebound", 9), row("7010", "approach", 40)];
const original = mixed.map((item) => item.symbol);

const untouched = sortCorrectionRows(mixed, "default");
assert.deepEqual(untouched.map((item) => item.symbol), original);
assert.equal(untouched[0]?.last_price, 28.2);
assert.deepEqual(mixed.map((item) => item.symbol), original);

const ascending = sortCorrectionRows(mixed, "asc");
const descending = sortCorrectionRows(mixed, "desc");
assert.deepEqual(
  ascending.map((item) => item.signal_kind),
  [...ascending.map((item) => item.signal_kind)].sort((left, right) =>
    correctionAlertLabel(left).localeCompare(correctionAlertLabel(right), "ar"),
  ),
);
assert.deepEqual(
  descending.map((item) => correctionAlertLabel(item.signal_kind)),
  [...ascending.map((item) => correctionAlertLabel(item.signal_kind))].reverse(),
);
assert.deepEqual(
  ascending.filter((item) => item.signal_kind === "approach").map((item) => item.symbol),
  ["1120", "7010"],
);
assert.equal(ascending.find((item) => item.symbol === "1120")?.last_price, 61.55);

const onlyEnding = sortCorrectionRows(
  mixed.filter((item) => item.signal_kind === "rebound"),
  "asc",
);
assert.deepEqual(onlyEnding.map((item) => item.signal_kind), ["rebound", "rebound"]);
assert.deepEqual(onlyEnding.map((item) => item.symbol), ["2010", "2222"]);

assert.equal(parseCorrectionRow({ symbol: "1010", signal_kind: "approach", name: "بنك الرياض", last_price: 20 }), null);
assert.equal(parseCorrectionRow({ symbol: "1120", signal_kind: "approach", name: "صكوك الراجحي", last_price: 20 }), null);
assert.equal(isBlockedSymbol("5274"), true);

console.log("correction sort ok");
