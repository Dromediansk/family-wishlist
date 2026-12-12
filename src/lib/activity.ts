import { snapshotGroupNames, type FulfilledActivityRow } from "@/lib/fulfilled";
import type { GroupId, UserId } from "@/lib/ids";
import type { ActivityItem, GroupRef } from "@/lib/types";
import { liveWishGroups, revealClaimer, wishGroupTags } from "@/lib/visibility";

/**
 * The pure half of the activity feed: the window, the merge, and the two
 * mappers that decide what a reader is told. Free of Supabase and Next.js
 * imports so the privacy rule can be unit tested directly (activity.test.ts) —
 * the same shape as `wishes.ts` beside `data/wishes.ts`.
 *
 * docs/superpowers/specs/2026-09-16-activity-feed-design.md
 */

/** How far back the feed looks, whatever the reader's last visit was. */
const ACTIVITY_WINDOW_DAYS = 7;

/** The most rows the dropdown ever holds, so the badge cannot exceed it either. */
export const ACTIVITY_LIMIT = 20;

/** Columns each wish read selects. Spelled here so the two queries cannot drift. */
export const ACTIVITY_COLUMNS = {
  added: "id, title, owner_user_id, created_at",
  /**
   * PRIVACY-RULE: selects `claimed_by_user_id`, which is legal here only
   * because every caller pairs it with `.neq("owner_user_id", viewer)` and
   * `toClaimActivity` refuses the row a second time. Removing either makes this
   * an owner-serving path. docs/decisions/privacy-rule.md
   */
  claimed: "id, title, owner_user_id, claimed_by_user_id, claimed_at",
} as const;

export type AddedActivityRow = {
  id: string;
  title: string;
  owner_user_id: UserId;
  created_at: string;
};

export type ClaimActivityRow = {
  id: string;
  title: string;
  owner_user_id: UserId;
  claimed_by_user_id: UserId | null;
  claimed_at: string | null;
};

const MS_PER_DAY = 86_400_000;

/** The oldest moment the window reaches, as an ISO string a query can compare. */
export function activityWindowStart(now: Date): string {
  return new Date(
    now.getTime() - ACTIVITY_WINDOW_DAYS * MS_PER_DAY,
  ).toISOString();
}

/**
 * The oldest moment the feed reports to *this* reader: the later of the window
 * and their own arrival (`app_users.activity_from`). What keeps rows that
 * predate the reader from ever becoming events — not merely seen ones.
 *
 * Takes the window start the caller already holds, and answers in epoch
 * milliseconds because nothing compares the result as a string: `activity_from`
 * arrives in Postgres's spelling and the window in `toISOString`'s, so lexical
 * order between them is a coincidence. Why the arrival and not
 * `activity_seen_at`: `0012_activity_seen.sql`.
 */
export function activityFloor(windowStart: string, from: string): number {
  return Math.max(Date.parse(windowStart), Date.parse(from));
}

/**
 * Which group a wish's row is labelled with, or null when it reaches none the
 * reader may be shown.
 *
 * Two narrowings, both existing: `liveWishGroups` drops a tag naming a group
 * the owner has since left — nothing prunes `wish_groups` when a membership
 * goes — and `wishGroupTags` keeps only the viewer's own, in the viewer's own
 * order, which is the order the switcher and `preferredName` already use.
 */
export function labelGroup(
  wishGroupIds: readonly GroupId[],
  ownerGroupIds: ReadonlySet<GroupId>,
  viewerGroups: readonly GroupRef[],
): GroupRef | null {
  const live = liveWishGroups([...wishGroupIds], ownerGroupIds);
  return wishGroupTags(live, viewerGroups)[0] ?? null;
}

export function toAddedActivity(
  row: AddedActivityRow,
  names: ReadonlyMap<UserId, string>,
  group: GroupRef,
): ActivityItem {
  return {
    kind: "wish-added",
    at: row.created_at,
    wishId: row.id,
    title: row.title,
    owner: { id: row.owner_user_id, name: names.get(row.owner_user_id) ?? "?" },
    group,
  };
}

/**
 * PRIVACY-RULE: a claim on the viewer's own wish never becomes an item.
 *
 * The second of the two filters that hold the one rule here. The first is the
 * `.neq("owner_user_id", …)` in the query; this one repeats it in the tested
 * half, so a query later rewritten without it still cannot leak. The claimer's
 * name is narrowed by `revealClaimer`, exactly as `toViewerWish` narrows it.
 * docs/decisions/privacy-rule.md
 */
