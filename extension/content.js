let lastFingerprint = "";
let lastSnapshot = null;
let observer = null;
let scheduled = 0;

function westernDigits(value) {
  return String(value || "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

function parseNumber(value) {
  const text = westernDigits(value).replace(/,/g, "").replace(/[^\d.+-]/g, "");
  if (!text || text === "+" || text === "-" || text === ".") return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function signedNumber(node) {
  if (!node) return null;
  const value = parseNumber(node.innerText || node.textContent || "");
  if (value == null) return null;
  const cls = String(node.className || "");
  if (/\bnegative\b/.test(cls) && value > 0) return -value;
  if (/\bpositive\b/.test(cls) && value < 0) return Math.abs(value);
  return value;
}

function visibleText(node) {
  return westernDigits(node && node.innerText ? node.innerText : "").replace(/\s+/g, " ").trim();
}

function sectionByLabel(root, label) {
  const sections = [...(root || document).querySelectorAll(".market-summary-toolbar .section, .section")];
  return sections.find((section) => visibleText(section.querySelector(".first-line") || section).includes(label)) || null;
}

function readTasi() {
  const toolbar = document.querySelector(".market-summary-toolbar");
  if (toolbar) {
    const indexSection = [...toolbar.querySelectorAll(".section")].find((section) =>
      visibleText(section.querySelector(".first-line")).includes("المؤشر العام"),
    );
    const values = indexSection ? [...indexSection.querySelectorAll(".second-line .english, .second-line div")] : [];
    const price = signedNumber(values.find((node) => {
      const number = parseNumber(node.innerText);
      return number != null && number > 1000 && number < 30000;
    }));
    if (price != null) {
      const changeNode = values.find((node) => {
        const number = parseNumber(node.innerText);
        return number != null && Math.abs(number) < 1000 && !String(node.innerText).includes("%") && number !== price;
      });
      const pctNode = values.find((node) => String(node.innerText || "").includes("%"));
      const turnover = turnoverSar(sectionValue(toolbar, "قيمة التداول"));
      const volume = positive(sectionValue(toolbar, "حجم التداول"));
      const trades = positive(sectionValue(toolbar, "الصفقات"));
      const companies = sectionByLabel(toolbar, "الشركات");
      const companyNums = companies
        ? [...companies.querySelectorAll(".second-line div")].map((node) => parseNumber(node.innerText)).filter((value) => value != null)
        : [];
      return {
        price,
        change: signedNumber(changeNode),
        changePct: signedNumber(pctNode),
        turnover,
        liquidity: turnover,
        volume,
        trades,
        advances: companyNums[0] ?? null,
        unchanged: companyNums[1] ?? null,
        declines: companyNums[2] ?? null,
        marketFlowPct: flowPct(sectionValue(toolbar, "سيولة السوق")),
        timestamp: new Date().toISOString(),
      };
    }
  }
  return readTasiFallback();
}

function sectionValue(root, label) {
  const section = sectionByLabel(root, label);
  if (!section) return null;
  const line = section.querySelector(".second-line") || section;
  return visibleText(line);
}

function turnoverSar(value) {
  const number = parseNumber(value);
  return number != null && number > 1000 ? number : null;
}

function flowPct(value) {
  const text = westernDigits(value || "");
  if (!text.includes("%") && parseNumber(text) != null && parseNumber(text) > 100) return null;
  const number = parseNumber(text);
  return number != null && number >= 0 && number <= 100 ? number : null;
}

function positive(value) {
  const number = parseNumber(value);
  return number != null && number > 0 ? number : null;
}

function readTasiFallback() {
  const body = visibleText(document.body);
  const labeled = body.match(/(?:المؤشر العام(?: للسوق)?|TASI|تاسي)[^\d-]{0,24}(\d{1,2},?\d{3}(?:\.\d+)?)/i);
  const price = labeled ? parseNumber(labeled[1]) : null;
  if (price == null || !(price > 1000) || !(price < 30000)) return null;
  const changeMatch = body.match(/(?:المؤشر العام(?: للسوق)?|TASI|تاسي)[^\n]{0,80}?([+-]?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*%/i);
  const turnoverMatch = body.match(/قيمة التداول[^\d]{0,16}(\d{1,3}(?:,\d{3})+(?:\.\d+)?)/);
  const volumeMatch = body.match(/حجم التداول[^\d]{0,16}(\d{1,3}(?:,\d{3})+(?:\.\d+)?)/);
  const tradesMatch = body.match(/الصفقات[^\d]{0,16}(\d{1,3}(?:,\d{3})*)/);
  const flowMatch = body.match(/سيولة السوق[^\d]{0,16}(\d+(?:\.\d+)?)\s*%/);
  const turnover = turnoverMatch ? turnoverSar(turnoverMatch[1]) : null;
  return {
    price,
    change: changeMatch ? parseNumber(changeMatch[1]) : null,
    changePct: changeMatch ? parseNumber(changeMatch[2]) : labeledPct(body),
    turnover,
    liquidity: turnover,
    volume: volumeMatch ? parseNumber(volumeMatch[1]) : null,
    trades: tradesMatch ? parseNumber(tradesMatch[1]) : null,
    advances: null,
    unchanged: null,
    declines: null,
    marketFlowPct: flowMatch ? flowPct(`${flowMatch[1]}%`) : null,
    timestamp: new Date().toISOString(),
  };
}

function labeledPct(body) {
  const match = body.match(/(?:المؤشر العام(?: للسوق)?|TASI|تاسي)[^\n]{0,80}?([+-]?\d+(?:\.\d+)?)\s*%/i);
  return match ? parseNumber(match[1]) : null;
}

function cellValue(cells, names) {
  for (const name of names) {
    const cell = cells.find((node) => node.classList && node.classList.contains(name));
    if (cell) return visibleText(cell);
  }
  return "";
}

function readSlickWatch() {
  const rows = [];
  const seen = new Set();
  const roots = [...document.querySelectorAll(".marketwatch")].filter((node) => node.clientWidth > 0 || node.querySelector(".slick-row"));
  for (const root of roots) {
    const frozen = [...root.querySelectorAll(".grid-canvas.slick-frozen-canvas .slick-row")];
    const main = [...root.querySelectorAll(".grid-canvas:not(.slick-frozen-canvas) .slick-row")];
    const byTop = new Map();
    for (const row of [...frozen, ...main]) {
      const top = row.style.top || String(row.offsetTop);
      if (!byTop.has(top)) byTop.set(top, []);
      byTop.get(top).push(...row.querySelectorAll(".slick-cell"));
    }
    for (const cells of byTop.values()) {
      const parsed = stockFromCells(cells);
      if (!parsed || seen.has(parsed.symbol)) continue;
      seen.add(parsed.symbol);
      rows.push(parsed);
      if (rows.length >= 400) return rows;
    }
  }
  return rows;
}

function stockFromCells(cells) {
  const symbol = (cellValue(cells, ["symbol"]) || "").replace(/[^\d]/g, "");
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  const name = cellValue(cells, ["name"]);
  const price = parseNumber(cellValue(cells, ["last", "close-column", "close"]));
  if (price == null || !(price > 0)) return null;
  return {
    symbol,
    name: name || null,
    price,
    change: parseNumber(cellValue(cells, ["change"])),
    changePct: parseNumber(cellValue(cells, ["changePercent", "change-percent"])),
    volume: positive(cellValue(cells, ["volume"])),
    turnover: turnoverSar(cellValue(cells, ["amount", "value"])) ?? positive(cellValue(cells, ["amount"])),
    trades: positive(cellValue(cells, ["trades"])),
    open: parseNumber(cellValue(cells, ["open"])),
    high: parseNumber(cellValue(cells, ["high"])),
    low: parseNumber(cellValue(cells, ["low"])),
  };
}

function headerIndex(headers, labels) {
  return headers.findIndex((header) => labels.some((label) => header === label || header.includes(label)));
}

function readHtmlTables() {
  const rows = [];
  const seen = new Set();
  for (const table of document.querySelectorAll("table")) {
    const headers = [...table.querySelectorAll("th")].map((th) => visibleText(th));
    const symbolIdx = headerIndex(headers, ["الرمز"]);
    const nameIdx = headerIndex(headers, ["الاسم", "الشركة"]);
    if (symbolIdx < 0) continue;
    const lastIdx = headerIndex(headers, ["آخر", "الاغلاق", "الإغلاق", "السعر"]);
    const changeIdx = headers.findIndex((header) => header === "التغير");
    const pctIdx = headerIndex(headers, ["التغير %", "نسبة التغير"]);
    const volumeIdx = headerIndex(headers, ["الحجم"]);
    const turnoverIdx = headerIndex(headers, ["القيمة"]);
    const tradesIdx = headerIndex(headers, ["الصفقات"]);
    const openIdx = headerIndex(headers, ["إفتتاح", "افتتاح", "الإفتتاح"]);
    const highIdx = headerIndex(headers, ["أعلى", "الأعلى"]);
    const lowIdx = headerIndex(headers, ["أدنى", "الأدنى"]);
    for (const tr of table.querySelectorAll("tbody tr, tr")) {
      const cells = [...tr.querySelectorAll("td")].map((td) => visibleText(td));
      if (!cells.length) continue;
      const symbol = (cells[symbolIdx] || "").replace(/[^\d]/g, "");
      if (!/^[1-8]\d{3}$/.test(symbol) || seen.has(symbol)) continue;
      const price = lastIdx >= 0 ? parseNumber(cells[lastIdx]) : null;
      if (price == null || !(price > 0)) continue;
      seen.add(symbol);
      rows.push({
        symbol,
        name: nameIdx >= 0 ? cells[nameIdx] || null : null,
        price,
        change: changeIdx >= 0 ? parseNumber(cells[changeIdx]) : null,
        changePct: pctIdx >= 0 ? parseNumber(cells[pctIdx]) : null,
        volume: volumeIdx >= 0 ? positive(cells[volumeIdx]) : null,
        turnover: turnoverIdx >= 0 ? turnoverSar(cells[turnoverIdx]) ?? positive(cells[turnoverIdx]) : null,
        trades: tradesIdx >= 0 ? positive(cells[tradesIdx]) : null,
        open: openIdx >= 0 ? parseNumber(cells[openIdx]) : null,
        high: highIdx >= 0 ? parseNumber(cells[highIdx]) : null,
        low: lowIdx >= 0 ? parseNumber(cells[lowIdx]) : null,
      });
      if (rows.length >= 400) return rows;
    }
  }
  return rows;
}

function readStocks() {
  const slick = readSlickWatch();
  if (slick.length) return slick;
  return readHtmlTables();
}

function expectedCount(tasi) {
  if (!tasi) return null;
  const parts = [tasi.advances, tasi.declines, tasi.unchanged];
  if (parts.every((value) => value == null)) return null;
  const total = parts.reduce((sum, value) => sum + (value || 0), 0);
  return total > 0 ? total : null;
}

function readFidelity() {
  const text = visibleText(document.body);
  const depth = /عمق السوق/.test(text) && document.querySelector(".slick-cell.bidPrice, .slick-cell.askPrice, [class*=depth]");
  const trades = /صفقات تفصيلية|صفقات السوق|شاشة الصفقات/.test(text) && document.querySelector("[class*=trade], .slick-cell.trades");
  if (depth) return "depth";
  if (trades) return "trades";
  return "watch";
}

function snapshot() {
  const tasi = readTasi();
  return { tasi, stocks: readStocks(), fidelity: readFidelity(), expectedCount: expectedCount(tasi) };
}

function fingerprint(payload) {
  const tasi = payload.tasi
    ? `${payload.tasi.price}|${payload.tasi.change}|${payload.tasi.changePct}|${payload.tasi.turnover}|${payload.tasi.volume}|${payload.tasi.trades}|${payload.tasi.marketFlowPct}`
    : "";
  const stocks = payload.stocks
    .map((row) => `${row.symbol}:${row.price}:${row.change}:${row.changePct}:${row.volume}:${row.turnover}:${row.trades}:${row.open}:${row.high}:${row.low}`)
    .join(",");
  return `${tasi}#${stocks}`;
}

function stockKey(row) {
  return `${row.symbol}:${row.price}:${row.change}:${row.changePct}:${row.volume}:${row.turnover}:${row.trades}:${row.open}:${row.high}:${row.low}`;
}

function diffPayload(previous, next) {
  if (!previous) return next;
  const changed = [];
  const before = new Map((previous.stocks || []).map((row) => [row.symbol, stockKey(row)]));
  for (const row of next.stocks || []) {
    if (before.get(row.symbol) !== stockKey(row)) changed.push(row);
  }
  const tasiChanged = fingerprint({ tasi: previous.tasi, stocks: [] }) !== fingerprint({ tasi: next.tasi, stocks: [] });
  if (!tasiChanged && changed.length === 0 && previous.fidelity === next.fidelity && previous.expectedCount === next.expectedCount) {
    return null;
  }
  return {
    tasi: tasiChanged ? next.tasi : undefined,
    stocks: changed,
    fidelity: next.fidelity,
    expectedCount: next.expectedCount,
    diff: true,
  };
}

async function publishDiff() {
  const payload = snapshot();
  if (!payload.tasi && payload.stocks.length === 0) return;
  const next = fingerprint(payload);
  if (next === lastFingerprint) return;
  const outgoing = diffPayload(lastSnapshot, payload);
  if (!outgoing) return;
  lastFingerprint = next;
  lastSnapshot = payload;
  try {
    await chrome.runtime.sendMessage({ type: "rizg-live-feed", payload: outgoing });
  } catch {
    lastFingerprint = "";
    lastSnapshot = null;
  }
}

function schedulePublish() {
  if (scheduled) return;
  scheduled = window.setTimeout(() => {
    scheduled = 0;
    void publishDiff();
  }, 250);
}

function watchOpenWindow() {
  if (observer) observer.disconnect();
  observer = new MutationObserver(() => schedulePublish());
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  void publishDiff();
}

if (window === window.top && typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
  watchOpenWindow();
}
