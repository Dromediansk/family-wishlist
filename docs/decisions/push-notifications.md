# Push notifications

The four things the activity bell reports — a wish added, a wish reserved, a
gift handed over, somebody joining — can also arrive as a Web Push notification
on a phone that asked for them. Nothing else is pushed: no release, no edit, no
delete, no note.

This reverses an earlier decision. The app used to have no service worker at
all, and listed push as a non-goal. The reason was sound and still stands:
**cached HTML could show an owner their own claims.** What changed is that a
worker can be written that caches nothing.

## The worker shows pushes and does nothing else

`public/sw.js` handles `push` and `notificationclick` and nothing more. It has
no network-interception listener and never touches cache storage, so it cannot
intercept a page, let alone keep one. `src/lib/sw.test.ts` reads the file as text
and fails if either API is so much as named, comments included.

Offline is still `experimental.useOffline`'s job, unchanged. The worker is
served `Cache-Control: no-cache` so a changed worker reaches every browser on
its next update check, and `src/proxy.ts` leaves `/sw.js` alone — a browser
re-fetches it with or without a session.

Do not add a fetch handler, a cache, or an offline page to this worker. That is
the decision this file exists to keep.

## A push says what the bell would say, to whom the bell would say it

The bell works out a reader's lines when they open it. Push has to run the other
way round — something happened, now decide who to tell — and two pieces of code
deciding the same question separately would drift. So push does not decide
anything the bell has not already decided:

1. The action writes its row exactly as before. The push goes out from
   `after()`, so it delays nothing and a failure cannot fail the write.
2. Candidates are the members of the groups involved who have a subscription.
3. `pushRecipients` (`src/lib/push.ts`, pure, tested) narrows them: nobody hears
   about their own action, the owner never hears about a claim, and a
   handed-over gift goes to its owner alone.
4. For each survivor, `getActivityItemFor` (`src/lib/data/activity.ts`) builds
   the `Viewer` they would be through `viewerFor` (`src/lib/data/access.ts`) —
   which never leaves the data layer — and runs **the bell's own query** for
   that one row and maps it through **the bell's own
   mappers** — `labelGroup`, `toAddedActivity`, `toClaimActivity` and the rest.
   If their bell would show nothing, nothing is sent. The claim query's two
   filters and `toClaimActivity`'s refusal therefore guard push exactly as they
   guard the bell.
5. `pushFor` words it from the same `activity.*` strings, in the language the
   subscribing browser reads in, and links where the bell's row links.

The live ping is untouched. It is a separate channel and stays empty —
[Live updates](live-updates.md).

## A claim is pushed in its reduced form

A notification is read on a lock screen, and the person glancing at it may be
the owner of the wish. So a reservation is always pushed as the bell's hidden
line — *Pre: {owner} · Rezervované* — with neither the wish's title nor the
claimer's name, even to a reader whose bell would show both. The full line stays
in the bell, behind the reader's own unlock. A unit test pins it.

## The switch is in Settings, and is about this browser

The label says *on this device* because a subscription belongs to a browser:
turning it on here does nothing for the same person's other phone.
[Settings](ui-patterns.md#settings)

## A shared device must not inherit an account

A subscription belongs to a browser, not a person. If it stayed linked to the
account that created it, the next account on the same device could receive that
account's pushes — including reservations of the new account's own wishes. Two
measures, both tagged `PRIVACY-RULE:`:

- **Signing out from the menu forgets the browser** — the server row is deleted
  and the browser's subscription unsubscribed before the session ends.
- **Every app load re-sends the subscription.** `endpoint` is unique, so the
  upsert moves the row to whoever is signed in now and refreshes its language.
  With nobody signed in, the browser's subscription is dropped instead, and the
  next send finds the endpoint gone and deletes the row.

## What is accepted

- **A subscription made, then a session that simply expires,** keeps pushing to
  that device until it next loads the app. That load, signed out, unsubscribes
  the browser: the app cannot tell an expired session from a device that
  changed hands, so it errs toward silence. After signing back in the switch
  reads off, and turning notifications on again is one tap.
- **Delivery is best effort.** A push service that answers 404 or 410 has its
  row deleted; anything else is logged and dropped. There is no retry and no
  queue — the bell is the record, a push is a courtesy.
- **iOS only delivers to the installed app.** Outside it, the switch says so
  instead of asking for a permission Safari will not grant.

## Configuration

Push is off unless `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and
`VAPID_SUBJECT` are all set; without them sending is a no-op and the switch is
hidden, so local development and CI need nothing.
[Deployment](../setup/deployment.md#push-notifications).
