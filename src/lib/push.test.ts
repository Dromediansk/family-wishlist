import { describe, expect, it } from "vitest";

import { LOCALES } from "@/i18n/config";
import { toClaimActivity } from "@/lib/activity";
import { asGroupId, asUserId } from "@/lib/ids";
import {
  isPushServiceEndpoint,
  pushFor,
  pushRecipients,
  type PushEvent,
} from "@/lib/push";
import type { ActivityItem, GroupRef } from "@/lib/types";

import en from "../../messages/en.json";
import sk from "../../messages/sk.json";

const ZUZANA = asUserId("11111111-1111-4111-8111-111111111111");
const PETER = asUserId("22222222-2222-4222-8222-222222222222");
const EVA = asUserId("33333333-3333-4333-8333-333333333333");
const JAN = asUserId("44444444-4444-4444-8444-444444444444");

const RODINA: GroupRef = {
  id: asGroupId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  name: "Rodina",
  role: "member",
};

const WISH_ID = "99999999-9999-4999-8999-999999999999";
const AT = "2026-12-12T10:00:00.000Z";
const CATALOGUES = { sk, en };

const ADDED: ActivityItem = {
  kind: "wish-added",
  at: AT,
  wishId: WISH_ID,
  title: "Bicykel",
  owner: { id: ZUZANA, name: "Zuzana" },
  group: RODINA,
};

const CLAIMED: ActivityItem = {
  kind: "wish-claimed",
  at: AT,
  wishId: WISH_ID,
  title: "Bicykel",
  owner: { id: ZUZANA, name: "Zuzana" },
  group: RODINA,
  claimer: { id: PETER, name: "Peter" },
};

const FULFILLED: ActivityItem = {
  kind: "wish-fulfilled",
  at: AT,
  id: "88888888-8888-4888-8888-888888888888",
  title: "Bicykel",
  ownerName: "Zuzana",
  giverName: "Peter",
  groupNames: ["Rodina"],
  viewerIsOwner: true,
};

const JOINED: ActivityItem = {
  kind: "member-joined",
  at: AT,
  member: { id: JAN, name: "Ján" },
  group: RODINA,
};

describe("pushFor", () => {
  for (const locale of LOCALES) {
    const activity = CATALOGUES[locale].activity;

    describe(locale, () => {
      it("words an added wish with the bell's label, title and owner", () => {
        expect(pushFor(ADDED, locale)).toEqual({
          title: activity.wishAdded,
          body: "Bicykel\nZuzana · Rodina",
          url: `/g/${RODINA.id}/member/${ZUZANA}`,
          tag: `wish-added:${WISH_ID}`,
        });
      });

      it("words a claim in the bell's hidden form", () => {
        expect(pushFor(CLAIMED, locale)).toEqual({
          title: activity.wishClaimed,
          body: activity.wishClaimedDetailHidden.replace("{owner}", "Zuzana"),
          url: `/g/${RODINA.id}/member/${ZUZANA}`,
          tag: `wish-claimed:${WISH_ID}`,
        });
      });

      it("words a handed-over gift for its owner, linking to /received", () => {
        expect(pushFor(FULFILLED, locale)).toEqual({
          title: activity.wishFulfilled,
          body: `Bicykel\n${activity.wishFulfilledDetail
            .replace("{giver}", "Peter")
            .replace("{owner}", "Zuzana")}`,
          url: "/received",
          tag: `wish-fulfilled:${FULFILLED.id}`,
        });
      });

      it("words a join with the newcomer's name and the group", () => {
        expect(pushFor(JOINED, locale)).toEqual({
          title: activity.memberJoined,
          body: "Ján\nRodina",
          url: `/g/${RODINA.id}/family`,
          tag: `member-joined:${JAN}:${RODINA.id}`,
        });
      });

      it("never puts the wish's title or the claimer's name on a lock screen", () => {
        const message = JSON.stringify(
          pushFor(
            {
              ...CLAIMED,
              title: "Tajný darček",
              claimer: { id: PETER, name: "Peter Claimer" },
            },
            locale,
          ),
        );
        expect(message).not.toContain("Tajný darček");
        expect(message).not.toContain("Peter Claimer");
        expect(message).not.toContain(PETER);
      });
    });
  }

  it("gives the same wish's added and claimed pushes different tags", () => {
    expect(pushFor(ADDED, "sk").tag).not.toBe(pushFor(CLAIMED, "sk").tag);
  });
});

const ADDED_EVENT: PushEvent = {
  kind: "wish-added",
  wishId: WISH_ID,
  ownerId: ZUZANA,
  groupIds: [RODINA.id],
};
const CLAIMED_EVENT: PushEvent = {
  kind: "wish-claimed",
  wishId: WISH_ID,
  ownerId: ZUZANA,
  claimerId: PETER,
};
const FULFILLED_EVENT: PushEvent = {
  kind: "wish-fulfilled",
  recordId: "88888888-8888-4888-8888-888888888888",
  ownerId: ZUZANA,
  giverId: PETER,
};
const JOINED_EVENT: PushEvent = {
  kind: "member-joined",
  groupId: RODINA.id,
  memberId: JAN,
};

describe("pushRecipients", () => {
  const everyone = [ZUZANA, PETER, EVA, JAN];

  it("tells everyone but the owner about a new wish", () => {
    expect(pushRecipients(ADDED_EVENT, everyone)).toEqual([PETER, EVA, JAN]);
  });

  it("never tells the owner, nor the claimer, about a claim", () => {
    expect(pushRecipients(CLAIMED_EVENT, everyone)).toEqual([EVA, JAN]);
  });

  it("tells only the owner about a handed-over gift", () => {
    expect(pushRecipients(FULFILLED_EVENT, everyone)).toEqual([ZUZANA]);
  });

  it("tells nobody about a gift when the owner has no subscription", () => {
    expect(pushRecipients(FULFILLED_EVENT, [PETER, EVA])).toEqual([]);
  });

  it("tells everyone but the newcomer about a join", () => {
    expect(pushRecipients(JOINED_EVENT, everyone)).toEqual([
      ZUZANA,
      PETER,
      EVA,
    ]);
  });

  it("counts somebody in two of the groups once", () => {
    expect(pushRecipients(ADDED_EVENT, [PETER, PETER])).toEqual([PETER]);
  });
});

describe("the claim refusal guards push too", () => {
  it("builds no item, so no push, for the owner of the claimed wish", () => {
    const row = {
      id: WISH_ID,
      title: "Bicykel",
      owner_user_id: ZUZANA,
      claimed_by_user_id: PETER,
      claimed_at: AT,
    };
    expect(
      toClaimActivity(row, ZUZANA, new Set([ZUZANA, PETER]), new Map(), RODINA),
    ).toBeNull();
  });
});

describe("isPushServiceEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QGx9abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (endpoint) => {
    expect(isPushServiceEndpoint(endpoint, false)).toBe(true);
  });

  it.each([
    "https://example.com/push",
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.example.com/fcm/send/abc",
    "https://evilpush.apple.com/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://169.254.169.254/latest/meta-data",
    "not a url",
  ])("refuses %s", (endpoint) => {
    expect(isPushServiceEndpoint(endpoint, false)).toBe(false);
  });

  it("lets a .test host through only when asked to", () => {
    const stub = "https://push.example.test/e2e/abc";
    expect(isPushServiceEndpoint(stub, false)).toBe(false);
    expect(isPushServiceEndpoint(stub, true)).toBe(true);
  });
});
