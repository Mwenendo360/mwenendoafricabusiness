/* Mwenendo — Firebase Cloud Messaging background worker.
   This is a messaging-only worker: it caches nothing and never serves HTML. */
/* global importScripts, firebase, clients */

importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function boot() {
  try {
    const res = await fetch("/api/public/push/config");
    const cfg = await res.json();
    if (!cfg.configured) return;

    firebase.initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId,
    });

    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      const data = payload.data || {};
      const n = payload.notification || {};
      self.registration.showNotification(data.title || n.title || "Mwenendo", {
        body: data.body || n.body || "",
        icon: "/news-app-icon-192.png",
        badge: "/news-app-icon-192.png",
        image: data.image || undefined,
        tag: data.tag || "mwenendo",
        data: { url: data.url || "/news" },
      });
    });
  } catch (e) {
    // Push simply stays inactive if config cannot be loaded.
  }
}

boot();

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/news";
  event.waitUntil(
    (async () => {
      const all = await clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if (c.url.includes("/news") && "focus" in c) {
          await c.focus();
          return c.navigate(url);
        }
      }
      return clients.openWindow(url);
    })(),
  );
});
