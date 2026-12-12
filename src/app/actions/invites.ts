"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getErrorText } from "@/i18n/errors";
import {
  enterGroup,
  getAccountName,
  getViewer,
  requireGroup,
  requireGroupAdmin,
} from "@/lib/data/access";
import {
  findInviteByToken,
  findInviteInGroup,
  insertInvite,
  markInviteUsed,
  revokeInviteRow,
} from "@/lib/data/invites";
import { INVITE_EXPIRED_KEY, inviteUsable } from "@/lib/invites";
import { schedulePush } from "@/lib/push-send";
import { notifyChanged } from "@/lib/realtime";
import { getSupabase } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";
import { canRevokeInvite } from "@/lib/visibility";

// A message key, not a sentence. docs/decisions/language.md
const inviteIdSchema = z.uuid("invalidInvite");

/**
 * Only an admin may open the door. The link *is* the permission — an
 * unlimited-use key to every wish in the group, good for 24 hours — so minting
 * one is group management, and group management is the admin's.
 * docs/decisions/groups-and-invites.md#invites
 */
export async function createInvite(
  groupId: string,
): Promise<ActionResult & { token?: string }> {
  const permitted = await requireGroupAdmin(groupId, "adminOnlyInvite");
  if (!permitted.ok) return permitted;

  const { ctx } = permitted;
  const invite = await insertInvite(ctx);

  revalidatePath("/", "layout");
  await notifyChanged([ctx.groupId]);
  return { ok: true, token: invite.token };
}

/**
 * A group admin may revoke any invite to their group; anybody may revoke one
 * they created themselves — `canRevokeInvite` is the single spelling of that
 * rule, and it is checked here rather than re-derived.
 * docs/decisions/groups-and-invites.md#invites
 */
export async function revokeInvite(
  groupId: string,
  inviteId: string,
): Promise<ActionResult> {
  const permitted = await requireGroup(groupId);
  if (!permitted.ok) return permitted;

  const { ctx } = permitted;

  const text = await getErrorText();

  const parsedInvite = inviteIdSchema.safeParse(inviteId);
  if (!parsedInvite.success) {
    return { ok: false, error: text("invalidInvite") };
  }

  // A read, not a pre-check standing in for a predicate: `canRevokeInvite`
  // needs to know who created this invite before it can decide, and there is
  // no single `WHERE` that expresses both an admin's blanket "any" and a
  // member's "only mine" while still telling the two refusals apart.
  const invite = await findInviteInGroup(ctx, parsedInvite.data);
  if (!invite) {
    return { ok: false, error: text("inviteGone"), final: true };
  }

  if (!canRevokeInvite(ctx, invite)) {
    return {
      ok: false,
      error: text("inviteRevokeDenied"),
      final: true,
    };
  }

  // The scoped update is the guard that actually runs — the read above only
  // chose which refusal to show, and could in principle be stale by now.
  const revoked = await revokeInviteRow(ctx, parsedInvite.data);
  if (!revoked) return { ok: false, error: text("inviteGone") };

  revalidatePath("/", "layout");
  await notifyChanged([ctx.groupId]);
  return { ok: true };
}

/**
 * The four-step guard, in order: usable, signed in, not already a member,
 * then in. Reachable by direct POST like any Server Action, so it re-checks
 * every one of these for itself — the route handler's own pre-check of the
 * token is only there to pick a redirect target before this runs.
 * docs/decisions/groups-and-invites.md#invites
 */
export async function joinWithInvite(token: string): Promise<ActionResult> {
  const text = await getErrorText();

  const invite = await findInviteByToken(token);
  if (!invite || !inviteUsable(invite, new Date())) {
    return { ok: false, error: text(INVITE_EXPIRED_KEY), final: true };
  }

  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: text("signInFirst") };

  // Already a member: the door is open for them, and it stays that way
  // without spending one of this link's uses.
  const already = await enterGroup(invite.groupId);
  if (already) return { ok: true };

  const name = await getAccountName(viewer);

  const { data, error } = await getSupabase()
    .from("memberships")
    .insert({
      group_id: invite.groupId,
      user_id: viewer.userId,
      name,
      role: "member",
    })
    .select("id");

  if (error || !data || data.length === 0) {
    return { ok: false, error: text("joinFailed") };
  }

  // The membership row above is what actually admitted this caller — a
  // link valid the moment they opened it — so nothing past this point can
  // undo that. `markInviteUsed` is a compare-and-swap; a `false` means
  // somebody else's join incremented `uses` in between the read above and
  // this write. One retry (a fresh read, a fresh swap) closes the ordinary
  // two-way race; if it still loses, the count stays one short of exact
  // rather than the join being refused for a caller already in the group.
  if (!(await markInviteUsed(invite.id))) {
    await markInviteUsed(invite.id);
  }

  revalidatePath("/", "layout");
  await notifyChanged([invite.groupId]);
  // Every way in — this action and `/join/[token]`, which calls it — passes
  // here, and only a join that wrote a row does.
  schedulePush(
    { kind: "member-joined", memberId: viewer.userId },
    { kind: "member-joined", groupId: invite.groupId, memberId: viewer.userId },
    { groups: [invite.groupId] },
  );
  return { ok: true };
}
