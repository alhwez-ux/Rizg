import assert from "node:assert/strict";

import { buildRollingConsensus } from "./analystBook";

const payload = buildRollingConsensus(false, "2026-12-03", { "1120": 61.65, "1150": 21.43 }, 5);
const rajhi = payload.data.find((row) => row.symbol === "1120");
const inma = payload.data.find((row) => row.symbol === "1150");

assert.ok(rajhi);
assert.equal(rajhi.last_price, 61.65);
assert.equal(rajhi.entry_price, "61.65");
assert.equal(rajhi.entry_low, "61.65");
assert.ok(Number(rajhi.target_price) > 61.65);
assert.ok(Number(rajhi.stop_loss) < 61.65);
assert.notEqual(rajhi.entry_price, "86.40");

assert.ok(inma);
assert.equal(inma.last_price, 21.43);
assert.equal(inma.entry_price, "21.43");
assert.ok(Number(inma.target_price) > 21.43);
assert.ok(Number(inma.stop_loss) < 21.43);
assert.notEqual(inma.entry_price, "27.20");

const pure = buildRollingConsensus(true, "2026-12-03", { "1120": 61.65, "1150": 21.43, "2222": 26.98, "1010": 20, "7010": 42 }, 5);
assert.ok(pure.data.some((row) => row.symbol === "7010"));
assert.ok(pure.data.every((row) => row.symbol !== "1120" && row.symbol !== "2222" && row.symbol !== "1010"));
assert.ok(payload.data.every((row) => row.published_on >= "2026-11-29" && row.published_on <= "2026-12-03"));
assert.equal(payload.data.some((row) => row.symbol === "1010" || row.symbol === "2010" || row.symbol === "4190"), false);

const expiredWindow = buildRollingConsensus(false, "2026-12-08", { "1120": 61.65, "1150": 21.43 }, 5);
assert.equal(expiredWindow.data.some((row) => row.symbol === "1120" || row.symbol === "1150"), false);
