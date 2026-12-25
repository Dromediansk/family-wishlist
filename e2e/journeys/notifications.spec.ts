import sk from "../../messages/sk.json";
import { adminClient, BASE_URL } from "../fixtures/stack";
import { expect, test } from "../fixtures/world";

/**
 * How many browsers this account has asked for notifications on. Read through
 * service_role because a subscription has nothing on screen to assert against:
 * the toggle reads the browser's own state, not the row.
 */
async function subscriptionsOf(userId: string): Promise<number> {
  const { count, error } = await adminClient()
    .from("push_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) throw error;
  return count ?? 0;
}

/**
 * The browser's push service, and nothing else, stood in for. Playwright's
 * Chromium has none ("push service not available"), and every Playwright
 * context is incognito, where Chrome refuses the Push API outright. So
 * `subscribe` hands back what a real one would, and everything around it —
 * the permission, the worker registration, the Server Action, the sign-out —
 * runs for real. Delivery to a phone is checked by hand.
 * docs/decisions/push-notifications.md
 */
function standInPushService() {
  let current: PushSubscription | null = null;

  PushManager.prototype.getSubscription = async () => current;
  PushManager.prototype.subscribe = async () => {
    const endpoint = `https://push.example.test/e2e/${crypto.randomUUID()}`;
    current = {
      endpoint,
      toJSON: () => ({
        endpoint,
        expirationTime: null,
        keys: { p256dh: "e2e-p256dh", auth: "e2e-auth" },
      }),
      unsubscribe: async () => {
        current = null;
        return true;
      },
    } as unknown as PushSubscription;
    return current;
  };
}

test("notifications are saved for this browser and forgotten on sign-out", async ({
  world,
}) => {
  const { page } = world.giver;
  await page
    .context()
    .grantPermissions(["notifications"], { origin: BASE_URL });
  await page.addInitScript(standInPushService);

  await page.goto("/settings");

  const toggle = page.getByRole("switch", {
    // Both halves: heard on its own, "on this device" does not say what is.
    name: `${sk.settings.notifications.title} ${sk.settings.notifications.device}`,
  });
  // A reused local dev server started without VAPID keys hides the switch —
  // playwright.config.ts. CI always starts its own, with keys. The switch only
  // appears once hydrated, so its absence is waited for rather than glanced at.
  const offered = await toggle
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(
    !process.env.CI && !offered,
    "Dev server on :3100 has no VAPID keys; restart it or let Playwright start one.",
  );
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => subscriptionsOf(world.giver.userId)).toBe(1);

  await page
    .getByRole("button", {
      name: sk.account.label.replace("{name}", world.giver.name),
    })
    .click();
  await page.getByRole("menuitem", { name: sk.account.signOut }).click();

  await expect(page).toHaveURL(`${BASE_URL}/`);
  await expect.poll(() => subscriptionsOf(world.giver.userId)).toBe(0);
});
