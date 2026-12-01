import assert from "node:assert/strict";

import { alignScalpRow, parseIntradayScalps } from "./intradayScalp";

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
