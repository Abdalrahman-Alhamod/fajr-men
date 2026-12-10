---
title: "Building an offline-first PWA with end-to-end encrypted sync on a free Cloudflare Worker (no framework)"
published: false
description: "How a mosque attendance app works offline at 5 am, keeps children's data on the phone, and syncs several phones through a server that cannot read anything."
tags: pwa, javascript, cloudflare, security
cover_image: "[URL of the 1000×420 cover: scan screen + lock diagram, no faces]"
canonical_url:
---

<!--
Publishing notes (remove before publishing):
- Set published: true when ready. Cover image: 1000×420, from demo data, no faces.
- Cross-post to Hashnode with the same canonical_url (the dev.to URL once live).
-->

Every morning before sunrise, in mosques across many countries, a volunteer stands at the door with a notebook.
Boys and young men arrive for the dawn (Fajr) prayer programme, and the volunteer writes down who came. At the end
of the month somebody counts absences by hand and writes an honor board.

**Fajr Men** (رجال الفجر) replaces the notebook. Each student gets a printed QR card. The supervisor points a phone
at the door and the cards are recorded without touching the screen. After the prayer, the daily report and the
honor boards are ready as images for the class WhatsApp group.

The constraints shaped every technical decision, so this post starts with them.

## The constraints

- **It must work at 5 am in a doorway with no signal.** Offline is the normal case.
- **It must cost nothing and need no accounts.** Mosques are run by volunteers.
- **It holds children's names and parents' phone numbers.** The safest place for that data is the supervisor's
  phone, not a server.
- **iPhone is a first-class target.** Many supervisors use one.
- **The UI is Arabic, right-to-left.**
- **A volunteer should be able to read the code.** No build step, nothing to install.

The result is a static site on GitHub Pages: HTML, CSS and native ES modules, with a few vendored classic scripts
(jsQR, a QR generator, a SheetJS mini build). Types are JSDoc. `index.html` loads `js/app.js` directly.

## Layers, and why the pure core matters

```
core ← data ← ui ← views ← app
```

- `js/core` is **pure logic**: dates and Hijri conversion, absence rules, honor-board ranking, merge rules, sync
  joins, crypto, card geometry in millimetres. No DOM, no IndexedDB, no globals. It runs in Node with `node:test`.
- `js/data/repo.js` is the **only** module that reads or writes IndexedDB.
- `js/ui` holds DOM helpers, canvas rendering, the camera and sharing.
- `js/views` has one module per screen, loaded lazily by a tiny hash router.

That dependency rule is what keeps a framework-free app maintainable. Most bugs live in logic, and the logic is
testable without a browser.

## The data model is designed for merging

IndexedDB holds `students`, `attendance` and `settings`, plus two stores used by sync (`outbox` and `meta`). Two
decisions make the data easy to merge:

1. **One attendance record per student per day, everywhere.** Its id is `${studentId}_${date}`. Two phones that
   scan the same student on the same day produce the same id, so merging never duplicates.
2. **Soft deletes.** Deleting a student or cancelling a day writes a tombstone with a new `updatedAt`, so an
   older backup cannot bring it back.

Absence is computed, not stored. A *session day* is any date with at least one live attendance record. A student
is absent on a session day after their registration date if they have no record. Days with no session count
against nobody. This fairness rule is a product feature and a single shared predicate (`countsAsPresent`) used
by every counter: stats, honor boards, the daily report and the Excel log.

## Offline: a boring service worker, tested like code

`sw.js` precaches every runtime file listed in one `ASSETS` array, under a cache name that includes the scope path
and the version. Navigations get the cached `index.html`; other same-origin GETs are cache-first. If a cached
entry was evicted, the worker fetches it and puts it back, so the next offline launch is complete again.

Updates wait. When a new worker is installed, the app shows a toast; tapping it posts `SKIP_WAITING`, the worker
activates and every open tab reloads exactly once. Data in IndexedDB is untouched.

Two tests keep this honest. A Node test fails if a file under `js/`, `css/`, `vendor/`, `fonts/` or `icons/` is
missing from `ASSETS`, or if the service worker version differs from the app version. A CDP script cuts the
network and opens every route, asserting that every response came from the service worker.

## iOS lessons

- There is no `BarcodeDetector` in Safari, so the scanner falls back to jsQR.
- Audio needs one user tap before the first beep: the scan screen shows a button for it.
- **Share sheets need a fresh user gesture.** Rendering a honor board to PNG can take longer than a tap's user
  activation lasts. So the share dialog renders the pages when it opens and keeps the send button disabled until
  they are ready. The tap that sends is always fresh. If building a PDF takes too long, the button changes to
  "PDF ready, tap to send" for a second tap.
- `navigator.storage.persist()`, plus a nudge to install, because Safari may evict data of sites that are not
  installed.

## Sync: the server is a mailbox

Many mosques have more than one supervisor, and several phones at several doors. Sync is **optional**. With it
off, nothing leaves the device. With it on, the phones exchange records through a small server: a Cloudflare
Worker with a D1 database, on the free plan.

The server is deliberately dumb. It stores the newest version of each **opaque** row and hands out changes by
sequence number. It never sees plaintext.

### What gets encrypted

