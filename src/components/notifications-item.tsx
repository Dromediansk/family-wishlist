"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { BellOffIcon, BellRingIcon, LoaderCircleIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  VAPID_PUBLIC_KEY,
  currentSubscription,
  isIosOutsideStandalone,
  pushSupported,
  turnPushOff,
  turnPushOn,
} from "@/lib/push-client";

type Note = "denied" | "ios" | "failed" | null;

const neverChanges = () => () => {};

/** Browser-only facts that never change for the life of the page. */
function useBrowserFlag(read: () => boolean) {
  return useSyncExternalStore(neverChanges, read, () => false);
}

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
  const supported = useBrowserFlag(
    () => Boolean(VAPID_PUBLIC_KEY) && pushSupported(),
  );
  const iosOutside = useBrowserFlag(
    () => Boolean(VAPID_PUBLIC_KEY) && isIosOutsideStandalone(),
  );

  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    void currentSubscription().then((subscription) => {
      if (!cancelled) setOn(subscription !== null);
    });
    return () => {
      cancelled = true;
    };
  }, [supported]);

  if (!supported && !iosOutside) return null;

  async function toggle() {
    if (busy) return;
    if (!supported) {
      setNote("ios");
      return;
    }

    setBusy(true);
    setNote(null);
    if (on) {
      await turnPushOff();
      setOn(false);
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
          {note === "denied"
            ? t("notificationsDenied")
            : note === "ios"
              ? t("notificationsIos")
              : t("notificationsFailed")}
        </p>
      ) : null}
    </>
  );
}
