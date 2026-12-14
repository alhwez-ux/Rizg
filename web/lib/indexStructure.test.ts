import assert from "node:assert/strict";

import { holdIndexStructure, indexQuoteStale, indexStructureReading } from "./indexStructure";

const down = indexStructureReading({ live: 10050, change: -40, support: 10000, resistance: 10200, state: "continue_down" });
assert.equal(down?.side, "down");
assert.equal(down?.note, "profit");
assert.equal(down?.level, 10000);
assert.equal(down?.points, 50);

const broken = indexStructureReading({ live: 9900, change: -80, support: 10000, resistance: 10200, state: "continue_down" });
assert.equal(broken?.note, "correction");
assert.equal(broken?.points, 100);

const confirmed = indexStructureReading({ live: 10050, change: -20, support: 10000, resistance: 10200, state: "confirmed" });
assert.equal(confirmed?.side, "down");
assert.equal(confirmed?.note, "correction");

const up = indexStructureReading({ live: 10050, change: 30, support: 9900, resistance: 10100, state: "continue_up" });
assert.equal(up?.side, "up");
assert.equal(up?.note, "room");
assert.equal(up?.points, 50);

const through = indexStructureReading({ live: 10120, change: 40, support: 9900, resistance: 10100, state: "continue_up" });
assert.equal(through?.note, "breakout");
assert.equal(through?.points, 20);

assert.equal(indexStructureReading({ live: 10000, change: 0, support: 9900, resistance: 10100 }), null);
assert.equal(indexStructureReading({ live: 9900, change: -10, support: null, resistance: 10100 }), null);

const first = holdIndexStructure(null, null, 0, down);
assert.equal(first.published?.note, "profit");
const once = holdIndexStructure(first.published, first.pendingKey, first.votes, broken);
assert.equal(once.published?.note, "profit");
assert.equal(once.votes, 1);
const twice = holdIndexStructure(once.published, once.pendingKey, once.votes, broken);
assert.equal(twice.published?.note, "correction");

const open = new Date("2026-12-14T09:00:00Z");
assert.equal(indexQuoteStale("2026-12-14T08:00:00Z", open), true);
assert.equal(indexQuoteStale("2026-12-14T08:50:00Z", open), false);
const closed = new Date("2026-12-14T13:00:00Z");
assert.equal(indexQuoteStale("2026-12-14T10:00:00Z", closed), false);
