const LOCAL_ENDPOINT = "http://127.0.0.1:4000/ingest";
const WEB_ENDPOINT = "https://rizg.vercel.app/api/live-feed";
// Matches the bridge default (RIZG_BRIDGE_TOKEN unset).
const DEFAULT_BRIDGE_TOKEN = "rizg-tc-bridge-2026";
const TICKERCHART_TAB_URLS = ["*://tickerchart.net/*", "*://*.tickerchart.net/*"];
const TICKERCHART_NET_URL = "https://www.tickerchart.net/app/ar";
const RIZG_TAB_URLS = ["https://rizg.vercel.app/*", "http://localhost:3000/*", "http://127.0.0.1:3000/*"];
const KEEP_ALIVE_ALARM = "rizg-tickerchart-keep";
let ownerTabId = null;
let lastLivePayload = null;
let openingTickerChart = false;

function isTickerChartNet(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "tickerchart.net" || host.endsWith(".tickerchart.net");
  } catch {
    return false;
  }
}

function pricedPayload(payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const stocks = Array.isArray(body.stocks) ? body.stocks : [];
  if (body.tasi == null && stocks.length === 0) return null;
  return {
    tasi: body.tasi ?? undefined,
    stocks,
    fidelity: body.fidelity,
    expectedCount: body.expectedCount,
    diff: body.diff === true,
    sync: body.sync === true,
    sweep: body.sweep === true,
  };
}

function mergeLivePayload(previous, incoming) {
  const prev = previous && typeof previous === "object" ? previous : {};
  const next = incoming && typeof incoming === "object" ? incoming : {};
  const stocks = new Map();
  for (const row of Array.isArray(prev.stocks) ? prev.stocks : []) {
    if (row && row.symbol) stocks.set(String(row.symbol), row);
  }
  for (const row of Array.isArray(next.stocks) ? next.stocks : []) {
    if (row && row.symbol) stocks.set(String(row.symbol), row);
  }
  return {
    tasi: next.tasi ?? prev.tasi ?? null,
    stocks: [...stocks.values()],
    fidelity: next.fidelity || prev.fidelity || "watch",
    expectedCount: next.expectedCount ?? prev.expectedCount ?? null,
  };
}

function isRizgPlatform(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === "rizg.vercel.app" || host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

async function bindAlreadyOpenTickerChartTab() {
  if (!chrome.tabs || typeof chrome.tabs.query !== "function") return;
  const tabs = await chrome.tabs.query({ url: TICKERCHART_TAB_URLS });
  const open = (tabs || []).filter((tab) => tab && tab.id != null && isTickerChartNet(tab.url || tab.pendingUrl || ""));
  if (!open.length) {
    ownerTabId = null;
    return;
  }
  if (ownerTabId != null && open.some((tab) => tab.id === ownerTabId)) return;
  const active = open.find((tab) => tab.active) || open[0];
  ownerTabId = active.id;
}

async function injectTickerChartReader() {
  if (ownerTabId == null || !chrome.scripting) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: ownerTabId, frameIds: [0] }, files: ["content.js"] });
  } catch {
    /* the page is mid-load; its manifest content script runs on its own */
  }
}

async function ensureTickerChartOpen() {
  await bindAlreadyOpenTickerChartTab();
  if (ownerTabId != null) {
    await injectTickerChartReader();
    return { ok: true, opened: false, ownerTabId };
  }
  if (openingTickerChart || !chrome.tabs || typeof chrome.tabs.create !== "function") {
    return { ok: false, opened: false };
  }
  openingTickerChart = true;
  try {
    const tab = await chrome.tabs.create({ url: TICKERCHART_NET_URL, active: false });
    ownerTabId = tab && tab.id != null ? tab.id : null;
    return { ok: ownerTabId != null, opened: true, ownerTabId };
  } catch {
    return { ok: false, opened: false };
  } finally {
    openingTickerChart = false;
  }
}

async function rizgTabOpen() {
  if (!chrome.tabs || typeof chrome.tabs.query !== "function") return false;
  const tabs = await chrome.tabs.query({ url: RIZG_TAB_URLS });
  return (tabs || []).some((tab) => tab && isRizgPlatform(tab.url || tab.pendingUrl || ""));
}

function armKeepAlive() {
  if (!chrome.alarms || typeof chrome.alarms.create !== "function") return;
  chrome.alarms.create(KEEP_ALIVE_ALARM, { periodInMinutes: 1 });
}

