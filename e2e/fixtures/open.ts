import { expect, type Locator } from "@playwright/test";

/**
 * Presses `trigger` until `opened` appears. Straight after `page.goto` a button
 * is on screen before React has attached to it, and a click in that gap is
 * lost: Playwright sees a button, presses it, and waits for a dialog nobody was
 * asked for. Never presses again once `opened` is there, so a toggle stays open.
 */
export async function open(trigger: Locator, opened: Locator): Promise<void> {
  await expect(async () => {
    if (!(await opened.isVisible())) await trigger.click({ timeout: 1_000 });
    await expect(opened).toBeVisible({ timeout: 1_000 });
  }).toPass();
}
