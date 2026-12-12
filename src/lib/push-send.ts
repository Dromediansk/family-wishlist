import "server-only";

import { after } from "next/server";
import webpush, { WebPushError } from "web-push";

import { viewerFor } from "@/lib/data/access";
import { getActivityItem, type ActivityEvent } from "@/lib/data/activity";
import { groupIdsOf } from "@/lib/data/members";
import {
  forgetDeadSubscription,
  membersOf,
  subscriptionsOf,
  type StoredSubscription,
} from "@/lib/data/push";
import type { GroupId, UserId } from "@/lib/ids";
import { pushFor, pushRecipients, type PushTrigger } from "@/lib/push";

/**
 * Sending Web Push. A separate channel from the live ping, which stays empty:
 * this one carries words, so it is worded per recipient by the bell's own
 * mappers and sent only where that recipient's bell would say the same thing.
 * docs/decisions/push-notifications.md
 */

/** Push is optional: without all three keys it is a silent no-op. */
export function isPushConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
    process.env.VAPID_PRIVATE_KEY &&
    process.env.VAPID_SUBJECT,
  );
}

let vapidSet = false;

function ensureVapid() {
  if (vapidSet) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT!,
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  vapidSet = true;
}

/**
 * Who to consider before `pushRecipients` narrows it: the members of some
 * groups, everyone who shares a group with an owner, or one person.
 */
type Audience =
  { groups: readonly GroupId[] } | { ownerGroupsOf: UserId } | { only: UserId };

async function candidatesFor(audience: Audience): Promise<UserId[]> {
  if ("only" in audience) return [audience.only];
  if ("groups" in audience) return membersOf(audience.groups);
  return membersOf(await groupIdsOf(audience.ownerGroupsOf));
}

/**
 * Tell whoever should hear about an action that already succeeded — after the
 * response, so a slow or failing push service can neither delay nor fail it.
 */
export function schedulePush(
  trigger: PushTrigger,
  event: ActivityEvent,
  audience: Audience,
): void {
  if (!isPushConfigured()) return;
  after(() => dispatch(trigger, event, audience));
}

async function dispatch(
  trigger: PushTrigger,
  event: ActivityEvent,
  audience: Audience,
): Promise<void> {
  try {
    const subscriptions = await subscriptionsOf(
      pushRecipients(trigger, await candidatesFor(audience)),
    );

    await Promise.all(
      [...subscriptions].map(([userId, subs]) => sendTo(userId, subs, event)),
    );
  } catch (error) {
    // The write already happened; a push is a courtesy on top of it.
    console.warn("Push dispatch failed:", error);
  }
}

/**
 * One recipient: their own `Viewer`, their own bell line for this event, and
 * nothing at all when their bell would show nothing.
 */
async function sendTo(
  userId: UserId,
  subs: readonly StoredSubscription[],
  event: ActivityEvent,
): Promise<void> {
  try {
    const viewer = await viewerFor(userId);
    if (!viewer) return;

    const item = await getActivityItem(viewer, event);
    if (!item) return;

    await Promise.all(
      subs.map((sub) =>
        deliver(sub, JSON.stringify(pushFor(item, sub.locale))),
      ),
    );
  } catch (error) {
    console.warn("Push to one recipient failed:", error);
  }
}

async function deliver(sub: StoredSubscription, payload: string) {
  ensureVapid();
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      // A day: a gift list is not urgent, and a phone off overnight should
      // still hear about it in the morning.
      { TTL: 60 * 60 * 24 },
    );
  } catch (error) {
    // Gone for good — unsubscribed, or the browser data was cleared.
    if (
      error instanceof WebPushError &&
      (error.statusCode === 404 || error.statusCode === 410)
    ) {
      await forgetDeadSubscription(sub.endpoint);
      return;
    }
    console.warn("Push delivery failed:", error);
  }
}
