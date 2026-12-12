"use server";

import { getLocale } from "next-intl/server";
import { z } from "zod";

import { firstIssue, getErrorText } from "@/i18n/errors";
import { getViewer } from "@/lib/data/access";
import { deletePushSubscription, savePushSubscription } from "@/lib/data/push";
import { isPushServiceEndpoint } from "@/lib/push";
import type { ActionResult } from "@/lib/types";

/*
 * The fourth exception to the Server Action checklist, after `syncFromLive`,
 * `setLocale` and `saveGroupNote`: **no `notifyChanged`** and no
 * `revalidatePath`. Which browser gets this account's notifications changes
 * nobody's screen, the caller's included. docs/decisions/push-notifications.md
 *
 * Message keys, not sentences. docs/decisions/language.md
 */
const endpointSchema = z
  .url({ protocol: /^https$/, error: "pushInvalid" })
  .max(2048, "pushInvalid");

/** Outside production the e2e stand-in push service sits on a `.test` host. */
const allowTestHosts = process.env.NODE_ENV !== "production";

const subscriptionSchema = z.object({
  endpoint: endpointSchema.refine(
    (endpoint) => isPushServiceEndpoint(endpoint, allowTestHosts),
    "pushInvalid",
  ),
  keys: z.object({
    p256dh: z.string().min(1, "pushInvalid").max(512, "pushInvalid"),
    auth: z.string().min(1, "pushInvalid").max(512, "pushInvalid"),
  }),
});

/**
 * PRIVACY-RULE: this browser's subscription belongs to whoever is signed in
 * now — the upsert moves it off any previous account.
 *
 * Called on opt-in and again on every app load while signed in, which is what
 * keeps a shared device from receiving another account's pushes. The locale
 * saved is the one this request renders in — the same source `setLocale`
 * writes.
 */
export async function subscribePush(
  subscription: unknown,
): Promise<ActionResult> {
  const text = await getErrorText();

  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: text("signInFirst") };

  const parsed = subscriptionSchema.safeParse(subscription);
  if (!parsed.success) {
    const issue = firstIssue(parsed.error);
    return { ok: false, error: text(issue.key, issue.params), final: true };
  }

  try {
    await savePushSubscription(viewer, parsed.data, await getLocale());
  } catch {
    return { ok: false, error: text("pushSaveFailed") };
  }
  return { ok: true };
}

/**
 * PRIVACY-RULE: signing out forgets this browser, so the next account on it
 * does not inherit the previous one's notifications.
 *
 * The `WHERE` clause holds both the endpoint and the caller, so nobody can
 * delete another account's row. Nothing to delete is already the state asked
 * for, so it is not an error.
 */
export async function unsubscribePush(
  endpoint: unknown,
): Promise<ActionResult> {
  const text = await getErrorText();

  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: text("signInFirst") };

  const parsed = endpointSchema.safeParse(endpoint);
  if (!parsed.success) {
    const issue = firstIssue(parsed.error);
    return { ok: false, error: text(issue.key, issue.params), final: true };
  }

  try {
    await deletePushSubscription(viewer, parsed.data);
  } catch {
    return { ok: false, error: text("pushSaveFailed") };
  }
  return { ok: true };
}
