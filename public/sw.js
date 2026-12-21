const CACHE = "golem-shell-v1";
const SHELL = ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Same-origin GET only, never /api/. Network first; the cache answers only when the network fails.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(fetch(req).catch(() => caches.match(req).then((hit) => hit || Response.error())));
});

// Web push (hub contract v3.88): FCM puts the hub's fields under `data`. Always show one, or Chrome shows its own
// "updated in the background" notice.
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data.json().data || {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification(d.title || "Ops", { body: d.body || "", tag: d.notification_id, icon: "/icons/icon-192.png", data: { link: d.link } }),
  );
});

// Only a path on this origin opens; anything else opens the voice screen.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = event.notification.data && event.notification.data.link;
  let path = "/ops/voice";
  try {
    const url = new URL(link, self.location.origin);
    if (typeof link === "string" && url.origin === self.location.origin) path = url.pathname + url.search + url.hash;
  } catch {}
  const href = new URL(path, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => w.url === href);
      return open ? open.focus() : self.clients.openWindow(path);
    }),
  );
});
