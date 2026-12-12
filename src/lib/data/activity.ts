import "server-only";

import { cache } from "react";

import {
  ACTIVITY_COLUMNS,
  ACTIVITY_LIMIT,
  activityFloor,
  activityWindowStart,
  countUnseen,
  labelGroup,
  mergeActivity,
  toAddedActivity,
  toClaimActivity,
  toFulfilledActivity,
  toJoinedActivity,
  type AddedActivityRow,
  type ClaimActivityRow,
  type MembershipActivityRow,
} from "@/lib/activity";
import { getPeerGroups, getPeerNames } from "@/lib/data/members";
import {
  FULFILLED_ACTIVITY_COLUMNS,
  type FulfilledActivityRow,
} from "@/lib/fulfilled";
import { asGroupId, asUserId, type GroupId, type UserId } from "@/lib/ids";
import { getSupabase } from "@/lib/supabase";
import type { ActivityItem, GroupRef, Viewer } from "@/lib/types";
import {
  WISH_GROUPS_SCOPE,
  embeddedGroupIds,
  type WishGroupsEmbed,
} from "@/lib/wishes";

/**
 * The activity feed: four reads over rows that already exist, merged per
 * viewer. Nothing is written when something happens, so there is no event table
 * here and no fan-out — the redaction is applied at read time, by the same pure
 * functions every other read uses.
 *
 * docs/superpowers/specs/2026-09-16-activity-feed-design.md
 */

export type ActivityFeed = {
  items: ActivityItem[];
  unseen: number;
};

const EMPTY: ActivityFeed = { items: [], unseen: 0 };

/** Everyone the viewer can see, themselves excluded — nobody's own news. */
function othersVisibleTo(viewer: Viewer): string[] {
  return [...viewer.peers].filter((id) => id !== viewer.userId);
}

/** When this account arrived, and when it last opened the bell. */
type ActivityMarks = { activity_from: string; activity_seen_at: string | null };

/**
 * The reader's two moments, or null when the column pair is not there yet.
 *
 * Its own read rather than two columns on `getViewer`: the viewer is built on
 * every request by every page, and only the header wants these. Keeping them
 * here is also what confines the soft failure below to the bell — in
 * `getViewer` the same missing column would take every page down with it.
 *
 * The one soft failure in `src/lib/data/` — every other read here throws, and
 * must. Migrations reach production by hand, so this code can ship a request
 * ahead of `0012_activity_seen.sql`, and until it lands this select errors.
 * Null degrades to a silent bell (`getActivity` returns `EMPTY`): with no floor
 * on record there is no way to tell what predates the reader, and reporting
 * everything is the one answer we know to be wrong. That makes this swallow
 * indistinguishable from "nothing happened lately", which is exactly why it is
 * scoped to this one statement and why the four feed reads still throw — one of
 * those failing is a mis-scoped privacy filter, not an empty bell. Remove this
 * once 0012 is applied.
 */
async function activityMarks(viewer: Viewer): Promise<ActivityMarks | null> {
  const { data, error } = await getSupabase()
    .from("app_users")
    .select("activity_from, activity_seen_at")
    .eq("id", viewer.userId)
    .maybeSingle();

  if (error || !data) return null;
  return data as ActivityMarks;
}

/**
 * The rows of one wish read, each already labelled with the group its line will
 * carry — or dropped, when it reaches none the reader may be shown.
 *
 * The scoping the two wish reads share, spelled once: to people the viewer can
 * see, away from the viewer's own list, and to a wish tagged for one of the
 * viewer's own groups. `WISH_GROUPS_SCOPE`'s `!inner` join narrows the embed
 * itself, not just which rows come back, so `ACTIVITY_LIMIT` is spent on rows
 * the viewer could see in the first place rather than on ones `labelGroup`
 * would go on to discard. `labelGroup` still runs afterwards for the
 * owner-has-since-left check the query cannot express, because nothing prunes
 * `wish_groups` when a membership goes.
 *
 * Split in two so the caller can issue `query` in the same round as every other
 * read and `label` once `peerGroups` is in hand: the query needs neither.
 */
function wishActivityQuery(
  viewer: Viewer,
  columns: string,
  timeColumn: string,
  since: string,
  others: string[],
) {
  return getSupabase()
    .from("wishes")
    .select(`${columns}, ${WISH_GROUPS_SCOPE}`)
    .in("owner_user_id", others)
    .in(
      "wish_groups.group_id",
      viewer.groups.map((group) => group.id),
    )
    .gte(timeColumn, since)
    .order(timeColumn, { ascending: false })
    .limit(ACTIVITY_LIMIT);
}

type Labelled<Row> = { row: Row & { owner_user_id: UserId }; group: GroupRef };