function senderIsOwner(sender) {
  const tab = sender && sender.tab;
  const frameId = sender && typeof sender.frameId === "number" ? sender.frameId : 0;
  return Boolean(tab && frameId === 0 && isTickerChartNet(tab.url || "") && tab.id === ownerTabId);
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (ownerTabId === tabId) ownerTabId = null;
  void bindAlreadyOpenTickerChartTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo.url || (tab && tab.url) || "";
  if (ownerTabId === tabId && url && !isTickerChartNet(url)) {
    ownerTabId = null;
    void bindAlreadyOpenTickerChartTab();
  }
  if (url && isRizgPlatform(url) && (changeInfo.status === "complete" || changeInfo.url)) {
    void ensureTickerChartOpen();
  }
});

void bindAlreadyOpenTickerChartTab();
armKeepAlive();

chrome.runtime.onInstalled.addListener(() => {
  armKeepAlive();
  void ensureTickerChartOpen();
});

chrome.runtime.onStartup.addListener(() => {
  armKeepAlive();
  void (async () => {
    if (await rizgTabOpen()) await ensureTickerChartOpen();
    else await bindAlreadyOpenTickerChartTab();
  })();
});

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || alarm.name !== KEEP_ALIVE_ALARM) return;
    void (async () => {
      if (await rizgTabOpen()) await ensureTickerChartOpen();
      else {
        await bindAlreadyOpenTickerChartTab();
        await injectTickerChartReader();
      }
    })();
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || (message.type !== "rizg-live-feed" && message.type !== "rizg-owner-check" && message.type !== "rizg-ensure-tickerchart")) return;
  if (message.type === "rizg-ensure-tickerchart") {
    void ensureTickerChartOpen()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, status: "error", message: String(error && error.message ? error.message : error) }));
    return true;
  }
  void bindAlreadyOpenTickerChartTab()
    .then(() => {
      if (message.type === "rizg-owner-check") {
        return { ok: true, owner: senderIsOwner(sender), ownerTabId };
      }
      if (!senderIsOwner(sender)) return { ok: false, status: "ignored-window" };
      const payload = message.payload && typeof message.payload === "object" ? message.payload : {};
      if (
        payload.heartbeat !== true &&
        payload.diff !== true &&
        payload.tasi == null &&
        !(Array.isArray(payload.stocks) && payload.stocks.length)
      ) {
        return { ok: false, status: "empty-diff" };
      }
      return postFeed(payload);
    })
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, status: "error", message: String(error && error.message ? error.message : error) }));
  return true;
});

async function postJson(url, payload, token) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Rizg-Bridge-Token": token,
    },
    body: JSON.stringify(payload || {}),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

async function postFeed(payload) {
  const stored = await chrome.storage.local.get(["token", "enabled", "lastLivePayload"]);
  if (stored.enabled === false) {
    await chrome.storage.local.set({ status: "paused", lastError: "" });
    return { ok: false, status: "paused" };
  }
  const token = String(stored.token || DEFAULT_BRIDGE_TOKEN).trim();
  if (!token) {
    await chrome.storage.local.set({ status: "need-token", lastError: "أدخل رمز الجسر" });
    return { ok: false, status: "need-token" };
  }
  if (!lastLivePayload && stored.lastLivePayload && typeof stored.lastLivePayload === "object") {
    lastLivePayload = stored.lastLivePayload;
  }

  const heartbeat = payload && payload.heartbeat === true && payload.tasi == null && !(Array.isArray(payload.stocks) && payload.stocks.length);
  const priced = heartbeat ? lastLivePayload : pricedPayload(payload);
  if (!priced) {
    return { ok: false, status: "empty-diff" };
  }
  if (!heartbeat) {
    lastLivePayload = mergeLivePayload(lastLivePayload, priced);
  }

  const webBody = lastLivePayload;
  let web = { ok: false, status: 0, body: {} };
  try {
    web = await postJson(WEB_ENDPOINT, webBody, token);
  } catch (error) {
    web = { ok: false, status: 0, body: { message: String(error && error.message ? error.message : error) } };
  }

  try {
    await postJson(LOCAL_ENDPOINT, heartbeat ? { heartbeat: true, diff: true } : payload, token);
  } catch {
    /* the web feed is canonical; the local hop is optional */
  }

  if (!web.ok) {
    const message = web.body && web.body.message ? String(web.body.message) : `http_${web.status || "network"}`;
    await chrome.storage.local.set({ status: "error", lastError: message, lastStatus: web.status });
    return { ok: false, status: "error", message };
  }

  await chrome.storage.local.set({
    status: "connected",
    lastError: "",
    lastPushAt: new Date().toISOString(),
    lastCount: Number(web.body.stockCount || (lastLivePayload && lastLivePayload.stocks ? lastLivePayload.stocks.length : 0)),
    lastTasi: web.body.tasi && web.body.tasi.price ? web.body.tasi.price : lastLivePayload && lastLivePayload.tasi ? lastLivePayload.tasi.price : null,
    lastLivePayload,
  });
  return { ok: true, status: "connected", body: web.body };
}
