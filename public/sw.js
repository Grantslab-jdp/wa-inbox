// Service worker: shows push notifications and opens the right conversation when tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = { title: "New message", body: "", url: "/" };
  try { data = { ...data, ...event.data.json() }; } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: Boolean(data.tag),
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      data: { url: data.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (!("focus" in c)) continue;
      // navigate() only works on pages this worker controls; if it fails, open the chat instead of
      // just focusing whatever old page was open (which looked like the message hadn't arrived).
      try {
        const nav = await c.navigate(url);
        return (nav || c).focus();
      } catch { /* fall through */ }
    }
    return self.clients.openWindow(url);
  })());
});

// Push services rotate subscriptions now and then; re-subscribe and tell the server, so alerts don't stop.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const options = event.oldSubscription?.options
      || (await (await fetch("/api/push/key")).json().then((j) => ({ userVisibleOnly: true, applicationServerKey: b64ToBytes(j.publicKey) })));
    const sub = event.newSubscription || (await self.registration.pushManager.subscribe(options));
    await fetch("/api/push/subscribe", {
      method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin",
      body: JSON.stringify({ ...sub.toJSON(), quiet: true }),
    });
  })().catch(() => {}));
});

function b64ToBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// Network-first passthrough so the app is installable; no offline caching of private data.
self.addEventListener("fetch", () => {});
