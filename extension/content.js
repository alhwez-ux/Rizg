const POLL_MS = 2000;
let lastFingerprint = "";

function westernDigits(value) {
  return String(value || "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

function parseNumber(value) {
  const text = westernDigits(value).replace(/,/g, "").replace(/[^\d.+-]/g, "");
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function visibleText(node) {
  return westernDigits(node && node.innerText ? node.innerText : "").replace(/\s+/g, " ").trim();
}

function readTasi() {
  const body = visibleText(document.body);
  const labeled = body.match(/(?:TASI|تاسي|المؤشر العام)[^\d-]{0,24}(\d{1,2},?\d{3}(?:\.\d+)?)/i);
  const price = labeled ? parseNumber(labeled[1]) : null;
  if (price == null || !(price > 1000) || !(price < 30000)) return null;
  const changeMatch = body.match(/(?:TASI|تاسي)[^\n]{0,80}?([+-]?\d+(?:\.\d+)?)\s*%/i);
  const changePct = changeMatch ? parseNumber(changeMatch[1]) : null;
  const liquidityMatch = body.match(/(?:قيمة|سيولة|liquidity)[^\d]{0,16}(\d{1,3}(?:,\d{3})+(?:\.\d+)?)/i);
  return {
    price,
    change: null,
    changePct,
    liquidity: liquidityMatch ? parseNumber(liquidityMatch[1]) : null,
    timestamp: new Date().toISOString(),
  };
}

function readStocks() {
  const rows = [];
  const seen = new Set();
  const candidates = document.querySelectorAll("tr, [role='row'], li, .watchlist-row, .symbol-row");
  for (const node of candidates) {
    const text = visibleText(node);
    if (!text) continue;
    const symbolMatch = text.match(/\b([1-8]\d{3})\b/);
    if (!symbolMatch) continue;
    const symbol = symbolMatch[1];
    if (seen.has(symbol)) continue;
    const numbers = [...text.matchAll(/-?\d{1,3}(?:,\d{3})*(?:\.\d+)?|-?\d+(?:\.\d+)?/g)]
      .map((match) => parseNumber(match[0]))
      .filter((value) => value != null);
    const price = numbers.find((value) => value > 0 && value < 10000 && String(value) !== symbol);
    if (price == null) continue;
    const pct = numbers.find((value) => value !== price && Math.abs(value) <= 30);
    seen.add(symbol);
    rows.push({
      symbol,
      price,
      changePct: pct == null ? null : pct,
      volume: null,
      turnover: null,
    });
    if (rows.length >= 400) break;
  }
  return rows;
}

function snapshot() {
  return { tasi: readTasi(), stocks: readStocks() };
}

function fingerprint(payload) {
  const tasi = payload.tasi ? `${payload.tasi.price}|${payload.tasi.changePct}|${payload.tasi.liquidity}` : "";
  const stocks = payload.stocks.map((row) => `${row.symbol}:${row.price}:${row.changePct}`).join(",");
  return `${tasi}#${stocks}`;
}

async function tick(force) {
  const payload = snapshot();
  if (!payload.tasi && payload.stocks.length === 0) return;
  const next = fingerprint(payload);
  if (!force && next === lastFingerprint) return;
  lastFingerprint = next;
  try {
    await chrome.runtime.sendMessage({ type: "rizg-live-feed", payload });
  } catch {
    lastFingerprint = "";
  }
}

tick(true);
setInterval(() => tick(false), POLL_MS);
setInterval(() => tick(true), 20_000);
