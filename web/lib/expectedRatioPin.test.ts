import assert from "node:assert/strict";

import type { ExpectedRatioRow } from "./expectedRatios";
import {
  adoptExpectedPin,
  nextTradingDate,
  pinStillHeld,
  ratioAchieved,
  verificationPrices,
  verificationFinal,
  verificationStatus,
  verificationWindowOpen,
  withVerification,
  type ExpectedRatioPin,
} from "./expectedRatioPin";

function atRiyadh(iso: string, hours: number, minutes: number): Date {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  return new Date(Date.UTC(year, month - 1, day, hours - 3, minutes, 0));
}

function row(patch: Partial<ExpectedRatioRow> & Pick<ExpectedRatioRow, "symbol">): ExpectedRatioRow {
  return {
    name: patch.symbol,
    confidence: 80,
    expectedLow: 2,
    expectedHigh: 4,
    expectedLabel: "+2.0% إلى +4.0%",
    triggerPrice: "10.20",
    reason: "",
    closePrice: 10,
    sessionDate: "2026-12-14",
    shariahStatus: null,
    shariahLabel: "",
    origin: "prior_close",
    badge: "مرشح إغلاق سابق",
    reboundBadge: "",
    previousClose: null,
    changePercent: null,
    ...patch,
  };
}

const monday = row({ symbol: "2222", name: "أرامكو", closePrice: 25.7, triggerPrice: "26.10", expectedLow: 2.4 });
const blocked = row({ symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول" });
const sukuk = row({ symbol: "1113", name: "صكوك الراجحي" });

assert.equal(nextTradingDate("2026-12-14"), "2026-12-15");
assert.equal(nextTradingDate("2026-12-17"), "2026-12-20");
assert.equal(pinStillHeld("2026-12-14", atRiyadh("2026-12-15", 10, 47)), true);
assert.equal(pinStillHeld("2026-12-14", atRiyadh("2026-12-15", 14, 59)), true);
assert.equal(pinStillHeld("2026-12-14", atRiyadh("2026-12-15", 15, 0)), true);
assert.equal(pinStillHeld("2026-12-14", atRiyadh("2026-12-15", 15, 29)), true);
assert.equal(pinStillHeld("2026-12-14", atRiyadh("2026-12-15", 15, 30)), false);
assert.equal(pinStillHeld("2026-12-17", atRiyadh("2026-12-19", 12, 0)), true);
assert.equal(pinStillHeld("2026-12-17", atRiyadh("2026-12-20", 15, 29)), true);
assert.equal(pinStillHeld("2026-12-17", atRiyadh("2026-12-20", 15, 30)), false);

const pinned: ExpectedRatioPin = { sessionDate: "2026-12-14", rows: [monday], verified: [] };
const drifted = adoptExpectedPin(
  pinned,
  { sessionDate: "2026-12-14", rows: [row({ symbol: "1120", closePrice: 65, triggerPrice: "66.40" })] },
  atRiyadh("2026-12-15", 10, 47),
);
assert.equal(drifted?.rows[0]?.symbol, "2222");

const stillPinnedAtThree = adoptExpectedPin(
  pinned,
  { sessionDate: "2026-12-15", rows: [row({ symbol: "1120", sessionDate: "2026-12-15" })] },
  atRiyadh("2026-12-15", 15, 0),
);
assert.equal(stillPinnedAtThree?.rows[0]?.symbol, "2222");

const rolled = adoptExpectedPin(
  pinned,
  { sessionDate: "2026-12-15", rows: [row({ symbol: "1120", sessionDate: "2026-12-15" })] },
  atRiyadh("2026-12-15", 15, 30),
);
assert.deepEqual(rolled?.rows.map((item) => item.symbol), ["1120"]);
assert.deepEqual(rolled?.verified, []);

const waiting = adoptExpectedPin(pinned, { sessionDate: "2026-12-14", rows: [monday] }, atRiyadh("2026-12-15", 15, 31));
assert.equal(waiting?.rows[0]?.symbol, "2222");

const captured = adoptExpectedPin(
  null,
  { sessionDate: "2026-12-14", rows: [monday, blocked, sukuk] },
  atRiyadh("2026-12-14", 16, 0),
);
assert.deepEqual(captured?.rows.map((item) => item.symbol), ["2222"]);

assert.equal(ratioAchieved(monday, 26.09), false);
assert.equal(ratioAchieved(monday, 26.1), true);
assert.equal(ratioAchieved(row({ symbol: "4147", closePrice: 10, triggerPrice: "10.80", expectedLow: 1.5 }), 10.15), true);
assert.equal(ratioAchieved(monday, 25.7), false);

assert.equal(verificationWindowOpen("2026-12-14", atRiyadh("2026-12-14", 16, 5)), false);
assert.equal(verificationWindowOpen("2026-12-14", atRiyadh("2026-12-15", 11, 0)), true);
assert.equal(verificationWindowOpen("2026-12-14", atRiyadh("2026-12-15", 14, 59)), true);
assert.equal(verificationWindowOpen("2026-12-14", atRiyadh("2026-12-15", 15, 0)), true);
assert.equal(verificationWindowOpen("2026-12-14", atRiyadh("2026-12-15", 15, 10)), true);
assert.equal(verificationWindowOpen("2026-12-14", atRiyadh("2026-12-15", 15, 30)), false);
assert.equal(verificationFinal("2026-12-14", atRiyadh("2026-12-15", 15, 29)), false);
assert.equal(verificationFinal("2026-12-14", atRiyadh("2026-12-15", 15, 30)), true);

const prices = verificationPrices({
  data: [
    { symbol: "2222", last_price: 26.4, session_high: 26.8, quote_mode: "live", live: true },
    { symbol: "1120", last_price: 70, session_high: 80, quote_mode: "last_close" },
  ],
});
assert.equal(prices.get("2222"), 26.8);
assert.equal(prices.has("1120"), false);

const hit = withVerification(pinned, prices, atRiyadh("2026-12-15", 11, 0));
assert.deepEqual(hit.verified, ["2222"]);
const kept = withVerification(hit, new Map([["2222", 25]]), atRiyadh("2026-12-15", 14, 0));
assert.deepEqual(kept.verified, ["2222"]);
const sameEvening = withVerification(pinned, prices, atRiyadh("2026-12-14", 16, 5));
assert.equal(sameEvening, pinned);
const atClose = withVerification(pinned, prices, atRiyadh("2026-12-15", 15, 30));
assert.equal(atClose, pinned);
assert.equal(hit.peaks?.["2222"], 26.8);
assert.equal(kept.peaks?.["2222"], 26.8);

const live = { started: true, final: false };
const closed = { started: true, final: true };
assert.equal(verificationStatus(monday, 26.1, live), "hit");
assert.equal(verificationStatus(monday, 25.95, live), "partial");
assert.equal(verificationStatus(monday, 25.8, live), "pending");
assert.equal(verificationStatus(monday, 25.8, closed), "miss");
assert.equal(verificationStatus(monday, null, closed), "miss");
assert.equal(verificationStatus(monday, 26.5, { started: false, final: false }), "hit");
assert.equal(verificationStatus(monday, 25.95, { started: false, final: false }), "pending");
assert.equal(verificationStatus(monday, 25, { ...closed, hit: true }), "hit");

console.log("expected ratio pin ok");
