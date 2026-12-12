"use client";

import { useEffect } from "react";

import { subscribePush } from "@/app/actions/push";
import {
  VAPID_PUBLIC_KEY,
  currentSubscription,
  resubscribe,
  usesCurrentKey,
} from "@/lib/push-client";

/**
 * PRIVACY-RULE: on every load, this browser's subscription is handed to
 * whoever is signed in now — or, with nobody signed in, dropped.
 *
 * `endpoint` is unique, so re-sending it moves the row to the current account
 * and refreshes its language. Without this, a device that changed hands without
 * a sign-out through the menu would go on receiving the previous account's
 * pushes, including reservations of the new account's own wishes. Dropping it
 * when signed out kills the endpoint, so the next send finds it gone and
 * deletes the row. docs/decisions/push-notifications.md
 *
 * Renders nothing, asks for nothing: it never registers a worker or requests a
 * permission, so a browser that never opted in is left alone.
 */
export function PushSync({
  signedIn,
  locale,
}: {
  signedIn: boolean;
  /** Only a dependency: a language switch re-sends, so pushes follow it. */
  locale: string;
}) {
  useEffect(() => {
    if (!VAPID_PUBLIC_KEY) return;

    let cancelled = false;
    void (async () => {
      try {
        let subscription = await currentSubscription();
        if (!subscription || cancelled) return;
        if (!signedIn) {
          await subscription.unsubscribe();
          return;
        }
        // Made under a VAPID key this deployment no longer has: every send
        // would be refused, so swap it for one that works.
        if (!usesCurrentKey(subscription)) {
          const registration = await navigator.serviceWorker.ready;
          subscription = await resubscribe(registration, subscription);
        }
        await subscribePush(subscription.toJSON());
      } catch (error) {
        console.warn("Could not re-sync notifications:", error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [signedIn, locale]);

  return null;
}
