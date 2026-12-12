import "server-only";

import { DEFAULT_LOCALE, isLocale, type Locale } from "@/i18n/config";
import { asUserId, type GroupId, type UserId } from "@/lib/ids";
import { getSupabase } from "@/lib/supabase";
import type { Viewer } from "@/lib/types";

/**
 * Every read and write of `push_subscriptions`. Nothing else touches the
 * table; RLS is on with no policies, as everywhere.
 * docs/decisions/push-notifications.md
 */

/** A browser's subscription, as `PushSubscription.toJSON()` hands it over. */
export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

/** Already in the shape `web-push` sends to, plus the language to word it in. */
export type StoredSubscription = {
  subscription: PushSubscriptionInput;
  locale: Locale;
};

/** One account rarely has more than a few browsers; the oldest beyond this go. */
const MAX_SUBSCRIPTIONS_PER_USER = 10;

/**
 * PRIVACY-RULE: the browser's subscription becomes the caller's, whoever held
 * it before.
 *
 * `endpoint` is unique, so the upsert moves the row to the account signed in
 * now. Called on every app load as well as on opt-in, which is what stops a
 * shared device from receiving a previous account's pushes — including claims
 * on the new account's own wishes. docs/decisions/push-notifications.md
 */
export async function savePushSubscription(
  viewer: Viewer,
  subscription: PushSubscriptionInput,
  locale: Locale,
): Promise<void> {
  const { error } = await getSupabase().from("push_subscriptions").upsert(
    {
      user_id: viewer.userId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      locale,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );

  if (error) throw error;

  await trimSubscriptions(viewer.userId);
}

/** Keep only the caller's most recently re-sent browsers. */
async function trimSubscriptions(userId: UserId): Promise<void> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("endpoint")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .range(MAX_SUBSCRIPTIONS_PER_USER, MAX_SUBSCRIPTIONS_PER_USER + 99);

  if (error) throw error;
  const stale = ((data ?? []) as { endpoint: string }[]).map(
    (row) => row.endpoint,
  );
  if (stale.length === 0) return;

  const { error: deleteError } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .in("endpoint", stale);

  if (deleteError) throw deleteError;
}

/**
 * Forget one browser — the caller's own row only. A row that is already gone,
 * or belongs to somebody else, is left as it is: the caller asked for this
 * browser to stop hearing about *them*, and it does.
 */
export async function deletePushSubscription(
  viewer: Viewer,
  endpoint: string,
): Promise<void> {
  const { error } = await getSupabase()
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .eq("user_id", viewer.userId);

  if (error) throw error;
}

/**
 * The push service said this endpoint is dead (404/410). Takes no `Viewer`:
 * the endpoint was read from this table a moment ago, not from a request.
 */
export async function forgetDeadSubscription(endpoint: string): Promise<void> {
  const { error } = await getSupabase()
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint);

  if (error) throw error;
}

type SubscriptionRow = {
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  locale: string;
};

/**
 * Everybody with a subscription among these accounts, grouped by account.
 * Who these accounts are is the caller's question; this only answers which
 * of them can be reached.
 */
export async function subscriptionsOf(
  userIds: readonly UserId[],
): Promise<Map<UserId, StoredSubscription[]>> {
  const byUser = new Map<UserId, StoredSubscription[]>();
  if (userIds.length === 0) return byUser;

  const { data, error } = await getSupabase()
    .from("push_subscriptions")
    .select("user_id, endpoint, p256dh, auth, locale")
    .in("user_id", [...userIds]);

  if (error) throw error;

  for (const row of (data ?? []) as SubscriptionRow[]) {
    const userId = asUserId(row.user_id);
    const list = byUser.get(userId) ?? [];
    list.push({
      subscription: {
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      },
      locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE,
    });
    byUser.set(userId, list);
  }
  return byUser;
}

/** Every account in any of these groups. Takes branded ids, like `groupIdsOf`. */
export async function membersOf(
  groupIds: readonly GroupId[],
): Promise<UserId[]> {
  if (groupIds.length === 0) return [];

  const { data, error } = await getSupabase()
    .from("memberships")
    .select("user_id")
    .in("group_id", [...groupIds]);

  if (error) throw error;

  // Somebody in two of these groups comes back twice; `pushRecipients` dedupes.
  return ((data ?? []) as { user_id: string }[]).map((row) =>
    asUserId(row.user_id),
  );
}
