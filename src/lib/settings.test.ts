import { describe, expect, it } from "vitest";

import { asGroupId, asUserId } from "@/lib/ids";
import { settingsGroups } from "@/lib/settings";
import type { Viewer } from "@/lib/types";

const ME = asUserId("11111111-1111-4111-8111-111111111111");
const FAMILY = asGroupId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
const WORK = asGroupId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

const viewer: Viewer = {
  userId: ME,
  peers: new Set([ME]),
  groups: [
    { id: FAMILY, name: "Rodina", role: "admin" },
    { id: WORK, name: "Práca", role: "member" },
  ],
  peerNames: new Map([
    [
      ME,
      new Map([
        [FAMILY, "Miro"],
        [WORK, "Miroslav"],
      ]),
    ],
  ]),
};

describe("settingsGroups", () => {
  it("names the reader, and offers managing, per group", () => {
    expect(settingsGroups(viewer)).toEqual([
      { id: FAMILY, name: "Rodina", ownName: "Miro", canManage: true },
      { id: WORK, name: "Práca", ownName: "Miroslav", canManage: false },
    ]);
  });

  it("has nothing to list for an account in no group", () => {
    expect(
      settingsGroups({ ...viewer, groups: [], peerNames: new Map() }),
    ).toEqual([]);
  });
});
