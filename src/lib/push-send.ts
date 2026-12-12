import "server-only";

import { after } from "next/server";
import webpush, { WebPushError } from "web-push";

import { getActivityItemFor } from "@/lib/data/activity";
import { groupIdsOf } from "@/lib/data/members";
import {
  forgetDeadSubscription,
  membersOf,
  subscriptionsOf,
  type StoredSubscription,
} from "@/lib/data/push";
import type { UserId } from "@/lib/ids";
import { pushFor, pushRecipients, type PushEvent } from "@/lib/push";

/**
 * Sending Web Push. A separate channel from the live ping, which stays empty:
 * this one carries words, so it is worded per recipient by the bell's own
 * mappers and sent only where that recipient's bell would say the same thing.
 * docs/decisions/push-notifications.md
 */

/** The VAPID trio, or null when push is switched off for this deployment. */
function vapidDetails() {
  const subject = process.env.VAPID_SUBJECT;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  return subject && publicKey && privateKey
    ? { subject, publicKey, privateKey }
    : null;
}

/** Everyone who could be told, before `pushRecipients` narrows it. */
async function candidatesFor(event: PushEvent): Promise<UserId[]> {
  switch (event.kind) {
    case "wish-added":
      return membersOf(event.groupIds);
    case "wish-claimed":
      // Readers of that list: everyone who shares a group with its owner.
      return membersOf(await groupIdsOf(event.ownerId));
    case "wish-fulfilled":
      return [event.ownerId];
    case "member-joined":
      return membersOf([event.groupId]);
  }
}

/**
 * Tell whoever should hear about an action that already succeeded — after the
 * response, so a slow or failing push service can neither delay nor fail it.
 * Without all three VAPID variables this is a silent no-op.
 */
export function schedulePush(event: PushEvent): void {
  const vapid = vapidDetails();
  if (!vapid) return;
  after(() => dispatch(event, vapid));
}

type Vapid = NonNullable<ReturnType<typeof vapidDetails>>;

async function dispatch(event: PushEvent, vapid: Vapid): Promise<void> {
  try {
    const subscriptions = await subscriptionsOf(
      pushRecipients(event, await candidatesFor(event)),
    );

    await Promise.all(
      [...subscriptions].map(([userId, subs]) =>
        sendTo(userId, subs, event, vapid),
      ),
    );
  } catch (error) {
    // The write already happened; a push is a courtesy on top of it.
    console.warn("Push dispatch failed:", error);
  }
}

/** One recipient: their own bell line for this event, or nothing at all. */
async function sendTo(
  userId: UserId,
  subs: readonly StoredSubscription[],
  event: PushEvent,
  vapid: Vapid,
): Promise<void> {
  try {
    const item = await getActivityItemFor(userId, event);
    if (!item) return;

    await Promise.all(
      subs.map((sub) =>
        deliver(sub, JSON.stringify(pushFor(item, sub.locale)), vapid),
      ),
    );
  } catch (error) {
    console.warn("Push to one recipient failed:", error);
  }
}

async function deliver(sub: StoredSubscription, payload: string, vapid: Vapid) {
  try {
    await webpush.sendNotification(sub.subscription, payload, {
      vapidDetails: vapid,
      // A day: a gift list is not urgent, and a phone off overnight should
      // still hear about it in the morning.
      TTL: 60 * 60 * 24,
    });
  } catch (error) {
    // Gone for good — unsubscribed, or the browser data was cleared.
    if (
      error instanceof WebPushError &&
      (error.statusCode === 404 || error.statusCode === 410)
    ) {
      await forgetDeadSubscription(sub.subscription.endpoint);
      return;
    }
    console.warn("Push delivery failed:", error);
  }
}
