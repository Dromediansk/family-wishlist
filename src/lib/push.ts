import { createTranslator } from "next-intl";

import type { Locale } from "@/i18n/config";
import { activityHref } from "@/lib/activity";
import type { GroupId, UserId } from "@/lib/ids";
import type { ActivityItem } from "@/lib/types";

import en from "../../messages/en.json";
import sk from "../../messages/sk.json";

/**
 * The pure half of push notifications: who may be told about an action, and
 * what a notification says. Free of Supabase, Next.js and `web-push`, so both
 * are unit tested directly (push.test.ts).
 * docs/decisions/push-notifications.md
 */

/** What a service worker is handed to show. Nothing else crosses the wire. */
export type PushMessage = {
  title: string;
  body: string;
  url: string;
  tag: string;
};

/**
 * Something that just happened, as the action that did it names it: the row
 * it wrote, the people involved — exactly who must never be told about it —
 * and, for a new wish, the groups it was tagged for.
 */
export type PushEvent =
  | { kind: "wish-added"; wishId: string; ownerId: UserId; groupIds: GroupId[] }
  | { kind: "wish-claimed"; wishId: string; ownerId: UserId; claimerId: UserId }
  | {
      kind: "wish-fulfilled";
      recordId: string;
      ownerId: UserId;
      giverId: UserId;
    }
  | { kind: "member-joined"; groupId: GroupId; memberId: UserId };

/**
 * PRIVACY-RULE: a claim is never pushed to the owner of the wish.
 *
 * Who among `candidates` — the people with a subscription in the groups the
 * action touched — may be told. Nobody hears about their own action, the owner
 * never hears about a claim, and a handed-over gift goes to its owner alone.
 *
 * This only narrows; it never widens. Each survivor still has to have the
 * event appear in their own bell (`getActivityItemFor`) before anything is sent.
 */
export function pushRecipients(
  event: PushEvent,
  candidates: readonly UserId[],
): UserId[] {
  const unique = [...new Set(candidates)];

  switch (event.kind) {
    case "wish-added":
      return unique.filter((id) => id !== event.ownerId);
    case "wish-claimed":
      return unique.filter(
        (id) => id !== event.ownerId && id !== event.claimerId,
      );
    case "wish-fulfilled":
      // The giver pressed the button, so the owner is the only one left.
      return unique.filter(
        (id) => id === event.ownerId && id !== event.giverId,
      );
    case "member-joined":
      return unique.filter((id) => id !== event.memberId);
  }
}

const CATALOGUES = { sk, en } as const;

/**
 * PRIVACY-RULE: a claim's notification names neither the wish nor the
 * claimer.
 *
 * A notification is read on a lock screen, and the owner may be the one
 * glancing at it. So a reservation always takes the bell's hidden form —
 * *Pre: {owner} · Rezervované* — even for a reader the bell would tell more.
 * The full line stays in the bell, behind the reader's own unlock.
 *
 * The same strings as the bell, the same link target, and a `tag` that lets a
 * later push about the same thing replace an earlier one.
 */
export function pushFor(item: ActivityItem, locale: Locale): PushMessage {
  const t = createTranslator({
    locale,
    messages: CATALOGUES[locale],
    namespace: "activity",
  });
  const url = activityHref(item);
  const lines = (...parts: string[]) => parts.join("\n");

  switch (item.kind) {
    case "wish-added":
      return {
        title: t("wishAdded"),
        body: lines(item.title, `${item.owner.name} · ${item.group.name}`),
        url,
        tag: `${item.kind}:${item.wishId}`,
      };

    case "wish-claimed":
      return {
        title: t("wishClaimed"),
        body: t("wishClaimedDetailHidden", { owner: item.owner.name }),
        url,
        tag: `${item.kind}:${item.wishId}`,
      };

    case "wish-fulfilled":
      return {
        title: t("wishFulfilled"),
        body: lines(
          item.title,
          t("wishFulfilledDetail", {
            giver: item.giverName,
            owner: item.ownerName,
          }),
        ),
        url,
        // The wish row is gone by now; the record is what this is about.
        tag: `${item.kind}:${item.id}`,
      };

    case "member-joined":
      return {
        title: t("memberJoined"),
        body: lines(item.member.name, item.group.name),
        url,
        tag: `${item.kind}:${item.member.id}:${item.group.id}`,
      };
  }
}

/**
 * The browsers' own push services. The server POSTs to every saved endpoint on
 * every event, so an endpoint anywhere else would let any member point that
 * traffic at a host of their choosing.
 */
const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com", // Chrome, Android, Opera, Samsung Internet, Brave
  "push.services.mozilla.com", // Firefox
  "push.apple.com", // Safari, iOS
  "notify.windows.com", // Edge
];

/**
 * Whether a browser's endpoint belongs to a real push service. `.test` hosts
 * are let through only where `allowTestHosts` says so — outside production,
 * for the e2e stand-in push service. The TLD is reserved and never resolves.
 */
export function isPushServiceEndpoint(
  endpoint: string,
  allowTestHosts: boolean,
): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;

  const host = url.hostname;
  if (allowTestHosts && host.endsWith(".test")) return true;
  return PUSH_SERVICE_HOSTS.some(
    (service) => host === service || host.endsWith(`.${service}`),
  );
}
