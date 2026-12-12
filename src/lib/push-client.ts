import { subscribePush, unsubscribePush } from "@/app/actions/push";
import { isIos, isStandalone } from "@/lib/browser";

/**
 * The browser half of push: feature detection, and the three things a browser
 * can be asked to do — subscribe, unsubscribe, and say whether it already is.
 * Imported by client components only. docs/decisions/push-notifications.md
 */

/** Inlined at build. Absent means push is switched off for this deployment. */
export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/**
 * What the notifications switch can offer here: push itself, an explanation
 * (iOS gives a page push only once it is installed to the Home Screen), or
 * nothing — no VAPID key for this deployment, or no push in this browser.
 */
export function pushMode(): "push" | "ios" | null {
  if (!VAPID_PUBLIC_KEY) return null;
  if (pushSupported()) return "push";
  return isIos() && !isStandalone() ? "ios" : null;
}

/** This browser's subscription, or null — without registering anything. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Whether a subscription was made with this deployment's VAPID key. One made
 * under a rotated key is refused by the push service with 401/403 on every
 * send, which never deletes the row. A subscription that does not say which
 * key it used is given the benefit of the doubt.
 */
export function usesCurrentKey(subscription: PushSubscription): boolean {
  const used = subscription.options?.applicationServerKey;
  if (!used) return true;
  const current = keyBytes(VAPID_PUBLIC_KEY);
  const bytes = new Uint8Array(used);
  return (
    bytes.length === current.length &&
    bytes.every((byte, i) => byte === current[i])
  );
}

/**
 * A fresh subscription under the current key, after forgetting `stale` on
 * both sides. Needs the permission already granted, not a tap.
 */
export async function resubscribe(
  registration: ServiceWorkerRegistration,
  stale: PushSubscription | null,
): Promise<PushSubscription> {
  if (stale) {
    await unsubscribePush(stale.endpoint);
    await stale.unsubscribe();
  }
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(VAPID_PUBLIC_KEY),
  });
}

export type TurnOnResult = "on" | "denied" | "failed";

/**
 * Ask, register, subscribe, save — in that order, and only from a tap: a
 * permission prompt nobody asked for is one most browsers now refuse to show.
 */
export async function turnPushOn(): Promise<TurnOnResult> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return permission === "denied" ? "denied" : "failed";
  }

  try {
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing && usesCurrentKey(existing)
        ? existing
        : await resubscribe(registration, existing);

    const saved = await subscribePush(subscription.toJSON());
    return saved.ok ? "on" : "failed";
  } catch (error) {
    console.warn("Could not turn notifications on:", error);
    return "failed";
  }
}

/**
 * PRIVACY-RULE: forgetting a browser deletes the server's row before the
 * browser's own subscription, so an account that signs out here stops being
 * told things on this device — and the next account on it is not.
 *
 * Never throws: on sign-out it must not stand in the way of signing out.
 */
export async function turnPushOff(): Promise<void> {
  try {
    const subscription = await currentSubscription();
    if (!subscription) return;
    await unsubscribePush(subscription.endpoint);
    await subscription.unsubscribe();
  } catch (error) {
    console.warn("Could not turn notifications off:", error);
  }
}
