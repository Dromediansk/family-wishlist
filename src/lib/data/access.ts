import "server-only";

import { cache } from "react";

import { getErrorText, type ErrorKey } from "@/i18n/errors";
import {
  foldRoster,
  resolveAccess,
  seedPeers,
  type Access,
} from "@/lib/access";
import { asGroupId, asMembershipId, asUserId, type UserId } from "@/lib/ids";
import { getSupabase } from "@/lib/supabase";
import { getAuthUser } from "@/lib/supabase-auth";
import { toRole, type GroupContext, type Viewer } from "@/lib/types";
import { isGroupAdmin } from "@/lib/visibility";

/**
 * A to-one embed, which comes back as the row from some PostgREST versions and
 * as a one-element array from others. Never null on either: both joins here
 * follow a `not null` foreign key, so there is nothing to fall back to.
 */
type Embedded<Row> = Row | [Row];

function embedded<Row>(value: Embedded<Row>): Row {
  return Array.isArray(value) ? value[0] : value;
}

/** One of the viewer's memberships, with everybody in that group embedded. */
type RosterRow = {
  id: string;
  group_id: string;
  role: string;
  groups: Embedded<{
    name: string;
    memberships: { user_id: string; name: string }[];
  }>;
};

/**
 * The only place a `Viewer` is built.
 *
 * Who is looking, in one round trip: the account, its memberships in join
 * order, and every member of each of those groups. That last embed is
 * everything the viewer may see — the same set `peer_user_ids` derives — and the
 * names screens label people with, so neither costs a trip of its own.
 *
 * Two clients on purpose: the session comes from Supabase Auth, the rows from
 * service_role, and the link between them is `auth_user_id`, which the visitor
 * cannot influence. docs/decisions/privacy-rule.md
 */
const loadViewer = cache(async () => {
  const user = await getAuthUser();
  if (!user) return null;

  const { data, error } = await rosterQuery()
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  return foldAccount(data as AccountRow);
});

/** The one select both ways of finding an account share. */
function rosterQuery() {
  return (
    getSupabase()
      .from("app_users")
      .select(
        "id, memberships (id, group_id, role, groups (name, memberships (user_id, name)))",
      )
      // preferredName and the switcher both depend on this order.
      .order("created_at", { referencedTable: "memberships", ascending: true })
  );
}

type AccountRow = { id: string; memberships: RosterRow[] };

function foldAccount(account: AccountRow) {
  const userId = asUserId(account.id);

  const { groups, peerNames, membershipIds } = foldRoster(
    account.memberships.map((row) => {
      const group = embedded(row.groups);
      return {
        membershipId: asMembershipId(row.id),
        groupId: asGroupId(row.group_id),
        groupName: group.name,
        role: toRole(row.role),
        members: group.memberships.map((member) => ({
          userId: asUserId(member.user_id),
          name: member.name,
        })),
      };
    }),
  );

  const viewer: Viewer = {
    userId,
    peers: seedPeers(userId, [...peerNames.keys()]),
    groups,
    peerNames,
  };
  return { viewer, membershipIds };
}

/**
 * The `Viewer` somebody *else* would be, for work done on their behalf with
 * nobody of theirs in the request — a push, which has to be worded exactly as
 * that person's own bell would word it.
 *
 * Built from the same roster read as `getViewer`, so the two cannot disagree
 * about what a reader may see. Takes a branded `UserId`, which only
 * `src/lib/data/` can mint, so an id off a request cannot reach it. Never
 * hand the result to anything that renders for the visitor in this request.
 * docs/decisions/push-notifications.md
 */
export async function viewerFor(userId: UserId): Promise<Viewer | null> {
  const { data, error } = await rosterQuery().eq("id", userId).maybeSingle();

  if (error) throw error;
  if (!data) return null;
  return foldAccount(data as AccountRow).viewer;
}

export async function getViewer(): Promise<Viewer | null> {
  return (await loadViewer())?.viewer ?? null;
}

export const getAccess = cache(async (): Promise<Access> => {
  const user = await getAuthUser();
  return resolveAccess({
    authUserId: user?.id ?? null,
    viewer: user ? await getViewer() : null,
  });
});

/**
 * Turn a group id off a URL into a `GroupContext`, or null if the viewer is not
 * in that group. The membership row is the proof; the id from the URL is only a
 * claim.
 */
export const enterGroup = cache(
  async (groupId: string): Promise<GroupContext | null> => {
    const loaded = await loadViewer();
    if (!loaded) return null;
    const { viewer, membershipIds } = loaded;

    /*
     * The membership rows `loadViewer` read in this request are the proof, so
     * this costs no trip. A group not among them is not the viewer's — or does
     * not exist, which is the same answer on purpose; a malformed id simply
     * matches nothing.
     */
    const group = viewer.groups.find((ref) => ref.id === groupId);
    const membershipId = group && membershipIds.get(group.id);
    if (!group || !membershipId) return null;

    return {
      ...viewer,
      groupId: group.id,
      groupName: group.name,
      membershipId,
      role: group.role,
    };
  },
);

