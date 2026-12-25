"use client";

import { useEffect, useState } from "react";
import { BellOffIcon, BellRingIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useBrowserValue } from "@/lib/browser";
import {
  currentSubscription,
  pushMode,
  turnPushOff,
  turnPushOn,
} from "@/lib/push-client";

/** Why the switch did not move — each a key under `settings.notifications`. */
type Note = "denied" | "ios" | "failed" | "offFailed";

/** Together these name the switch, which itself shows only its state. */
const HEADING = "notifications-heading";
const LABEL = "notifications-device";

/**
 * The Settings page's notifications section: one switch, for this browser.
 *
 * Owns its heading so that the whole section goes when this deployment has no
 * VAPID key or the browser cannot do push at all — except on iOS outside the
 * installed app, which can, once installed, and is told so.
 * docs/decisions/push-notifications.md
 */
export function NotificationsSection() {
  const t = useTranslations("settings.notifications");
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
    if (mode === "ios") {
      setNote("ios");
      return;
    }

    setBusy(true);
    setNote(null);
    try {
      if (on) {
        await turnPushOff();
        // `turnPushOff` swallows its errors, so ask the browser what happened.
        const stillOn = (await currentSubscription()) !== null;
        setOn(stillOn);
        if (stillOn) setNote("offFailed");
      } else {
        const result = await turnPushOn();
        setOn(result === "on");
        if (result !== "on") setNote(result);
      }
    } catch (error) {
      console.warn("Could not switch notifications:", error);
      setNote(on ? "offFailed" : "failed");
    } finally {
      setBusy(false);
    }
  }

  const Icon = on ? BellRingIcon : BellOffIcon;

  return (
    <section className="space-y-4">
      <h2 id={HEADING} className="text-xl font-semibold text-balance">
        {t("title")}
      </h2>
      <Card className="gap-3 py-4">
        <div className="flex items-center justify-between gap-3">
          <span id={LABEL} className="min-w-0 text-lg font-medium">
            {t("device")}
          </span>
          <Button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby={`${HEADING} ${LABEL}`}
            variant={on ? "secondary" : "outline"}
            loading={busy}
            onClick={() => void toggle()}
            className="shrink-0"
          >
            <Icon />
            {on ? t("on") : t("off")}
          </Button>
        </div>
        {note ? (
          <p role="status" className="text-muted-foreground max-w-[62ch]">
            {t(note)}
          </p>
        ) : null}
      </Card>
    </section>
  );
}
