import assert from "node:assert/strict";

import { GUIDANCE_CAUTIOUS_ENTRY, GUIDANCE_FULL_EXIT, GUIDANCE_WATCH } from "./followedGuidance";
import {
  admitDiscover,
  DISCOVER_SLOT_MARKS,
  discoverActiveSlot,
  discoverCloseCapture,
  discoverCompanyLabel,
  discoverFlowSize,
  orderDiscoverPinsByFlowSize,
  discoverScanMatchesDay,
  discoverSessionDay,
  discoverSessionLive,
  discoverSlotIndicator,
  discoverStorageKey,
  pinDiscover,
  pinsFromPreopen,
  pinsFromScreener,
  readDiscoverBook,
  riyadhDay,
  type DiscoverBook,
} from "./marketDiscover";
import type { PreOpenRow } from "./preopen";
import type { ScreenerRow } from "./screener";

function preopen(patch: Partial<PreOpenRow> & Pick<PreOpenRow, "symbol" | "signal_kind" | "score">): PreOpenRow {
  return {
    name: patch.symbol,
    sector: "",
    expected_open: 10,
    prev_close: 10,
    open_variation_pct: 0.4,
    buy_volume: 0,
    sell_volume: 0,
    book_imbalance: null,
    buy_share: null,
    block_trades: 0,
    last_block_value: null,
    large_block_side: null,
    signal: "",
    liquidity_state: "توازن",
    ...patch,
  };
}

function screener(patch: Partial<ScreenerRow> & Pick<ScreenerRow, "symbol">): ScreenerRow {
  return {
    name: patch.symbol,
    price: 10,
    change_percent: 1,
    volume: 100,
    value: 1000,
    inflow: 0,
    outflow: 0,
    net_flow: 0,
    buy_volume: 0,
    sell_volume: 0,
    buy_ratio: null,
    sell_ratio: null,
    volume_surge: null,
    score: 0,
    entry_signal: false,
    exit_signal: false,
    recommendation: null,
    unexpected: false,
    flow_verified: true,
    tracked: false,
    vwap: null,
    atr: null,
    bid: null,
    ask: null,
    book_pressure: null,
    suggested_entry: null,
    suggested_exit: null,
    target_price: null,
    stop_loss: null,
    reasons: [],
    sources: [],
    updated_at: null,
    ...patch,
  };
}

const tuesdayOpen = new Date("2026-12-08T07:10:00.000Z");
const tuesdayLate = new Date("2026-12-08T08:00:00.000Z");
const tuesdayClose = new Date("2026-12-08T12:40:00.000Z");

assert.equal(riyadhDay(tuesdayOpen), "2026-12-08");
assert.equal(DISCOVER_SLOT_MARKS[0], "09:30");
assert.equal(DISCOVER_SLOT_MARKS[DISCOVER_SLOT_MARKS.length - 1], "15:30");
assert.equal(DISCOVER_SLOT_MARKS.length, 13);
assert.equal(DISCOVER_SLOT_MARKS.includes("11:30"), true);
assert.equal(DISCOVER_SLOT_MARKS.includes("09:00"), false);
assert.equal(discoverActiveSlot(new Date("2026-12-08T06:40:00.000Z")), "09:30");
assert.equal(discoverActiveSlot(tuesdayOpen), "10:00");
assert.equal(discoverActiveSlot(tuesdayLate), "11:00");
assert.equal(discoverActiveSlot(new Date("2026-12-08T12:20:00.000Z")), "15:00");
assert.equal(discoverActiveSlot(new Date("2026-12-08T12:30:00.000Z")), "15:30");
assert.equal(discoverActiveSlot(new Date("2026-12-08T12:31:00.000Z")), null);
assert.equal(discoverActiveSlot(new Date("2026-12-08T06:00:00.000Z")), null);
assert.equal(discoverActiveSlot(new Date("2026-12-11T07:00:00.000Z")), null);
assert.equal(discoverSessionLive(tuesdayLate), true);
assert.equal(discoverSessionLive(tuesdayClose), true);
const at1342 = discoverSlotIndicator(new Date("2026-12-08T10:42:00.000Z"));
assert.equal(at1342.lastSlot, "13:30");
assert.equal(at1342.nextSlot, "14:00");
assert.equal(at1342.pinned, false);
const atClose = discoverSlotIndicator(tuesdayClose);
assert.equal(atClose.lastSlot, "15:30");
assert.equal(atClose.nextSlot, null);
assert.equal(atClose.pinned, true);
const beforeOpen = discoverSlotIndicator(new Date("2026-12-08T06:00:00.000Z"));
assert.equal(beforeOpen.lastSlot, null);
assert.equal(beforeOpen.nextSlot, "09:30");
assert.equal(beforeOpen.pinned, false);
const friday = discoverSlotIndicator(new Date("2026-12-11T07:00:00.000Z"));
assert.equal(friday.pinned, true);
assert.equal(friday.lastSlot, "15:30");
assert.equal(discoverSessionDay(new Date("2026-12-11T07:00:00.000Z")), "2026-12-10");
assert.equal(discoverSessionDay(new Date("2026-12-12T12:00:00.000Z")), "2026-12-10");
assert.equal(discoverSessionDay(new Date("2026-12-13T05:00:00.000Z")), "2026-12-13");
assert.equal(discoverStorageKey("2026-12-08", "10:30"), "rizg-market-discover:2026-12-08:10:30");
assert.equal(discoverCompanyLabel("1325", "1325"), "حديد وطني");
assert.equal(discoverCompanyLabel("2222", "2222"), "أرامكو");
assert.equal(discoverCompanyLabel("1120", "1120"), "الراجحي");
assert.equal(discoverCompanyLabel("9999", "9999"), "");

