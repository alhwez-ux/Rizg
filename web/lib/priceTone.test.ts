import assert from "node:assert/strict";

import { amdPriceTone, bosPriceTone, fvgPriceTone } from "./priceTone";

assert.equal(bosPriceTone({ lastPrice: 12, bosClose: 11, direction: "bullish" }), "entry");
assert.equal(bosPriceTone({ lastPrice: 11, bosClose: 11, direction: "bullish" }), "entry");
assert.equal(bosPriceTone({ lastPrice: 10, bosClose: 11, direction: "bullish" }), null);
assert.equal(bosPriceTone({ lastPrice: 15, bosClose: 11, direction: "bullish", target1: 15 }), "sell");
assert.equal(bosPriceTone({ lastPrice: 12, bosClose: 11, direction: "bullish", target1: 15 }), "entry");

assert.equal(bosPriceTone({ lastPrice: 8, bosClose: 9, direction: "bearish" }), "sell");
assert.equal(bosPriceTone({ lastPrice: 9, bosClose: 9, direction: "bearish" }), "sell");
assert.equal(bosPriceTone({ lastPrice: 10, bosClose: 9, direction: "bearish" }), null);

assert.equal(fvgPriceTone({ lastPrice: 12, entry: 11, target: 15, stop: 10 }), "entry");
assert.equal(fvgPriceTone({ lastPrice: 15, entry: 11, target: 15, stop: 10 }), "sell");
assert.equal(fvgPriceTone({ lastPrice: 16, entry: 11, target: 15, stop: 10 }), "sell");
assert.equal(fvgPriceTone({ lastPrice: 10, entry: 11, target: 15, stop: 10 }), null);
assert.equal(fvgPriceTone({ lastPrice: 10, entry: null, target: 15, stop: null }), null);

assert.equal(amdPriceTone({ lastPrice: 12, entry: 11, target: 15, stop: 10 }), "entry");
assert.equal(amdPriceTone({ lastPrice: 15, entry: 11, target: 15, stop: 10 }), "sell");
assert.equal(amdPriceTone({ lastPrice: 10, entry: null, target: 15, stop: null }), null);

console.log("price tone ok");
