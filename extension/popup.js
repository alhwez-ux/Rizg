const statusNode = document.getElementById("status");
const tokenNode = document.getElementById("token");
const saveNode = document.getElementById("save");

function paint(state) {
  const status = state.status || "waiting";
  const connected = status === "connected";
  statusNode.className = `status ${connected ? "ok" : "bad"}`;
  const stamp = state.lastPushAt ? new Date(state.lastPushAt).toLocaleTimeString("en-GB") : "—";
  const tasi = state.lastTasi != null ? state.lastTasi : "—";
  const error = state.lastError ? ` · ${state.lastError}` : "";
  statusNode.textContent = connected
    ? `متصل · تاسي ${tasi} · ${state.lastCount || 0} سهم · ${stamp}`
    : `${label(status)}${error}`;
}

function label(status) {
  if (status === "need-token") return "بانتظار الرمز";
  if (status === "paused") return "متوقف";
  if (status === "error") return "تعذر الإرسال";
  return "بانتظار تغيّر الأسعار";
}

async function refresh() {
  const state = await chrome.storage.local.get(["token", "status", "lastError", "lastPushAt", "lastCount", "lastTasi"]);
  if (!tokenNode.value && state.token) tokenNode.value = state.token;
  paint(state);
  const token = String(state.token || "").trim();
  if (!token) return;
  try {
    const response = await fetch(`https://rizg.vercel.app/api/live-feed?token=${encodeURIComponent(token)}`, { cache: "no-store" });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) return;
    if (body.live) {
      paint({
        status: "connected",
        lastTasi: body.tasi && body.tasi.price,
        lastCount: body.stockCount,
        lastPushAt: body.receivedAt,
      });
    }
  } catch {
    /* the stored status remains visible */
  }
}

saveNode.addEventListener("click", async () => {
  const token = tokenNode.value.trim();
  await chrome.storage.local.set({ token, enabled: true, status: token ? "waiting" : "need-token" });
  await refresh();
});

refresh();
setInterval(refresh, 2000);