/**
 * `enterGroup` plus the refusal a Server Action returns, so the "validate the
 * id, enter the group, pick a message" preamble is written once rather than per
 * action. `enterGroup` already refuses a malformed id, and it is the same
 * refusal as somebody else's group on purpose: neither answer says whether that
 * group exists.
 */
export async function requireGroup(
  groupId: string,
): Promise<{ ok: true; ctx: GroupContext } | { ok: false; error: string }> {
  const text = await getErrorText();

  // Both are memoised and `enterGroup` asks the same question anyway, so this
  // costs nothing and keeps "you are not signed in" from being reported as
  // "that group is not yours".
  if (!(await getViewer())) return { ok: false, error: text("signInFirst") };

  const ctx = await enterGroup(groupId);
  if (!ctx) return { ok: false, error: text("notYourGroup") };
  return { ok: true, ctx };
}

/**
 * The same, for work only a group's admin may do. An admin is an admin *of one
 * group* — being one elsewhere is not cover. An admin-only **page** re-checks
 * with `isGroupAdmin(ctx)` in its own body; a hidden menu item is not a guard.
 *
 * `refusal` names which admin-only work was asked for, because "admins only"
 * on its own leaves the reader guessing what they were refused. It is a
 * message key rather than a sentence, so a caller cannot hand this a string
 * that is only in one language.
 */
export async function requireGroupAdmin(
  groupId: string,
  refusal: ErrorKey = "adminOnlyMembers",
): Promise<{ ok: true; ctx: GroupContext } | { ok: false; error: string }> {
  const permitted = await requireGroup(groupId);
  if (!permitted.ok) return permitted;

  if (!isGroupAdmin(permitted.ctx)) {
    const text = await getErrorText();
    return { ok: false, error: text(refusal) };
  }
  return permitted;
}

/**
 * The account's seed name — the one Google supplied, not a per-group label.
 *
 * Read only when a membership is being created, which is where a per-group name
 * has to start from something. Every screen shows `preferredName` instead.
 */
export async function getAccountName(viewer: Viewer): Promise<string> {
  const { data, error } = await getSupabase()
    .from("app_users")
    .select("name")
    .eq("id", viewer.userId)
    .maybeSingle();

  if (error) throw error;
  if (data) return (data as { name: string }).name;

  // Not translated, for the same reason `ensureAppUser` below is not: this
  // value is written to `memberships.name` by createGroup and joinWithInvite,
  // and a stored name that depended on the browser language of whoever created
  // the row would be the wrong kind of surprise. It mirrors
  // handle_new_auth_user's own fallback in supabase/migrations/.
  return "Bez mena";
}

/**
 * Make sure a signed-in Google account has a row in the app's identity table,
 * and do nothing when it already does. Without this, an account whose row is
 * missing holds a valid session that every page reads as signed out: `/` shows
 * it the sign-in card, signing in creates nothing because the trigger only
 * fires on insert, and it arrives back at the same card forever. The two paths
 * this used to bounce between are one page now; the trap is not.
 *
 * The one function here that takes no `Viewer`: it runs before one can exist,
 * because the row it writes is what a `Viewer` is built from. It is scoped all
 * the same — `authUserId` comes from the verified session, never from anything
 * a caller supplies.
 *
 * docs/decisions/identity-and-sessions.md#the-repair, and docs/decisions/groups-and-invites.md for how the
 * app models membership and access.
 */
export async function ensureAppUser(
  authUserId: string,
  email: string | null,
): Promise<void> {
  const supabase = getSupabase();

  const { data: existing, error: lookupError } = await supabase
    .from("app_users")
    .select("id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  // Don't strand a sign-in that otherwise worked — a missing app_users row reads
  // as signed out, which is the safe direction.
  if (lookupError) {
    console.warn("Could not check for an existing app_users row:", lookupError);
    return;
  }
  if (existing) return;

  const { error: insertError } = await supabase.from("app_users").insert({
    auth_user_id: authUserId,
    email,
    // Not translated, and deliberately: this is a row being written, not a
    // label being rendered. It mirrors handle_new_auth_user's own fallback in
    // supabase/migrations/, and a stored name that depended on the browser
    // language at sign-up would be the wrong kind of surprise.
    name: email?.split("@")[0]?.slice(0, 50) || "Bez mena",
  });

  // 23505 means the trigger got there first — the normal path, not a problem.
  if (insertError && insertError.code !== "23505") {
    console.warn("Could not create the app_users row:", insertError);
    return;
  }
}