export function toClaimActivity(
  row: ClaimActivityRow,
  viewerId: UserId,
  peers: ReadonlySet<UserId>,
  names: ReadonlyMap<UserId, string>,
  group: GroupRef,
): ActivityItem | null {
  if (row.owner_user_id === viewerId) return null;

  const claimer = row.claimed_by_user_id;
  // claim_consistent guarantees both or neither; a released claim has neither
  // and has nothing left to report.
  if (claimer === null || row.claimed_at === null) return null;

  // Your own reservation is not news to you.
  if (claimer === viewerId) return null;

  return {
    kind: "wish-claimed",
    at: row.claimed_at,
    wishId: row.id,
    title: row.title,
    owner: { id: row.owner_user_id, name: names.get(row.owner_user_id) ?? "?" },
    group,
    claimer: revealClaimer(peers, claimer)
      ? { id: claimer, name: names.get(claimer) ?? "?" }
      : null,
  };
}

/**
 * A handed-over gift, as either half of it reads the record. The row was
 * fetched by `owner_id` or `giver_id`, so `viewerIsOwner` only picks which
 * history page the line links to.
 */
export function toFulfilledActivity(
  row: FulfilledActivityRow,
  viewerId: UserId,
): ActivityItem {
  return {
    kind: "wish-fulfilled",
    id: row.id,
    at: row.fulfilled_at,
    title: row.title,
    ownerName: row.owner_name,
    giverName: row.giver_name,
    groupNames: snapshotGroupNames(row),
    viewerIsOwner: row.owner_id === viewerId,
  };
}

export type MembershipActivityRow = {
  user_id: UserId;
  group_id: GroupId;
  name: string;
  created_at: string;
};

/**
 * Somebody joining one of the reader's groups, or null when the group is not
 * one of theirs. Resolving an id to its `GroupRef` rather than a guard: the
 * query's `.in("group_id", …)` already holds that.
 */
export function toJoinedActivity(
  row: MembershipActivityRow,
  groupsById: ReadonlyMap<GroupId, GroupRef>,
): ActivityItem | null {
  const group = groupsById.get(row.group_id);
  if (!group) return null;
  return {
    kind: "member-joined",
    at: row.created_at,
    // The membership row *is* the per-group label, so no name lookup.
    member: { id: row.user_id, name: row.name },
    group,
  };
}

/**
 * Where a line of the feed leads. The bell's row and a push's tap both go
 * here, so the two can never send a reader to different places.
 */
export function activityHref(item: ActivityItem): string {
  switch (item.kind) {
    case "wish-added":
    case "wish-claimed":
      return `/g/${item.group.id}/member/${item.owner.id}`;
    case "wish-fulfilled":
      return item.viewerIsOwner ? "/received" : "/buying/history";
    case "member-joined":
      return `/g/${item.group.id}/family`;
  }
}

/**
 * Every source folded into one list, newest first, floored, capped.
 *
 * Takes the nulls the mappers hand back rather than making four callers filter
 * them, and sorts on parsed timestamps rather than on the strings: the four
 * columns come from four tables, and lexical order across them is a coincidence
 * rather than a guarantee.
 *
 * `floor` is a parameter rather than a filter the caller applies afterwards, so
 * that assembling a feed and honouring the reader's arrival cannot come apart.
 * Why it is applied over the rows rather than as a bound in the queries that
 * fetched them: `getActivity`.
 */
export function mergeActivity(
  sources: readonly (readonly (ActivityItem | null)[])[],
  floor: number,
): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const source of sources) {
    // Strictly after: the moment of arrival is not itself something to report.
    for (const item of source)
      if (item && Date.parse(item.at) > floor) items.push(item);
  }

  return items
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, ACTIVITY_LIMIT);
}

/**
 * How many of these the reader has not seen. Null means they never looked, so
 * everything counts — which is honest only because `activityFloor` has already
 * kept anything predating their arrival out of `items`.
 */
export function countUnseen(
  items: readonly ActivityItem[],
  seenAt: string | null,
): number {
  if (seenAt === null) return items.length;
  const seen = Date.parse(seenAt);
  return items.filter((item) => Date.parse(item.at) > seen).length;
}

/**
 * A stable React key. The kind is part of it because one wish yields both an
 * "added" and a "claimed" row, and the timestamp because a member can rejoin a
 * group they once left.
 */
export function activityKey(item: ActivityItem): string {
  switch (item.kind) {
    case "wish-added":
    case "wish-claimed":
      return `${item.kind}:${item.wishId}:${item.at}`;
    case "wish-fulfilled":
      return `${item.kind}:${item.id}`;
    case "member-joined":
      return `${item.kind}:${item.member.id}:${item.group.id}:${item.at}`;
  }
}
