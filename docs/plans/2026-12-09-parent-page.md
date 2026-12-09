# Parent Page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Parents scan a QR on the back of their child's card and see a read-only page with the child's attendance and the honor board. The data is published end-to-end encrypted, per student, through the sync server.

**Architecture:**
- **Pure core** (`js/core/parent.js`): builds the snapshot, derives `pid`/`pkey`, encodes and parses the QR URL, and does the hash for change detection.
- **Server:** a `parent` table, `PUT /v1/parent` (device auth) and `GET /v1/parent/:pid` (public, rate-limited).
- **Publisher** (`js/data/parent-publish.js`): uploads only the snapshots that changed, after sync runs.
- **Pages:** `parent.html` + `js/parent/main.js` is a separate light page. The card back gains the per-student parent QR, and the scanner ignores parent QRs.

**Tech Stack:** as in the roles plan. Web Crypto: HMAC, HKDF, AES-GCM.

**Spec:** docs/specs/2026-12-09-parent-page-design.md

## Global Constraints

- **Format strings, permanent:**
  - `pid` = base64url(the first 16 bytes of `HMAC-SHA256(hmacKey, 'parent:' + studentId)`);
  - `pkey` = 16 bytes of `HKDF-SHA256(dataKey, empty salt, info 'fajr-parent ' + studentId)`;
  - the cipher is AES-128-GCM with a 96-bit random IV, stored as `iv || ciphertext`, base64url.
- **QR URL:** `<site>/parent.html#<pid>.<pkey>`, plus `&s=<encodeURIComponent(serverUrl)>` only when the server is not `DEFAULT_SYNC_SERVER`.
- **Snapshot:** `{v:1, name, halaqa, mosque, logo?, cal, offset, months:[{key,title,days:[{d,s}],present,sessions,rate,streak}], honor:{title,rows:[{name,n}],rank}, at}`.
  - `s` is one of `p|a|n`.
  - 2 months: the current and the previous one.
  - The honor board equals the app's `topAttendees` for the current month, with its default limit.
  - The plaintext is capped at 12 KB; the logo is dropped first when it would exceed that.
- **Server:**
  - `PUT` takes at most 100 items, each newer-wins, and refuses another group's `pid`.
  - `GET` needs no auth, sends `Cache-Control: no-store`, CORS, and has a per-IP rate limit.
  - Group deletion removes the group's parent rows.
- **Publisher:** runs at most once every 10 minutes, after a successful sync run, only when sync is on, and uploads only changed hashes.
- **Card back:**
  - The setting «رمز ولي الأمر على ظهر البطاقة» is device-local, defaults on with sync, and is hidden without sync.
  - The parent QR is ≥ 20 mm, with the caption «صفحة ولي الأمر» and the hint «امسحه بكاميرا الجوال لمتابعة حضور ابنك».
  - Contact QRs stay ≥ 15 mm, under the existing drop rules.
  - Each back sits exactly behind its own student's front.
- **Scanner copy:** «هذا رمز ولي الأمر (ظهر البطاقة) — امسح الوجه الأمامي».
- **Parent page copy:**
  - «لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين»
  - «الرابط غير صالح أو انتهت صلاحيته»
  - «آخر تحديث: …» (uses `timeAgo`)
- **Repo rules and release:**
  - no AI or assistant mentions;
  - no commit trailers;
  - precache `parent.html` and its modules;
  - version 1.6.0, with commit `chore: v1.6.0 — parent page`.

## Review Focus

1. **Wrong back alignment on duplex.** On a partial last sheet or with turned slots, a parent could get another child's QR. The tests must decode every back QR and match it to the front's student id.
2. **A parent QR fed to the supervisor's scanner.** It must never record attendance or create a stub.
3. **A key leaking scope.** A parent QR must not decrypt another student's snapshot. Nothing derived from the whole-group key may sit in the URL.
4. **The free-tier write budget.** A sync run with no attendance change must upload nothing. A day with scans uploads at most one snapshot per changed student.
5. **The parent page on a slow or offline phone.** It must show the cached snapshot with its age, and must never show a blank page or a raw error.

---

### Task 1: Parent core (pure)

**Files:**
- Create: `js/core/parent.js` and `tests/parent.test.js`.

**Interfaces:**
- **Produces:**
  - `buildSnapshot({student, students, records, settings, today})` returns the snapshot object.
  - `parentIds(keys, studentId)` returns `Promise<{pid, pkey}>`, where `keys` is the group's derived keys or the data key; reuse the crypto in `js/core/sync-crypto.js`.
  - `parentUrl(site, pid, pkeyB64, serverUrl?)` returns a string.
  - `parseParentUrl(text)` returns `{pid, pkey, server?}` or null.
  - `isParentUrl(text)` returns a boolean.
  - `encryptSnapshot(pkey, obj)` and `decryptSnapshot(pkey, data)`.
  - `snapshotHash(obj)` returns a Promise<string>.

