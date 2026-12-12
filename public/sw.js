/*
 * Push notifications, and nothing else. This worker must never intercept or
 * store a page: cached HTML could show a list owner their own claims. A unit
 * test (src/lib/sw.test.ts) fails if it so much as names the network
 * interception event or the cache storage API.
 * docs/decisions/push-notifications.md
 */

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let message;
  try {
    message = event.data.json();
  } catch {
    return;
  }

  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      data: { url: message.url },
      icon: "/icon",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  // Only ever a page of this app, whatever the payload says.
  const target = new URL(
    event.notification.data?.url ?? "/",
    self.location.origin,
  );
  const url =
    target.origin === self.location.origin ? target.href : self.location.origin;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        try {
          // `navigate` works only on a window this worker controls.
          const navigated = await client.navigate(url);
          await (navigated ?? client).focus();
          return;
        } catch {
          break;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
