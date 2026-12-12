"use client";

import { useEffect, useState } from "react";
import { BellOffIcon, BellRingIcon, LoaderCircleIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useBrowserValue } from "@/lib/browser";
import {
  currentSubscription,
  pushMode,
  turnPushOff,
  turnPushOn,
} from "@/lib/push-client";

/** Each explanation the switch can show under itself. */
const NOTE_KEY = {
  denied: "notificationsDenied",
  ios: "notificationsIos",
  failed: "notificationsFailed",
} as const;

type Note = keyof typeof NOTE_KEY;

/**
 * The account menu's notifications switch. Hidden when this deployment has no
 * VAPID key or the browser cannot do push at all — except on iOS outside the
 * installed app, which can, once installed, and is told so.
 *
 * Selecting it keeps the menu open: the answer, and any explanation, belong
 * next to the switch rather than in a dialog over it.
 * docs/decisions/push-notifications.md
 */
export function NotificationsItem() {
  const t = useTranslations("account");
  const mode = useBrowserValue(pushMode, null);

  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    if (mode !== "push") return;
    let cancelled = false;
    void currentSubscription().then((subscription) => {
      if (!cancelled) setOn(subscription !== null);
    });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  if (!mode) return null;

  async function toggle() {
    if (busy) return;
    if (mode === "ios") {
      setNote("ios");
      return;
    }

    setBusy(true);
    setNote(null);
    if (on) {
      await turnPushOff();
      // `turnPushOff` swallows its errors, so ask the browser what happened.
      setOn((await currentSubscription()) !== null);
    } else {
      const result = await turnPushOn();
      setOn(result === "on");
      if (result !== "on") setNote(result);
    }
    setBusy(false);
  }

  const Icon = busy ? LoaderCircleIcon : on ? BellRingIcon : BellOffIcon;

  return (
    <>
      <DropdownMenuItem
        role="menuitemcheckbox"
        aria-checked={on}
        aria-busy={busy}
        onSelect={(event) => {
          event.preventDefault();
          void toggle();
        }}
      >
        <Icon className={busy ? "animate-spin" : undefined} />
        {on ? t("notificationsOn") : t("notificationsOff")}
      </DropdownMenuItem>
      {note ? (
        <p
          role="status"
          className="text-muted-foreground max-w-64 px-2 pb-2 text-sm"
        >
          {t(NOTE_KEY[note])}
        </p>
      ) : null}
    </>
  );
}
