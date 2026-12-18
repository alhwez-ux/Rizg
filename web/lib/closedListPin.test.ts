import assert from "node:assert/strict";

import { closedSessionDay, hasClosedPin, holdClosedRows, resetClosedPins } from "./closedListPin";

resetClosedPins();

const day = "2026-12-17";
const first = [
  { symbol: "7020", name: "موبايلي" },
  { symbol: "1120", name: "الراجحي" },
  { symbol: "2222", name: "أرامكو" },
  { symbol: "1211", name: "معادن" },
];
const flickered = first.filter((row) => row.symbol !== "7020");

const pinned = holdClosedRows("close-recommendations", first, { closed: true, day });
assert.equal(pinned.length, 4);
assert.equal(hasClosedPin("close-recommendations", day), true);

const held = holdClosedRows("close-recommendations", flickered, { closed: true, day });
assert.deepEqual(held.map((row) => row.symbol), ["7020", "1120", "2222", "1211"]);

const stillHeld = holdClosedRows("close-recommendations", first, { closed: true, day });
assert.equal(stillHeld.length, 4);

const emptyTick = holdClosedRows("close-recommendations", [], { closed: true, day });
assert.equal(emptyTick.length, 4);

const corrected = holdClosedRows(
  "close-recommendations",
  [
    { symbol: "1325", name: "حديد وطني", close_price: 2.95, change_percent: 0 },
    { symbol: "1120", name: "الراجحي", close_price: 58.85, change_percent: 0.86 },
  ],
  { closed: true, day },
);
assert.deepEqual(
  corrected.map((row) => row.symbol),
  ["7020", "1120", "2222", "1211"],
);
assert.equal(corrected.find((row) => row.symbol === "1120")?.close_price, 58.85);
assert.equal(corrected.find((row) => row.symbol === "7020")?.close_price, undefined);

const rescanned = holdClosedRows("close-recommendations", flickered, { closed: true, day, force: true });
assert.deepEqual(rescanned.map((row) => row.symbol), ["1120", "2222", "1211"]);

const pure = holdClosedRows("reversal", first.slice(0, 2), { closed: true, day, filter: "pure" });
const all = holdClosedRows("reversal", first, { closed: true, day, filter: "all" });
assert.equal(pure.length, 2);
assert.equal(all.length, 4);
assert.equal(holdClosedRows("reversal", flickered, { closed: true, day, filter: "all" }).length, 4);

holdClosedRows("bos", first, { closed: true, day });
const live = holdClosedRows("bos", flickered, { closed: false, day });
assert.equal(live.length, 3);
assert.equal(hasClosedPin("bos", day), false);

const nextDay = holdClosedRows("hunt", [{ symbol: "4030", name: "البحري" }], { closed: true, day: "2026-12-18" });
assert.equal(nextDay[0]?.symbol, "4030");
assert.equal(holdClosedRows("hunt", first, { closed: true, day: "2026-12-18" })[0]?.symbol, "4030");

assert.equal(closedSessionDay(new Date("2026-12-17T20:00:00Z")), "2026-12-17");

console.log("closed list pin ok");
