import { defineConfig, devices } from "@playwright/test";
import webpush from "web-push";

import { BASE_URL, PORT } from "./e2e/fixtures/stack";

/**
 * Journeys against the local Docker stack. What belongs here and what does not:
 * docs/decisions/testing.md
 *
 * The env files are loaded by hand because Playwright is not `next dev` and
 * does not read them. Only the development pair is ever loaded — the fixtures
 * hold service_role, and .env.production.local must not be reachable from a
 * test run even by accident.
 */
for (const file of [".env.development", ".env.development.local"]) {
  try {
    process.loadEnvFile(file);
  } catch {
    // .env.development.local is optional; .env.development is committed.
  }
}

/*
 * Push is off without VAPID keys, and the notifications journey needs it on.
 * A throwaway pair per run, handed to the dev server below: nothing is ever
 * delivered with it, so there is nothing worth committing.
 * docs/decisions/push-notifications.md
 */
if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
  const keys = webpush.generateVAPIDKeys();
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:e2e@localhost";
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    /* The invite link only ever exists in the clipboard — src/components/invites.tsx. */
    permissions: ["clipboard-read", "clipboard-write"],
    /*
     * Chromium otherwise sends the operator's OS locale as Accept-Language,
     * which src/i18n/config.ts#pickLocale honors — so a run's language, and
     * therefore sk.login.signIn matching, would depend on the machine it runs
     * on rather than the app's own Slovak default.
     */
    locale: "sk-SK",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    /* The stated primary reader is a grandparent on a phone. */
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT}`,
    url: BASE_URL,
    /*
     * Locally, reuse whatever is already on :3100; on CI insist on our own.
     * A reused server never got the throwaway VAPID keys above, so unless
     * .env.development.local sets its own, it hides the notifications switch
     * and notifications.spec.ts skips itself rather than fail.
     */
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
