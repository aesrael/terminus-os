/* Only here for notifications: Android Chrome shows them through a service worker, and a tap on one is
   handled here. No fetch handler, so nothing is cached or intercepted. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const hash = String((event.notification.data && event.notification.data.hash) || "");
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const app = windows.find((w) => new URL(w.url).pathname === "/");
    if (!app) return self.clients.openWindow("/" + hash);
    if (hash) app.postMessage({ open: hash });
    return app.focus();
  }));
});