function labelRows<Row extends { owner_user_id: string }>(
  rows: (Row & WishGroupsEmbed)[],
  viewer: Viewer,
  peerGroups: ReadonlyMap<UserId, ReadonlySet<GroupId>>,
): Labelled<Row>[] {
  const labelled: Labelled<Row>[] = [];

  for (const { wish_groups, ...rest } of rows) {
    const row = rest as unknown as Row;
    const owner = asUserId(row.owner_user_id);
    const group = labelGroup(
      embeddedGroupIds(wish_groups),
      peerGroups.get(owner) ?? new Set<GroupId>(),
      viewer.groups,
    );
    if (group) labelled.push({ row: { ...row, owner_user_id: owner }, group });
  }

  return labelled;
}

/** Wishes added to a list the viewer can read. */
function addedWishesQuery(viewer: Viewer, since: string, others: string[]) {
  return wishActivityQuery(
    viewer,
    ACTIVITY_COLUMNS.added,
    "created_at",
    since,
    others,
  );
}

/**
 * PRIVACY-RULE: `.neq("owner_user_id", …)` is what makes this a non-owner
 * -serving path, and therefore what makes selecting `claimed_by_user_id` here
 * legal at all. It stays spelled out here rather than inside
 * `wishActivityQuery`, where a shared builder would hide it from the audit.
 *
 * Reservations made on lists the viewer can read. The filter below is the first
 * of two; `toClaimActivity` refuses the viewer's own wish a second time, so
 * neither one alone is load-bearing. docs/decisions/privacy-rule.md
 */
function claimedWishesQuery(viewer: Viewer, since: string, others: string[]) {
  return wishActivityQuery(
    viewer,
    ACTIVITY_COLUMNS.claimed,
    "claimed_at",
    since,
    others,
  )
    .neq("owner_user_id", viewer.userId)
    .neq("claimed_by_user_id", viewer.userId)
    .not("claimed_by_user_id", "is", null);
}

/**
 * Gifts handed over that the viewer was one half of. Both names and the group
 * names are snapshots on the record, so nothing is joined and nothing here can
 * outlive a group.
 */
function fulfilledGiftsQuery(viewer: Viewer, since: string) {
  return getSupabase()
    .from("fulfilled_wishes")
    .select(FULFILLED_ACTIVITY_COLUMNS)
    .or(`owner_id.eq.${viewer.userId},giver_id.eq.${viewer.userId}`)
    .gte("fulfilled_at", since)
    .order("fulfilled_at", { ascending: false })
    .limit(ACTIVITY_LIMIT);
}

