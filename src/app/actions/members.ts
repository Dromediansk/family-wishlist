"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { firstIssue, getErrorText } from "@/i18n/errors";
import { requireGroup, requireGroupAdmin } from "@/lib/data/access";
import { countGroupAdmins, getMembershipRole } from "@/lib/data/members";
import { notifyChanged } from "@/lib/realtime";
import { getSupabase } from "@/lib/supabase";
import type { ActionResult } from "@/lib/types";

// Message keys under the `errors` namespace, not sentences: a schema is built
// before any request has a language. docs/decisions/language.md
const nameSchema = z
  .string()
  .trim()
  .min(1, "nameRequired")
  .max(50, "nameTooLong");

const idSchema = z.uuid("invalidMember");
const roleSchema = z.enum(["admin", "member"]);

export async function renameMember(
  groupId: string,
  membershipId: string,
  newName: string,
): Promise<ActionResult> {
  const permitted = await requireGroupAdmin(groupId);
  if (!permitted.ok) return permitted;

  const text = await getErrorText();

  const id = idSchema.safeParse(membershipId);
  if (!id.success) return { ok: false, error: text("invalidMember") };

  const name = nameSchema.safeParse(newName);
  if (!name.success) {
    const issue = firstIssue(name.error);
    return { ok: false, error: text(issue.key, issue.params) };
  }

  const supabase = getSupabase();
  // Names are not unique: identity is the membership row, this is a label on
  // a card.
  const { data, error } = await supabase
    .from("memberships")
    .update({ name: name.data })
    .eq("id", id.data)
    .eq("group_id", permitted.ctx.groupId)
    .select("id");

  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: text("memberGone") };
  }

  revalidatePath("/", "layout");
  await notifyChanged([permitted.ctx.groupId]);
  return { ok: true };
}

/**
 * What the caller is called in one group — theirs to choose, admin or not.
 *
 * Takes no membership id: the row comes from the context `requireGroup` proved,
 * so there is no way to ask for somebody else's. Renaming others is
 * `renameMember`'s, and an admin's.
 * docs/decisions/groups-and-invites.md#names-are-per-group
 */
export async function renameSelf(
  groupId: string,
  newName: string,
): Promise<ActionResult> {
  const permitted = await requireGroup(groupId);
  if (!permitted.ok) return permitted;
  const { ctx } = permitted;

  const text = await getErrorText();

  const name = nameSchema.safeParse(newName);
  if (!name.success) {
    const issue = firstIssue(name.error);
    return { ok: false, error: text(issue.key, issue.params) };
  }

  const { data, error } = await getSupabase()
    .from("memberships")
    .update({ name: name.data })
    .eq("id", ctx.membershipId)
    .eq("group_id", ctx.groupId)
    .select("id");

  if (error) return { ok: false, error: error.message };
  // Removed from the group between the check and the write.
  if (!data || data.length === 0) {
    return { ok: false, error: text("notYourGroup") };
  }

  revalidatePath("/", "layout");
  await notifyChanged([ctx.groupId]);
  return { ok: true };
}

export async function setMemberRole(
  groupId: string,
  membershipId: string,
  role: "admin" | "member",
): Promise<ActionResult> {
  const permitted = await requireGroupAdmin(groupId);
  if (!permitted.ok) return permitted;

  const text = await getErrorText();

  const id = idSchema.safeParse(membershipId);
  if (!id.success) return { ok: false, error: text("invalidMember") };

  const parsedRole = roleSchema.safeParse(role);
  if (!parsedRole.success) return { ok: false, error: text("invalidRole") };

  const supabase = getSupabase();

  // The last admin cannot be demoted, or nobody can ever manage this group
  // again. Scoped to this group — an admin elsewhere is not cover.
  if (
    parsedRole.data === "member" &&
    (await countGroupAdmins(permitted.ctx)) <= 1
  ) {
    return { ok: false, error: text("lastAdmin") };
  }

  const { data, error } = await supabase
    .from("memberships")
    .update({ role: parsedRole.data })
    .eq("id", id.data)
    .eq("group_id", permitted.ctx.groupId)
    .select("id");

  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: text("memberGone") };
  }

  revalidatePath("/", "layout");
  await notifyChanged([permitted.ctx.groupId]);
  return { ok: true };
}

export async function removeMember(
  groupId: string,
  membershipId: string,
): Promise<ActionResult> {
  const permitted = await requireGroupAdmin(groupId);
  if (!permitted.ok) return permitted;

  const text = await getErrorText();

  const id = idSchema.safeParse(membershipId);
  if (!id.success) return { ok: false, error: text("invalidMember") };

  const supabase = getSupabase();

  // Same reasoning as above: never remove the last admin.
  const role = await getMembershipRole(permitted.ctx, id.data);
  if (!role) return { ok: false, error: text("memberGone") };

  if (role === "admin" && (await countGroupAdmins(permitted.ctx)) <= 1) {
    return {
      ok: false,
      error: text("lastAdminPromoteFirst"),
    };
  }

  // Only the membership goes. Their wishes belong to them, not to this group,
  // and other groups may still be reading them — so nothing cascades and no
  // photo is pruned. memberships_release_claims releases the claims that this
  // group made possible, in both directions.
  // docs/decisions/groups-and-invites.md#removing-somebody
  const { data, error } = await supabase
    .from("memberships")
    .delete()
    .eq("id", id.data)
    .eq("group_id", permitted.ctx.groupId)
    .select("id");

  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: text("memberGone") };
  }

  revalidatePath("/", "layout");
  await notifyChanged([permitted.ctx.groupId]);
  return { ok: true };
}
