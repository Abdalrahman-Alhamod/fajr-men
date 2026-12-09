# Device Roles («مشرف» / «ماسح») — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A main device can invite a phone, or switch an existing one, as «مشرف» (full) or «ماسح» (attendance only). The sync server enforces the role.

**Architecture:**
- **The server (`server/src/handler.js`, D1)** stores the role on invites and devices. It refuses non-`day` pushes from scanners and returns the caller's role on pull.
- **The client** learns its role from pull. It hides write actions for scanners, drops refused outbox keys after a demotion, and offers the role choice in the invite and the device list.

**Tech Stack:** Cloudflare Worker + D1 (`server/`, tested through `tests/server/handler.test.js` with the D1 shim), plain ES modules, IndexedDB, `node:test`, browser `.btest.js` suites, and `tests/e2e/sync-e2e.mjs`.

**Spec:** docs/specs/2026-12-09-device-roles-design.md

## Global Constraints

- **Roles:** the server values are `main | member | scanner`, and the Arabic labels are «رئيسي» / «مشرف» / «ماسح». A scanner may push only kind `day`. `reset` stays main-only.
- **Refusal:** a scanner's push of any other kind fails as a whole batch, with `403 {error:'forbidden_kind'}`.
- **Old clients:** an invite without a role makes a `member`. A recovery join is always `main`. At least one main must remain after any role change.
- **Pull response:** `GET /v1/pull` adds `role` (the caller's current role).
- **Scanner UI copy (verbatim):**
  - «هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل»
  - «بطاقة غير معروفة على هذا الجهاز — زامن أو اطلب من المشرف إضافته»
  - «تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته غير المرسلة»
  - invite choice: «مشرف — كل شيء» / «ماسح — تسجيل الحضور فقط»
  - device actions: «جعله ماسحاً» / «جعله مشرفاً»
- **Repo rules:**
  - no AI or assistant mentions;
  - plain conventional commits with no trailers;
  - new runtime files go in the `sw.js` precache list.
- **Release:** version 1.5.0 in `sw.js` `VERSION`, `js/version.js` and `package.json`, with commit `chore: v1.5.0 — device roles`.

## Review Focus

1. **A phone demoted while it holds unsent student edits.** It must not loop on refused pushes. Its `day` changes must still go out, and the refused records must come back from the server.
2. **A scanner scanning an unknown card.** It must not create a card stub or queue a `student` record.
3. **The last main device** trying to turn itself (or the only other main) into a scanner or a member. Refused, with the existing message.
4. **An old client (v1.4) joined to a group whose invite said `scanner`.** It gets the scanner role. Its non-`day` pushes are refused, and it doesn't crash or wipe anything. Its refused keys must not be lost on the server side.
5. **A scanner's settings page.** Device-local settings (theme, sound, card print options) stay editable. Synced settings and restore are hidden, with no blank tabs.

---

### Task 1: Server roles

**Files:**
- Modify: `server/src/handler.js` and `server/schema.sql`.
- Create: `server/migrations/0002_roles.sql`, holding `ALTER TABLE invites ADD COLUMN role TEXT NOT NULL DEFAULT 'member';`.
- Test: `tests/server/handler.test.js`.

**Interfaces:**
- **Produces:**
  - `POST /v1/invites` accepts `{role?}`;
  - join assigns `invite.role`;
  - `PATCH /v1/devices/:id` accepts `{role:'main'|'member'|'scanner'}`;
  - push gives 403 `forbidden_kind` for a scanner's non-`day` kinds;
  - the pull JSON has `role`.

- [ ] **Step 1:** Write the failing server tests, one per Global Constraint and Review Focus 3–4: invite role, join role, scanner `day` accepted, `student`/`photo`/`setting` gives 403 `forbidden_kind`, `reset` gives 403, PATCH with the last-main guard, pull `role`, and a default `member`.
- [ ] **Step 2:** Implement it. Make sure the D1 shim applies the new column; update `schema.sql` so fresh databases have it.
- [ ] **Step 3:** Run `npm test` and expect it to pass.
- [ ] **Step 4:** Commit: `feat(sync-server): device roles with a scanner role enforced on push`.

### Task 2: Client role plumbing and demotion

**Files:**
- Modify: `js/data/sync.js` (store the role from pull; handle `forbidden_kind`), `js/data/sync-api.js`, `js/data/repo.js` / `js/data/repo-sync.js` (drop refused outbox keys and mark them for re-pull), and the role getter used by the views (`setSyncRole` / the existing role state).
- Test: the browser sync suites.

**Interfaces:**
- **Produces:** `isScanner()` (or the existing role state plus a helper) that the views use; the role values are `'main'|'member'|'scanner'|null`.
- **Produces:** on `forbidden_kind`:
  - drop the outbox keys that aren't `day:`;
  - force their remote versions to win at the next pull, by pulling from 0 or a per-key refetch, whichever is simpler and correct;
  - retry the push;
  - show the demotion toast once.

- [ ] **Step 1:** Write failing tests:
  - a pull carrying `role: 'scanner'` updates the stored role;
  - a refused push drops the `student:`/`photo:`/`setting:` keys, keeps the `day:` keys, and the next run pushes them;
  - after the next pull, the local student equals the server's version;
  - the toast is shown once.
- [ ] **Step 2:** Implement it.
- [ ] **Step 3:** Run `npm test` and `bash tests/run-browser.sh`.
- [ ] **Step 4:** Commit: `feat(sync): learn this device's role on pull; drop refused edits after a demotion`.

### Task 3: Scanner UI and the invite/device-list role choices

**Files:**
- Modify:
  - `js/views/students.js` (FAB and empty-state actions);
  - `js/views/student-detail.js` (edit, delete and photo actions; merge);
  - `js/views/student-form.js`, `js/views/student-import.js` and `js/views/quick-photos.js` (the scanner notice);
  - `js/views/scan.js` (an unknown card as a scanner);
  - `js/views/settings.js` (hide synced tabs and restore);
  - `js/views/settings-sync.js` (the invite role choice, the role badges and actions);
  - `js/ui/duplicates.js`;
  - `css/app.css`.
- Test: a new `tests/browser/roles.btest.js`.

**Interfaces:**
- **Consumes:** the role helper from Task 2, and the API from Task 1 (the invite body `{role}`, PATCH role).

- [ ] **Step 1:** Write failing browser tests covering every scanner restriction in the spec's client section, Review Focus 2 and 5, the invite role choice (the request body carries the role), and the device-list actions (the PATCH body).
- [ ] **Step 2:** Implement it. A hidden action never leaves an empty container or a dead end.
- [ ] **Step 3:** Run `npm test` and `bash tests/run-browser.sh`. Look at 390 px screenshots: the scanner students page, the scanner settings, and the invite dialog with the role choice.
- [ ] **Step 4:** Commit: `feat(sync): «ماسح» devices record attendance only; role choice in invites and the device list`.

### Task 4: e2e, docs, deploy notes and release 1.5.0

**Files:**
- Modify: `tests/e2e/sync-e2e.mjs` (a third, scanner phone: its scans reach the others; it can't open the edit form), `tests/e2e/verify-ui.mjs` (scanner screenshots and a11y), `docs/USER-GUIDE.md`, `docs/SYNC-SERVER.md` (the migration command and the API), `docs/ARCHITECTURE.md`, `CHANGELOG.md` and the version bump.

- [ ] **Step 1:** Update the e2e and run the full gate:
  - `npm test`
  - `bash tests/run-browser.sh`
  - `node tests/offline-check.mjs <url> <dir>`
  - `node tests/update-check.mjs <url>`
  - `node tests/e2e/verify-ui.mjs <url> <dir>`
  - `node tests/e2e/firefox-print.mjs <url> <dir>`
  - `node tests/e2e/sync-e2e.mjs`
  - `node tests/perf/perf.mjs`

  All must pass.
- [ ] **Step 2:** Docs and the version bump; `tests/sw-assets.test.js` must pass.
- [ ] **Step 3:** Commit: `chore: v1.5.0 — device roles`.