- [ ] **Step 1:** Write failing tests:
  - the snapshot's months, streak and honor rank (the child is listed; the child is not listed, so `rank` is a number);
  - the 12 KB cap drops the logo;
  - golden vectors for `pid`/`pkey`, with a fixed data key and id;
  - the URL round-trip with and without `s`;
  - encrypt/decrypt round-trip, and a wrong key fails;
  - the hash is stable for equal snapshots.
- [ ] **Step 2:** Implement it.
- [ ] **Step 3:** Run `npm test` and expect it to pass.
- [ ] **Step 4:** Commit: `feat(parent): snapshot, ids and link for the parent page`.

### Task 2: Server parent routes

**Files:**
- Modify: `server/src/handler.js` and `server/schema.sql`.
- Create: `server/migrations/0003_parent.sql`.
- Test: `tests/server/handler.test.js`.

- [ ] **Step 1:** Write failing tests for every server Global Constraint: PUT auth, the 100-item cap, newer-wins, the cross-group refusal, GET without auth and its 404, the rate limit, no-store/CORS, and the cascade on group delete.
- [ ] **Step 2:** Implement it.
- [ ] **Step 3:** Run `npm test`.
- [ ] **Step 4:** Commit: `feat(sync-server): parent snapshot routes`.

### Task 3: Publisher and the parent page

**Files:**
- Create: `js/data/parent-publish.js`, `parent.html`, `js/parent/main.js` and `css/parent.css` (or reuse `app.css` tokens).
- Modify: `js/data/sync.js` (trigger after a successful run), `js/data/sync-api.js` (the `putParent` call), `sw.js` (precache) and `tests/e2e/sync-e2e.mjs`.
- Test: a new `tests/browser/parent.btest.js`.

- [ ] **Step 1:** Write failing tests:
  - the publisher uploads every snapshot on the first run, nothing on an unchanged run, and only the changed students after a scan;
  - it respects the 10-minute spacing;
  - `parent.html` with a dev-server snapshot renders the name, the months, the calendar and the honor board with the child highlighted;
  - the no-data, invalid and offline-cached states.
- [ ] **Step 2:** Implement it.
- [ ] **Step 3:** Run `npm test` and `bash tests/run-browser.sh`. Look at 390 px light and dark screenshots of `parent.html`.
- [ ] **Step 4:** Commit: `feat(parent): publish snapshots after sync; read-only parent page`.

### Task 4: Card back parent QR and the scanner guard

**Files:**
- Modify: `js/views/cards.js` (the per-student back and the setting), `js/core/card-layouts.js` (`backLayout` reserves the parent QR), `js/ui/card-export.js` (if backs are exported), `js/views/scan.js` + `js/core/qr-payload.js` (ignore parent URLs), `js/data/repo.js` (the device-local setting in `LOCAL_KEYS`) and `css/app.css`.
- Test: `tests/browser/cards-sizes.btest.js` / a new back test, and `tests/card-layouts.test.js`.

- [ ] **Step 1:** Write failing tests:
  - with sync on and the back enabled, each back holds a QR that decodes to `parentUrl` for the student whose front is mirrored opposite. Cover full and partial sheets, std-p (mixed turned) and lg-p.
  - The parent QR is ≥ 20 mm and the contact QRs are ≥ 15 mm.
  - The setting is hidden without sync.
  - Scanning a parent URL shows the scanner copy and records nothing.
- [ ] **Step 2:** Implement it.
- [ ] **Step 3:** Run `npm test` and `bash tests/run-browser.sh`. Look at a printed-back screenshot.
- [ ] **Step 4:** Commit: `feat(cards): each card back carries the parent page QR`.

### Task 5: e2e, docs and release 1.6.0

- [ ] **Step 1:** Extend the e2e:
  - `sync-e2e.mjs` publishes from phone A, then opens `parent.html` from a back QR URL and sees the attendance;
  - `firefox-print.mjs` with the back on decodes the parent QRs of a mixed std-p sheet;
  - verify-ui gets parent page screenshots and a11y.
- [ ] **Step 2:** Run the full gate (the same commands as the roles plan's Task 4). All must pass.
- [ ] **Step 3:** Docs: USER-GUIDE (a parent section with the privacy line), SYNC-SERVER (routes and migration), ARCHITECTURE, CHANGELOG 1.6.0, and the version bump.
- [ ] **Step 4:** Commit: `chore: v1.6.0 — parent page`.
