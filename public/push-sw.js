// Advarix Studio push notifications. Shows notifications the server sends (encrypted end to end) and
// opens the right page when one is clicked. It does nothing else: no caching, no fetch handling.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === "string" && data.title ? data.title.slice(0, 120) : "Advarix Studio";
  const tag = typeof data.tag === "string" ? data.tag.slice(0, 64) : undefined;
  const silent = data.silent === true;
  // A short vibration pattern only (at most 6 steps of 1 second each); browsers that can't vibrate ignore it.
  const vibrate = !silent && Array.isArray(data.vibrate) && data.vibrate.length <= 6 && data.vibrate.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000) ? data.vibrate : undefined;
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === "string" ? data.body.slice(0, 300) : "",
    tag,
    silent,
    // An update to a notification already showing (a new reply in the same thread) alerts again unless silent.
    renotify: Boolean(tag) && !silent,
    ...(vibrate ? { vibrate } : {}),
    data: { url: typeof data.url === "string" ? data.url : "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only ever open a page of this app.
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + "/";
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of open) {
      if (new URL(client.url).origin === self.location.origin && "focus" in client) {
        await client.focus();
        if ("navigate" in client) return client.navigate(url);
        return undefined;
      }
    }
    return self.clients.openWindow(url);
  })());
});