/** People who joined one of the viewer's groups. No privacy surface. */
function joinedMembersQuery(viewer: Viewer, since: string) {
  return getSupabase()
    .from("memberships")
    .select("user_id, group_id, name, created_at")
    .in(
      "group_id",
      viewer.groups.map((group) => group.id),
    )
    .neq("user_id", viewer.userId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(ACTIVITY_LIMIT);
}

type JoinedRow = {
  user_id: string;
  group_id: string;
  name: string;
  created_at: string;
};

/** Every query above hands back `{ data, error }`; this is the one unwrapping. */
function rowsOf<Row>({
  data,
  error,
}: {
  data: unknown;
  error: { message: string } | null;
}): Row[] {
  if (error) throw error;
  return (data ?? []) as Row[];
}

function mapAdded(
  rows: (AddedActivityRow & WishGroupsEmbed)[],
  viewer: Viewer,
  names: ReadonlyMap<UserId, string>,
  peerGroups: ReadonlyMap<UserId, ReadonlySet<GroupId>>,
): ActivityItem[] {
  return labelRows<AddedActivityRow>(rows, viewer, peerGroups).map(
    ({ row, group }) => toAddedActivity(row, names, group),
  );
}

function mapClaimed(
  rows: (ClaimActivityRow & WishGroupsEmbed)[],
  viewer: Viewer,
  names: ReadonlyMap<UserId, string>,
  peerGroups: ReadonlyMap<UserId, ReadonlySet<GroupId>>,
): (ActivityItem | null)[] {
  return labelRows<ClaimActivityRow>(rows, viewer, peerGroups).map(
    ({ row, group }) =>
      toClaimActivity(
        {
          ...row,
          claimed_by_user_id: row.claimed_by_user_id
            ? asUserId(row.claimed_by_user_id)
            : null,
        },
        viewer.userId,
        viewer.peers,
        names,
        group,
      ),
  );
}

function mapFulfilled(
  rows: FulfilledActivityRow[],
  viewer: Viewer,
): ActivityItem[] {
  return rows.map((row) => toFulfilledActivity(row, viewer.userId));
}

function mapJoined(rows: JoinedRow[], viewer: Viewer): (ActivityItem | null)[] {
  // Through a map rather than a `find` per row, same as `GroupTags`.
  const groupsById = new Map(viewer.groups.map((group) => [group.id, group]));
  return rows.map((row) =>
    toJoinedActivity(
      {
        ...row,
        user_id: asUserId(row.user_id),
        group_id: asGroupId(row.group_id),
      } satisfies MembershipActivityRow,
      groupsById,
    ),
  );
}

/**
 * What happened in the viewer's groups lately, and how much of it is new.
 *
 * `cache`d because the header renders once per request but Next may ask twice
 * while streaming the Suspense boundary it sits behind.
 *
 * Every read rides one round: the two wish queries need `names` and
 * `peerGroups` only to *map* their rows, not to build their filters, so making
 * them wait behind that round would buy a second trip for nothing. The reader's
 * arrival rides it too, and so reaches `mergeActivity` as a floor over the rows
 * rather than a `since` in the four queries: each query orders newest-first, so
 * everything the floor drops is older than everything it keeps, and flooring
 * after a query's own `limit` gives the same list as flooring inside it. The
 * price is rows fetched and then dropped — paid, rather than waiting a round
 * for a marker that never moves.
 */
export const getActivity = cache(
  async (viewer: Viewer): Promise<ActivityFeed> => {
    if (viewer.groups.length === 0) return EMPTY;

    const others = othersVisibleTo(viewer);
    const since = activityWindowStart(new Date());
    const hasOthers = others.length > 0;

    const names = getPeerNames(viewer);
    const peerGroups = getPeerGroups(viewer);

    const [marks, fulfilledResult, joinedResult, addedResult, claimedResult] =
      await Promise.all([
        activityMarks(viewer),
        fulfilledGiftsQuery(viewer, since),
        joinedMembersQuery(viewer, since),
        hasOthers ? addedWishesQuery(viewer, since, others) : null,
        hasOthers ? claimedWishesQuery(viewer, since, others) : null,
      ]);

    if (!marks) return EMPTY;

    const added = addedResult
      ? mapAdded(rowsOf(addedResult), viewer, names, peerGroups)
      : [];
    const claimed = claimedResult
      ? mapClaimed(rowsOf(claimedResult), viewer, names, peerGroups)
      : [];
    const fulfilled = mapFulfilled(rowsOf(fulfilledResult), viewer);
    const joined = mapJoined(rowsOf(joinedResult), viewer);

    const items = mergeActivity(
      [added, claimed, fulfilled, joined],
      activityFloor(since, marks.activity_from),
    );
    return { items, unseen: countUnseen(items, marks.activity_seen_at) };
  },
);

/**
 * One thing that just happened, named by the action that did it. Push works
 * the other way round from the bell — an action decides whom to tell — so it
 * names the row it wrote and asks each recipient's feed for just that row.
 */
export type ActivityEvent =
  | { kind: "wish-added"; wishId: string }
  | { kind: "wish-claimed"; wishId: string }
  | { kind: "wish-fulfilled"; recordId: string }
  | { kind: "member-joined"; groupId: GroupId; memberId: UserId };

/**
 * PRIVACY-RULE: the line this reader's own bell would show for one event, or
 * null when their bell would show none — the claim query with both of its
 * filters, and `toClaimActivity` after it, exactly as `getActivity` runs them.
 *
 * Every query here is the bell's own, narrowed by one `.eq` to the row the
 * action just wrote, so a push can never say more than the bell, or say it to
 * somebody the bell would not. docs/decisions/push-notifications.md
 */
export async function getActivityItem(
  viewer: Viewer,
  event: ActivityEvent,
): Promise<ActivityItem | null> {
  if (viewer.groups.length === 0) return null;

  const since = activityWindowStart(new Date());
  const others = othersVisibleTo(viewer);

  switch (event.kind) {
    case "wish-added": {
      if (others.length === 0) return null;
      const rows = rowsOf<AddedActivityRow & WishGroupsEmbed>(
        await addedWishesQuery(viewer, since, others).eq("id", event.wishId),
      );
      return (
        mapAdded(
          rows,
          viewer,
          getPeerNames(viewer),
          getPeerGroups(viewer),
        )[0] ?? null
      );
    }
    case "wish-claimed": {
      if (others.length === 0) return null;
      const rows = rowsOf<ClaimActivityRow & WishGroupsEmbed>(
        await claimedWishesQuery(viewer, since, others).eq("id", event.wishId),
      );
      return (
        mapClaimed(
          rows,
          viewer,
          getPeerNames(viewer),
          getPeerGroups(viewer),
        )[0] ?? null
      );
    }
    case "wish-fulfilled": {
      const rows = rowsOf<FulfilledActivityRow>(
        await fulfilledGiftsQuery(viewer, since).eq("id", event.recordId),
      );
      return mapFulfilled(rows, viewer)[0] ?? null;
    }
    case "member-joined": {
      const rows = rowsOf<JoinedRow>(
        await joinedMembersQuery(viewer, since)
          .eq("group_id", event.groupId)
          .eq("user_id", event.memberId),
      );
      return mapJoined(rows, viewer)[0] ?? null;
    }
  }
}
