const ENDPOINT = "https://rizg.vercel.app/api/live-feed";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "rizg-live-feed") return;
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