const captured = pinsFromPreopen(
  [
    preopen({ symbol: "2222", name: "أرامكو السعودية", signal_kind: "accumulation", score: 0.4, buy_volume: 500, sell_volume: 100 }),
    preopen({ symbol: "1120", name: "الراجحي", signal_kind: "accumulation", score: 0.2, buy_volume: 900, sell_volume: 100 }),
    preopen({ symbol: "2010", signal_kind: "balanced", score: 0.01, buy_volume: 10, sell_volume: 10 }),
    preopen({ symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", signal_kind: "accumulation", score: 0.9, buy_volume: 9999 }),
    preopen({ symbol: "4280", name: "صندوق البلاد", signal_kind: "distribution", score: -0.5, sell_volume: 800 }),
    preopen({ symbol: "1211", name: "معادن", signal_kind: "distribution", score: -0.3, sell_volume: 400, buy_volume: 50, open_variation_pct: -1.2 }),
    preopen({ symbol: "1301", name: "أسلاك صكوك", signal_kind: "accumulation", score: 0.8, buy_volume: 700 }),
  ],
  "all",
);
assert.deepEqual(
  captured.buys.map((row) => row.symbol),
  ["1120", "2222"],
);
assert.deepEqual(
  captured.sells.map((row) => row.symbol),
  ["1211"],
);
assert.equal(captured.buys[0]?.guidance, GUIDANCE_CAUTIOUS_ENTRY);
assert.ok(captured.sells[0]?.guidance === GUIDANCE_FULL_EXIT || captured.sells[0]?.guidance === GUIDANCE_WATCH || captured.sells[0]?.guidance === "خروج حذر");

const flow = pinsFromScreener(
  [
    screener({ symbol: "1120", name: "الراجحي", entry_signal: true, net_flow: 2_000_000, buy_volume: 2000, change_percent: 1.1, price: 90, vwap: 88 }),
    screener({ symbol: "2222", exit_signal: true, net_flow: -800_000, sell_volume: 900, change_percent: -1, price: 25, vwap: 27 }),
    screener({ symbol: "2010", entry_signal: true, exit_signal: true, net_flow: 50 }),
    screener({ symbol: "1830", name: "صندوق الراجحي", entry_signal: true, net_flow: 9_000_000, buy_volume: 1 }),
  ],
  "all",
);
assert.equal(flow.buys[0]?.symbol, "1120");
assert.equal(flow.sells[0]?.symbol, "2222");
const byLiquidity = pinsFromScreener(
  [
    screener({ symbol: "1120", entry_signal: true, net_flow: 9_000_000, buy_volume: 100, inflow: 100 }),
    screener({ symbol: "2222", name: "أرامكو", entry_signal: true, net_flow: 50, buy_volume: 10, inflow: 4_000_000 }),
    screener({ symbol: "1211", exit_signal: true, net_flow: -20, sell_volume: 10, outflow: 3_000_000 }),
    screener({ symbol: "2010", exit_signal: true, net_flow: -8_000_000, sell_volume: 900, outflow: 400 }),
  ],
  "all",
);
assert.deepEqual(byLiquidity.buys.map((row) => row.symbol), ["2222", "1120"]);
assert.deepEqual(byLiquidity.sells.map((row) => row.symbol), ["1211", "2010"]);
const byBook = pinsFromPreopen(
  [
    preopen({ symbol: "2222", signal_kind: "accumulation", score: 4, buy_volume: 80, sell_volume: 10 }),
    preopen({ symbol: "1120", signal_kind: "accumulation", score: 0.2, buy_volume: 1_500, sell_volume: 20 }),
    preopen({ symbol: "1211", signal_kind: "distribution", score: -0.2, sell_volume: 2_000, buy_volume: 30 }),
    preopen({ symbol: "2010", signal_kind: "distribution", score: -3, sell_volume: 120, buy_volume: 10 }),
  ],
  "all",
);
assert.deepEqual(byBook.buys.map((row) => row.symbol), ["1120", "2222"]);
assert.deepEqual(byBook.sells.map((row) => row.symbol), ["1211", "2010"]);
assert.equal(flow.buys.some((row) => row.name.includes("صندوق")), false);
const movers = pinsFromScreener(
  [
    screener({ symbol: "2222", name: "أرامكو السعودية", inflow: 5_000_000, outflow: 100, net_flow: 4_900_000, change_percent: 1, price: 25 }),
    screener({ symbol: "1120", name: "الراجحي", inflow: 500, outflow: 40, net_flow: 460, change_percent: 0.4, price: 90 }),
    screener({ symbol: "1211", name: "معادن", inflow: 10, outflow: 3_000_000, net_flow: -2_000_000, change_percent: -1, price: 40 }),
    screener({ symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", inflow: 9_000_000, outflow: 1, net_flow: 9_000_000 }),
    screener({ symbol: "1301", name: "أسلاك صكوك", inflow: 8_000_000, outflow: 1, net_flow: 8_000_000 }),
    screener({ symbol: "1010", name: "الرياض", inflow: 7_000_000, outflow: 1, net_flow: 7_000_000 }),
    screener({ symbol: "1113", name: "1113", inflow: 9_000_000, outflow: 0, net_flow: 9_000_000 }),
    screener({ symbol: "9999", name: "9999", inflow: 6_000_000, outflow: 0, net_flow: 6_000_000 }),
  ],
  "all",
);
assert.deepEqual(movers.buys.map((row) => row.symbol), ["2222", "1120"]);
assert.deepEqual(movers.sells.map((row) => row.symbol), ["1211"]);
const sessionBook = pinsFromScreener(
  [
    screener({ symbol: "1325", name: "1325", inflow: 4_548_698, outflow: 0, net_flow: 4_548_698, value: 9_000_000, change_percent: 9.9, price: 3.2 }),
    screener({ symbol: "2222", name: "أرامكو السعودية", value: 103_000_000, change_percent: -0.9, price: 25 }),
    screener({ symbol: "7010", name: "اس تي سي", value: 40_000_000, change_percent: 0.4, price: 40 }),
    screener({ symbol: "1120", name: "الراجحي", value: 80_000_000, change_percent: -0.2, price: 90 }),
    screener({ symbol: "2280", name: "المراعي", value: 12_000_000, change_percent: 0, price: 50 }),
    screener({ symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", value: 50_000_000, change_percent: 1.2, price: 10 }),
    screener({ symbol: "1113", name: "صكوك الراجحي", value: 30_000_000, change_percent: -1, price: 100 }),
  ],
  "all",
);
assert.deepEqual(sessionBook.buys.map((row) => row.symbol), ["7010", "1325"]);
assert.deepEqual(sessionBook.sells.map((row) => row.symbol), ["2222", "1120"]);
assert.equal(sessionBook.buys[1]?.strength, 4_548_698);
assert.equal(discoverFlowSize(sessionBook.buys[0]?.strength ?? 0), "سيولة كبيرة");
assert.equal(discoverFlowSize(sessionBook.buys[1]?.strength ?? 0), "سيولة متوسطة");
assert.equal(discoverFlowSize(999_999), "سيولة قليلة");
assert.equal(discoverFlowSize(1_000_000), "سيولة متوسطة");
assert.equal(discoverFlowSize(10_000_000), "سيولة كبيرة");
const sized = [
  { symbol: "2222", name: "أرامكو", guidance: "مراقبة" as const, strength: 40_000_000 },
  { symbol: "1120", name: "الراجحي", guidance: "مراقبة" as const, strength: 4_000_000 },
  { symbol: "1211", name: "معادن", guidance: "مراقبة" as const, strength: 500_000 },
  { symbol: "7010", name: "اس تي سي", guidance: "مراقبة" as const, strength: 12_000_000 },
];
assert.deepEqual(orderDiscoverPinsByFlowSize(sized, null).map((row) => row.symbol), ["2222", "1120", "1211", "7010"]);
assert.deepEqual(orderDiscoverPinsByFlowSize(sized, "desc").map((row) => row.symbol), ["2222", "7010", "1120", "1211"]);
assert.deepEqual(orderDiscoverPinsByFlowSize(sized, "asc").map((row) => row.symbol), ["1211", "1120", "2222", "7010"]);
const partialTape = pinsFromScreener(
  [screener({ symbol: "2222", name: "أرامكو السعودية", inflow: 20_000_000, outflow: 0, value: 2_400_000_000, change_percent: 1.2, price: 26 })],
  "all",
);
assert.equal(partialTape.buys[0]?.strength, 2_400_000_000);
assert.equal(discoverCloseCapture(null), false);
assert.equal(discoverCloseCapture(JSON.stringify({ capture: "session" })), true);
assert.equal(discoverCloseCapture(JSON.stringify({ settled: true })), false);
assert.equal(/^\d{4}$/.test(movers.buys[0]?.name ?? ""), false);
assert.ok(movers.buys[0]?.guidance);
assert.ok(movers.sells[0]?.guidance);

const day = "2026-12-08";
const pinned = pinDiscover(null, day, captured, true, true);
const afterClose = pinDiscover(pinned, day, { buys: [], sells: [] }, false, discoverSessionLive(tuesdayClose));
assert.deepEqual(afterClose.buys.map((row) => row.symbol), ["1120", "2222"]);
const later = pinDiscover(pinned, day, { buys: [], sells: [] }, false, true);
assert.deepEqual(later.buys.map((row) => row.symbol), ["1120", "2222"]);
const flipped = pinDiscover(later, day, { buys: [], sells: [captured.buys[1]!] }, true, true);
assert.equal(flipped.buys.some((row) => row.symbol === "2222"), false);
assert.equal(flipped.sells.some((row) => row.symbol === "2222"), true);
const closed = pinDiscover(flipped, day, captured, true, false);
assert.equal(closed.buys.length, 0);

const stored: DiscoverBook = pinned;
const restored = readDiscoverBook(JSON.stringify(stored), day, true);
const tickerName = readDiscoverBook(
  JSON.stringify({ day, buys: [{ symbol: "1325", name: "1325", guidance: "مراقبة", strength: 4 }], sells: [] }),
  day,
  true,
);
assert.equal(tickerName.buys[0]?.name, "حديد وطني");
const storedSukuk = readDiscoverBook(
  JSON.stringify({
    day,
    buys: [
      { symbol: "1113", name: "1113", guidance: "مراقبة", strength: 9 },
      { symbol: "2222", name: "أرامكو", guidance: "مراقبة", strength: 1 },
      { symbol: "9999", name: "9999", guidance: "مراقبة", strength: 3 },
    ],
    sells: [],
  }),
  day,
  true,
);
assert.deepEqual(storedSukuk.buys.map((row) => row.symbol), ["2222"]);
assert.equal(discoverCompanyLabel("1325", tickerName.buys[0]?.name ?? ""), "حديد وطني");
assert.equal(restored.buys[0]?.symbol, "1120");
assert.equal(readDiscoverBook(JSON.stringify(stored), day, false).buys.length, 0);
assert.equal(readDiscoverBook(JSON.stringify(stored), "2026-12-09", true).buys.length, 0);
assert.equal(discoverScanMatchesDay("2026-12-08T06:40:00.000Z", "2026-12-08"), true);
assert.equal(discoverScanMatchesDay("2026-12-07T06:40:00.000Z", "2026-12-08"), false);
assert.equal(discoverScanMatchesDay("", "2026-12-08"), false);
const yesterdayBook: DiscoverBook = {
  day: "2026-12-08",
  buys: [{ symbol: "4001", name: "أمس", guidance: "مراقبة", strength: 9 }],
  sells: [],
};
const freshDay = pinDiscover(yesterdayBook, "2026-12-09", captured, true, true);
assert.equal(freshDay.day, "2026-12-09");
assert.equal(freshDay.buys.some((row) => row.symbol === "4001"), false);
assert.deepEqual(freshDay.buys.map((row) => row.symbol), ["1120", "2222"]);
assert.equal(pinDiscover(yesterdayBook, "2026-12-09", { buys: [], sells: [] }, false, true).buys.length, 0);
const kept = admitDiscover(flipped, day, captured, true);
assert.equal(kept.buys.some((row) => row.symbol === "2222"), false);
assert.equal(kept.sells.some((row) => row.symbol === "2222"), true);

console.log("market discover ok");
