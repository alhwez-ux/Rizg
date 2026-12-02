import assert from "node:assert/strict";

import { isBlockedSymbol } from "./shariah";
import {
  correctionAlertLabel,
  correctionCompanyName,
  parseCorrectionRow,
  sortCorrectionRows,
  type CorrectionRadarRow,
} from "./correctionRadar";

function row(
  symbol: string,
  kind: CorrectionRadarRow["signal_kind"],
  price: number | null,
  name = symbol,
): CorrectionRadarRow {
  return {
    symbol,
    name,
    sector: "",
    last_price: price,
    signal: correctionAlertLabel(kind),
    signal_kind: kind,
    reasons: ["شرط"],
    pillars: 2,
  };
}

const mixed = [
  row("2222", "rebound", 28.2, "أرامكو"),
  row("1120", "approach", 61.55, "الراجحي"),
  row("2010", "rebound", 9, "سابك"),
  row("7010", "approach", 40, "اس تي سي"),
];
const original = mixed.map((item) => item.symbol);

const untouched = sortCorrectionRows(mixed, { column: "feed" });
assert.deepEqual(untouched.map((item) => item.symbol), original);
assert.equal(untouched[0]?.last_price, 28.2);
assert.deepEqual(mixed.map((item) => item.symbol), original);

const byName = sortCorrectionRows(mixed, { column: "company", by: "name", direction: "asc" });
assert.deepEqual(
  byName.map((item) => correctionCompanyName(item)),
  byName.map((item) => correctionCompanyName(item)).slice().sort((left, right) => left.localeCompare(right, "ar")),
);
const byNameDesc = sortCorrectionRows(mixed, { column: "company", by: "name", direction: "desc" });
assert.deepEqual(
  byNameDesc.map((item) => correctionCompanyName(item)),
  byName.map((item) => correctionCompanyName(item)).slice().reverse(),
);

const byTicker = sortCorrectionRows(mixed, { column: "company", by: "ticker", direction: "asc" });
assert.deepEqual(byTicker.map((item) => item.symbol), ["1120", "2010", "2222", "7010"]);
const byTickerDesc = sortCorrectionRows(mixed, { column: "company", by: "ticker", direction: "desc" });
assert.deepEqual(byTickerDesc.map((item) => item.symbol), ["7010", "2222", "2010", "1120"]);

const highest = sortCorrectionRows(mixed, { column: "price", direction: "desc" });
assert.deepEqual(highest.map((item) => item.last_price), [61.55, 40, 28.2, 9]);
const lowest = sortCorrectionRows([...mixed, row("4030", "approach", null, "البحري")], { column: "price", direction: "asc" });
assert.deepEqual(lowest.map((item) => item.symbol).slice(0, 4), ["2010", "2222", "7010", "1120"]);
assert.equal(lowest.at(-1)?.symbol, "4030");
assert.equal(highest.find((item) => item.symbol === "1120")?.last_price, 61.55);

const grouped = sortCorrectionRows(mixed, { column: "alert", mode: "group" });
assert.deepEqual(grouped.map((item) => item.signal_kind), ["approach", "approach", "rebound", "rebound"]);
const alertAsc = sortCorrectionRows(mixed, { column: "alert", mode: "asc" });
assert.deepEqual(
  alertAsc.map((item) => item.signal_kind),
  [...alertAsc.map((item) => item.signal_kind)].sort((left, right) =>
    correctionAlertLabel(left).localeCompare(correctionAlertLabel(right), "ar"),
  ),
);
const alertDesc = sortCorrectionRows(mixed, { column: "alert", mode: "desc" });
assert.deepEqual(
  alertDesc.map((item) => correctionAlertLabel(item.signal_kind)),
  [...alertAsc.map((item) => correctionAlertLabel(item.signal_kind))].reverse(),
);

const onlyEnding = sortCorrectionRows(
  mixed.filter((item) => item.signal_kind === "rebound"),
  { column: "price", direction: "desc" },
);
assert.deepEqual(onlyEnding.map((item) => item.symbol), ["2222", "2010"]);
assert.deepEqual(onlyEnding.map((item) => item.signal_kind), ["rebound", "rebound"]);

assert.equal(parseCorrectionRow({ symbol: "1010", signal_kind: "approach", name: "بنك الرياض", last_price: 20 }), null);
assert.equal(parseCorrectionRow({ symbol: "1120", signal_kind: "approach", name: "صكوك الراجحي", last_price: 20 }), null);
assert.equal(isBlockedSymbol("5274"), true);

console.log("correction sort ok");
