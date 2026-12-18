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

// Lets the browser offer installation. The handler does not answer the request,
// so pages, data files, and API calls stay on the network exactly as before.
self.addEventListener("fetch", () => {});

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
