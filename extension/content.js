let lastFingerprint = "";
let lastSnapshot = null;
let observer = null;
let scheduled = 0;
let orphaned = false;

/** After the extension reloads, this copy can no longer reach it; background.js injects a fresh one. */
function contextAlive() {
  if (orphaned) return false;
  try {
    if (chrome.runtime && chrome.runtime.id) return true;
  } catch {
    /* Extension context invalidated */
  }
  orphaned = true;
  if (observer) observer.disconnect();
  return false;
}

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
    // The index level is colored `negative` on a down day, but the level itself is never below zero.
    const priceNode = values.find((node) => {
      const number = parseNumber(node.innerText);
      return number != null && number > 1000 && number < 30000;
    });
    const price = priceNode ? parseNumber(priceNode.innerText) : null;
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
  if (!previous) return { ...next, diff: true };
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

function tabCanPublish() {
  return contextAlive() && window === window.top;
}

async function publishDiff() {
  if (!tabCanPublish()) return;
  const payload = snapshot();
  if (!payload.tasi && payload.stocks.length === 0) return;
  const next = fingerprint(payload);
  if (next === lastFingerprint) return;
  const outgoing = diffPayload(lastSnapshot, payload);
  if (!outgoing) return;
  try {
    const reply = await chrome.runtime.sendMessage({ type: "rizg-live-feed", payload: outgoing });
    if (!reply || reply.ok === false) {
      lastFingerprint = "";
      lastSnapshot = null;
      return;
    }
    lastFingerprint = next;
    lastSnapshot = payload;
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

async function publishHeartbeat() {
  if (!tabCanPublish()) return;
  const payload = snapshot();
  // A logged-out or idle-closed TickerChart page shows no index; stay silent so the bridge serves cached_closed.
  if (!payload.tasi && payload.stocks.length === 0) return;
  try {
    const reply = await chrome.runtime.sendMessage({
      type: "rizg-live-feed",
      payload: { ...payload, sync: true, heartbeat: true },
    });
    if (reply && reply.ok) {
      lastFingerprint = fingerprint(payload);
      lastSnapshot = payload;
    }
  } catch {
    /* the next hold window retries */
  }
}

function scheduleHeartbeat() {
  window.setTimeout(() => {
    if (!contextAlive()) return;
    void publishHeartbeat();
    scheduleHeartbeat();
  }, 15_000);
}

const FULL_SYNC_MS = 90_000;

/** Re-send every visible quote even without a diff, so a quiet market stays live on :4000. */
async function publishFullSync() {
  if (!tabCanPublish()) return;
  const payload = snapshot();
  // A logged-out or idle-closed page shows no quotes; stay silent so the bridge serves cached_closed.
  if (!payload.tasi && payload.stocks.length === 0) return;
  try {
    const reply = await chrome.runtime.sendMessage({ type: "rizg-live-feed", payload: { ...payload, sync: true } });
    if (!reply || reply.ok === false) return;
    lastFingerprint = fingerprint(payload);
    lastSnapshot = payload;
  } catch {
    /* the next sync retries */
  }
}

const SWEEP_IDLE_MS = 15_000;
const SWEEP_BUSY_RETRY_MS = 30_000;
const SWEEP_STEP_WAIT_MS = 160;
let sweeping = false;
let lastUserInput = 0;

for (const type of ["pointerdown", "wheel", "keydown", "touchstart"]) {
  window.addEventListener(type, () => { lastUserInput = Date.now(); }, { capture: true, passive: true });
}

function riyadhSessionOpen(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type) => (parts.find((item) => item.type === type) || {}).value || "";
  const minutes = Number(part("hour")) * 60 + Number(part("minute"));
  return !["Fri", "Sat"].includes(part("weekday")) && minutes >= 600 && minutes <= 920;
}

function sweepIntervalMs() {
  return riyadhSessionOpen() ? 120_000 : 600_000;
}

function watchViewport() {
  const viewports = [...document.querySelectorAll(".marketwatch .slick-viewport")].filter(
    (node) => node.scrollHeight - node.clientHeight > 4,
  );
  viewports.sort((left, right) => right.scrollHeight - right.clientHeight - (left.scrollHeight - left.clientHeight));
  return viewports[0] || null;
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * SlickGrid only renders the rows in view. Scroll the open watchlist top to bottom, collect every
 * row, put the scroll back, and post the whole list. Never while the user is using the page.
 */
async function sweepWatchlist() {
  if (sweeping || !contextAlive()) return "skip";
  if (Date.now() - lastUserInput < SWEEP_IDLE_MS) return "busy";
  if (!tabCanPublish()) return "skip";
  const viewport = watchViewport();
  if (!viewport) return "skip";
  sweeping = true;
  const startInput = lastUserInput;
  const original = viewport.scrollTop;
  const collected = new Map();
  const take = () => {
    for (const row of readStocks()) collected.set(row.symbol, row);
  };
  let completed = false;
  try {
    take();
    const step = Math.max(40, viewport.clientHeight - 24);
    for (let top = 0; ; top += step) {
      // The user took over: leave the grid where they put it.
      if (lastUserInput !== startInput || !contextAlive()) return "busy";
      viewport.scrollTop = top;
      await wait(SWEEP_STEP_WAIT_MS);
      take();
      if (top >= viewport.scrollHeight - viewport.clientHeight) break;
    }
    completed = true;
  } finally {
    if (lastUserInput === startInput) viewport.scrollTop = original;
    sweeping = false;
  }
  if (!completed || collected.size === 0) return "skip";
  const tasi = readTasi();
  const payload = { tasi, stocks: [...collected.values()], fidelity: readFidelity(), expectedCount: expectedCount(tasi) };
  try {
    await chrome.runtime.sendMessage({ type: "rizg-live-feed", payload: { ...payload, sync: true, sweep: true } });
  } catch {
    /* the next sweep retries */
  }
  return "done";
}

function scheduleSweep(delay = sweepIntervalMs()) {
  window.setTimeout(async () => {
    if (!contextAlive()) return;
    const result = await sweepWatchlist();
    scheduleSweep(result === "busy" ? SWEEP_BUSY_RETRY_MS : sweepIntervalMs());
  }, delay);
}

function scheduleFullSync() {
  window.setTimeout(() => {
    if (!contextAlive()) return;
    void publishFullSync();
    scheduleFullSync();
  }, FULL_SYNC_MS);
}

function watchOpenWindow() {
  if (observer) observer.disconnect();
  observer = new MutationObserver(() => {
    if (!sweeping && contextAlive()) schedulePublish();
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  void publishDiff();
  scheduleHeartbeat();
  scheduleFullSync();
  scheduleSweep(5_000);
}

if (window === window.top && typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
  // Keep-alive reinjects this file. Restart only when the previous copy lost the extension context.
  if (window.__rizgBridgeRuntime === chrome.runtime && contextAlive()) {
    void publishDiff();
  } else {
    window.__rizgBridgeRuntime = chrome.runtime;
    watchOpenWindow();
  }
}
