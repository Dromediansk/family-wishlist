import { useSyncExternalStore } from "react";

/**
 * Browser facts that never change for the life of the page, shared by the
 * install nudge and the notifications switch so the two cannot disagree about
 * the same device.
 */

const neverChanges = () => () => {};

/**
 * Reads a browser-only value that never changes for the life of the page. SSR
 * and first hydration both see the fallback, so there is nothing to mismatch.
 */
export function useBrowserValue<T>(read: () => T, server: T): T {
  return useSyncExternalStore(neverChanges, read, () => server);
}

export function useBrowserFlag(read: () => boolean): boolean {
  return useBrowserValue(read, false);
}

export function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

/** Opened as the installed app rather than in a browser tab. */
export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches;
}
