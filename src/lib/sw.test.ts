import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * The service worker shows pushes and does nothing else. A worker that could
 * intercept or store a page could replay an owner's list with claims on it, so
 * the two APIs that would let it are refused by name — comments included, so
 * nobody writes one "just to explain". docs/decisions/push-notifications.md
 */
const source = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
);

describe("public/sw.js", () => {
  it("never mentions fetch", () => {
    expect(source).not.toMatch(/fetch/i);
  });

  it("never mentions caches", () => {
    expect(source).not.toMatch(/caches/i);
  });

  it("listens for exactly push and notificationclick", () => {
    const events = [...source.matchAll(/addEventListener\(\s*"([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(events.sort()).toEqual(["notificationclick", "push"]);
  });

  it("never imports another script, which could bring either in", () => {
    expect(source).not.toMatch(/importScripts|\bimport\b/);
  });
});
