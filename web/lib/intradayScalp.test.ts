import assert from "node:assert/strict";

import { alignScalpRow, holdScalpLevels, parseIntradayScalps, type IntradayScalpRow } from "./intradayScalp";

const parsed = parseIntradayScalps({
  success: true,
  session_phase: "open",
  session_label: "جلسة تداول",
  hint: "مضاربة",
  scanned_at: "2026-12-01T11:30:00+03:00",
  data: [
    {
      symbol: "1010",
      name: "بنك الرياض",
      score: 99,
      range_pct: 3.2,
      wave_count: 4,
      up_waves: 2,
      down_waves: 2,
      stage: "active",
      stage_label: "موجات نشطة",
      entry: 28,
      target: 28.4,
      stop: 27.6,
      last_price: 28,
      shariah_status: "PROHIBITED",
    },
    {
      symbol: "1120",
      name: "الراجحي",
      score: 81,
      range_pct: 2.1,
      rvol: 1.8,
      wave_count: 2,
      up_waves: 1,
      down_waves: 1,
      stage: "active",
      stage_label: "موجات نشطة",
      entry: 60.2,
      target: 61.16,
      stop: 59.46,
      last_price: 60.2,
      shariah_status: "PURE",
    },
  ],
});

assert.equal(parsed.data.length, 1);
assert.equal(parsed.data[0].symbol, "1120");
assert.equal(parsed.data[0].stageLabel, "موجات نشطة");
assert.equal(parsed.data[0].waveCount, 2);

const moved = alignScalpRow(parsed.data[0], 60.5);
assert.equal(moved.entry, 60.5);
assert.equal(Number(moved.target.toFixed(2)), 61.46);
assert.equal(Number(moved.stop.toFixed(2)), 59.76);
assert.equal(moved.waveCount, 2);

const unchanged = alignScalpRow(parsed.data[0], null);
assert.equal(unchanged.entry, 60.2);

function scalp(patch: Partial<IntradayScalpRow> & Pick<IntradayScalpRow, "symbol" | "rangePct">): IntradayScalpRow {
  return {
    name: patch.symbol,
    sector: "",
    lastPrice: 10,
    score: 70,
    rvol: 1,
    waveCount: 2,
    upWaves: 1,
    downWaves: 1,
    stage: "active",
    stageLabel: "موجات نشطة",
    entry: 10,
    target: 10.4,
    stop: 9.7,
    shariahStatus: "PURE",
    ...patch,
  };
}

const ranked = holdScalpLevels(new Map(), [
  scalp({ symbol: "2280", rangePct: 1.2, score: 90, entry: 40, target: 40.8, stop: 39.4 }),
  scalp({ symbol: "4337", name: "العزيزية ريت", rangePct: 4.95, score: 64, entry: 8.5, target: 8.8, stop: 8.2 }),
]);
assert.deepEqual(ranked.rows.map((row) => row.symbol), ["4337", "2280"]);

const drifted = holdScalpLevels(
  ranked.locks,
  [scalp({ symbol: "4337", name: "العزيزية ريت", rangePct: 4.95, score: 64, lastPrice: 8.62, entry: 8.62, target: 8.93, stop: 8.31 })],
  new Map([["4337", 8.62]]),
);
assert.equal(drifted.rows[0].entry, 8.5);
assert.equal(drifted.rows[0].target, 8.8);
assert.equal(drifted.rows[0].stop, 8.2);
assert.equal(drifted.rows[0].lastPrice, 8.62);

const stopped = holdScalpLevels(drifted.locks, [scalp({ symbol: "4337", rangePct: 4.95, entry: 8.5, target: 8.8, stop: 8.2 })], new Map([["4337", 8.1]]));
assert.equal(stopped.locks.get("4337")?.invalidated, true);
assert.equal(stopped.rows[0].entry, 8.5);
const relocked = holdScalpLevels(
  stopped.locks,
  [scalp({ symbol: "4337", rangePct: 5.1, entry: 8.05, target: 8.4, stop: 7.8 })],
  new Map([["4337", 8.05]]),
);
assert.equal(relocked.rows[0].entry, 8.05);
assert.equal(relocked.rows[0].stop, 7.8);
assert.equal(relocked.locks.get("4337")?.invalidated, false);

const nextWave = holdScalpLevels(
  relocked.locks,
  [scalp({ symbol: "4337", rangePct: 5.4, waveCount: 3, upWaves: 2, downWaves: 1, entry: 8.3, target: 8.7, stop: 8.0 })],
  new Map([["4337", 8.3]]),
);
assert.equal(nextWave.rows[0].entry, 8.3);
assert.equal(nextWave.rows[0].target, 8.7);

const blocked = parseIntradayScalps({
  data: [
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", score: 90, entry: 1, target: 2, stop: 0.5, range_pct: 9 },
    { symbol: "1113", name: "صكوك الراجحي", score: 90, entry: 1, target: 2, stop: 0.5, range_pct: 9 },
  ],
});
assert.equal(blocked.data.length, 0);
