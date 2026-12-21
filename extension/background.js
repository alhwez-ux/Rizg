const ENDPOINT = "http://127.0.0.1:4000/ingest";
let ownerTabId = null;

function isTickerChartNet(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "tickerchart.net" || host.endsWith(".tickerchart.net");
  } catch {
    return false;
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (ownerTabId === tabId) ownerTabId = null;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "rizg-live-feed") return;
  const tab = sender && sender.tab;
  const frameId = sender && typeof sender.frameId === "number" ? sender.frameId : 0;
  if (!tab || frameId !== 0 || !isTickerChartNet(tab.url || "")) {
    sendResponse({ ok: false, status: "ignored-frame" });
    return;
  }
  if (ownerTabId == null) ownerTabId = tab.id;
  if (tab.id !== ownerTabId) {
    sendResponse({ ok: false, status: "ignored-window" });
    return;
  }
  void postFeed(message.payload)
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, status: "error", message: String(error && error.message ? error.message : error) }));
  return true;
});

async function postFeed(payload) {
  const stored = await chrome.storage.local.get(["token", "enabled"]);
  if (stored.enabled === false) {
    await chrome.storage.local.set({ status: "paused", lastError: "" });
    return { ok: false, status: "paused" };
  }
  const token = String(stored.token || "").trim();
  if (!token) {
    await chrome.storage.local.set({ status: "need-token", lastError: "أدخل رمز الجسر" });
    return { ok: false, status: "need-token" };
  }
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Rizg-Bridge-Token": token,
    },
    body: JSON.stringify(payload || {}),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body && body.message ? String(body.message) : `http_${response.status}`;
    await chrome.storage.local.set({ status: "error", lastError: message, lastStatus: response.status });
    return { ok: false, status: "error", message };
  }
  await chrome.storage.local.set({
    status: "connected",
    lastError: "",
    lastPushAt: new Date().toISOString(),
    lastCount: Number(body.stockCount || 0),
    lastTasi: body.tasi && body.tasi.price ? body.tasi.price : null,
  });
  return { ok: true, status: "connected", body };
}
