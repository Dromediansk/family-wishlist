import type { GroupId } from "@/lib/ids";
import type { Viewer } from "@/lib/types";
import { isGroupAdmin } from "@/lib/visibility";

/** One row of the Settings page's group list. */
type SettingsGroup = {
  id: GroupId;
  name: string;
  /** What the reader is called in this group. */
  ownName: string;
  canManage: boolean;
};

/**
 * The viewer's groups in join order, each with the name they wear there. Read
 * off the roster the `Viewer` already carries, so it costs no query.
 *
 * `canManage` decides whether a link is offered, never whether it works: the
 * page behind it re-checks.
 */
export function settingsGroups(viewer: Viewer): SettingsGroup[] {
  const ownNames = viewer.peerNames.get(viewer.userId);
  return viewer.groups.map((group) => ({
    id: group.id,
    name: group.name,
    ownName: ownNames?.get(group.id) ?? "?",
    canManage: isGroupAdmin(group),
  }));
}