When a mosque creates a sync group, the first phone generates a random 256-bit **data key**. Encryption and HMAC
keys are derived from it with HKDF. Each record is sealed whole on the phone with AES-GCM and a random IV, using
only Web Crypto, which runs the same in the browser, in Node and in the Worker.

What the server stores is:

```
{ key: HMAC(kind:id), kind, updatedAt, data: <sealed bytes> }
```

Because the key is an HMAC, the server sees neither student ids nor dates. The kinds are `student`, `photo`,
`day` (one record per day holding that day's attendance) and `setting`.

### How phones join

There are no accounts. A main device shows an invite QR containing the server URL, the group id, a 128-bit
single-use secret valid for 10 minutes, and the data key. The new phone scans it in person. The data key never
travels to the server. A separate recovery code lets the mosque recover from a lost main phone, and is rotated
when used. Device tokens are 256-bit random values; the server stores only their SHA-256.

### Conflicts are resolved on the devices

Every local write that changes a synced record also queues its key in the `outbox` store, **in the same
IndexedDB transaction**. Scanning never waits for the network.

A sync run pushes the outbox in batches, then pulls pages from the last sequence number, decrypts them, and applies
them with deterministic joins:

- the newest `updatedAt` wins, ties broken by canonical JSON;
- inside a day, attendance merges per student, and when both versions are live the **earliest arrival time** is
  kept;
- stamps come from a hybrid clock (`max(now, last seen + 1)`), so a phone with a slow clock still wins with its
  newer edits.

If the joined result differs from what was pulled, the key is queued again with a higher stamp, so every device
converges after one more round. Both join orders are unit-tested.

### Roles enforced by the server

Version 1.5 added device roles: **main**, **supervisor** and **scanner**. The scanner is the volunteer at the door:
it records attendance and nothing else. The app hides the editing screens, but the real guarantee is on the
server: a scanner may push `day` rows only. Anything else is refused whole with `403 forbidden_kind`. A modified
app on a scanner phone still cannot change students or settings for everyone else.

A small compatibility detail: the app announces what it understands with a `caps=roles` **query parameter**, not
a custom header. A custom header would trigger a CORS preflight that an older Worker does not allow, and break sync
for mosques whose server had not been updated yet.

### Abuse and the free plan

The real risk of a public free server is quota exhaustion, not data theft. Group creation needs a proof-of-work on
a single-use challenge (a few seconds on a phone, no third-party captcha). Joins and authenticated routes are
rate-limited, groups have quotas, and a daily cleanup removes abandoned groups. Attendance travels as **one record
per day**, so a morning session costs a few dozen D1 writes per mosque.

Over a limit, requests fail until midnight UTC. Nothing is billed, and scanning never depends on the server. Any
mosque can deploy the same Worker on its own free account and type its address in the app.

### What the server can see

Honesty about this matters more than the crypto. The server can see group ids, the number, kinds, sizes and
timestamps of records, device names as typed (not encrypted), roles, and IP addresses. Not names, phone numbers,
photos or attendance. Accepted limitations are written down too: removing a device does not rotate the key (the
removed phone keeps what it had but gets nothing new), and whoever holds the recovery code controls the group.

## A parent portal keyed by the card itself

Version 1.6 added a read-only page for parents; version 1.9 turned it into a small portal, «بوابة الأهل», at one link
for every parent (`parent/`, its own manifest and service worker, so it installs and works offline). A parent taps
«إضافة ابن» and scans the child's **own card**, the same QR the door scanner reads. The record id and a
**per-student key** are derived on the phone from the card's text (HKDF over the student's id and name), so nothing
new is printed and the key never travels. The supervisors' phones upload a small encrypted snapshot per student; the
parent's phone fetches it by id and decrypts it locally, and keeps the last copy for offline.

The trade-off is stated plainly in the app and the guide: whoever scans the card can see that student's attendance.

## Testing without a test framework

- `node:test` for everything in `js/core`, plus the server's request handler against a `node:sqlite` stand-in for
  D1.
- An in-page harness in headless Chromium for the repository, the router and the views.
- Dependency-free Chrome DevTools Protocol scripts for end-to-end flows: every route in light and dark at several
  widths, real PDF printing with every QR decoded, offline, updates, accessibility, and a **two-phone sync run**
  against a local server where the invite QR is decoded from a screenshot.
- A Firefox print check over WebDriver BiDi, because card sheets must print correctly everywhere.

The performance budget is checked too: with 1000 students and a year of history (about 187,000 records), every main
screen renders within 300 ms on a desktop. An in-memory attendance cache and `content-visibility: auto` on long
lists do most of the work.

## What I would tell someone starting a similar app

1. Put the logic in a pure layer first. It is the cheapest code to test and the hardest to get right.
2. Design the data for merging on day one: stable ids, timestamps and tombstones. Sync then becomes a transport
   problem.
3. If the server only needs to relay data, let it relay ciphertext. It simplifies the privacy story enormously.
4. Enforce permissions where they cannot be bypassed.
5. Write down what you accept as a limitation. Users trust a threat model that admits its edges.

The app (Arabic UI): https://abdalrahman-alhamod.github.io/fajr-men/
The code (MIT), with `docs/ARCHITECTURE.md` and `docs/SYNC-SERVER.md`:
https://github.com/Abdalrahman-Alhamod/fajr-men

Contributions are welcome, especially translations, reviews of the sync design, and testing on low-end phones.
