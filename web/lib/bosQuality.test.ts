import assert from "node:assert/strict";

import { parseBosQuality } from "./bosQuality";

const parsed = parseBosQuality({
  success: true,
  hint: "",
  scanned_at: "",
  data: [
    {
      symbol: "2222",
      name: "أرامكو السعودية",
      direction: "bullish",
      inducement: 20.4,
      sweep: 20.15,
      bos: 22.4,
      bos_close: 22.5,
      last_price: 22.5,
    },
    {
      symbol: "1113",
      name: "1113",
      direction: "bullish",
      inducement: 20.4,
      sweep: 20.15,
      bos: 22.4,
      bos_close: 22.5,
      last_price: 22.5,
    },
    {
      symbol: "4701",
      name: "صندوق الخبير للنمو والدخل المتداول",
      direction: "bullish",
      inducement: 20.4,
      sweep: 20.15,
      bos: 22.4,
      bos_close: 22.5,
      last_price: 22.5,
    },
    {
      symbol: "1120",
      name: "الراجحي",
      direction: "bullish",
      inducement: 20.4,
      sweep: 20.5,
      bos: 22.4,
      bos_close: 22.5,
      last_price: 22.5,
    },
  ],
});

assert.deepEqual(
  parsed.data.map((row) => row.symbol),
  ["2222"],
);
assert.equal(parsed.data[0]?.direction, "bullish");

console.log("bos quality parse ok");
