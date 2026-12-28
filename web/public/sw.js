self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

function isQuoteApi(url) {
  const path = url.pathname;
  return (
    path.startsWith("/api/") ||
    path.includes("live-feed") ||
    path.includes("yahoo-session") ||
    path.includes("tickchart") ||
    path.includes("quotes")
  );
}

// Quote and session APIs always hit the network. This worker never stores those payloads.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!isQuoteApi(url)) return;
  event.respondWith(fetch(request, { cache: "no-store" }));
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "rizg-notify") return;
  const title = String(data.title || "رزق");
  const body = String(data.body || "");
  const tag = String(data.tag || title);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      dir: "rtl",
      lang: "ar",
      tag,
      renotify: false,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow("/") : undefined;
    }),
  );
});
