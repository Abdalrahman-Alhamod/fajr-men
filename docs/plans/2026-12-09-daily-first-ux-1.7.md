# Daily-first UX, part 1 (1.7.0) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a clean dawn screen, nav ordered by frequency, a 3-tab «ماسح» app, and a self-ticking «تجهيز البرنامج» screen that new installs land on.

**Architecture:** small changes to the shell (`js/app.js`, `js/ui/backup-banner.js`, `css/app.css`, `manifest.webmanifest`), the scan manual picker, the student page, the today view, plus one new view `js/views/setup.js` and route `/setup`. Device-local keys go in `LOCAL_KEYS` (`js/data/repo.js`).

**Tech Stack:** plain ES modules, IndexedDB, no build step. Tests are `npm test`, `bash tests/run-browser.sh` and the e2e scripts in docs/TESTING.md.

**Spec:** docs/specs/2026-12-09-daily-first-ux-design.md. The audit with file:line evidence is `.superpowers/ux-audit.md` in the main worktree; copy it into the plan workspace.

## Global Constraints

- **Every route and feature stays reachable.** Existing links (`#/cards?id=`, `#/settings?tab=`) and test selectors (`data-action`, `data-sort`, `data-past-link`, `data-settings-tab`, `[data-scanner-only]`) keep working.
- **Navigation:**
  - Phone nav order: المسح · اليوم · الطلاب · الشرف · التقارير.
  - A «ماسح» gets المسح · اليوم · الطلاب. The nav re-renders on a role change.
  - `.nav-items` uses auto columns.
- **Backup banner:** never shown on `#/scan`, and never shown on a «ماسح».
- **«المزيد» row:** at the bottom of اليوم, shown to everyone. Its links are «لوحة الشرف» and «التقارير».
- **Manifest `shortcuts`:**
  - «المسح» → `./#/scan`
  - «تقرير اليوم» → `./#/today`
  - «لوحة الشرف» → `./#/honor`
- **Small moves:**
  - Manual picker: «تسجيل لتاريخ سابق» moves below the list, next to «إغلاق», as a ghost link.
  - Student page: «حذف» becomes a small text button under the tiles; the tiles are تعديل · بطاقة QR · Excel.
- **`#/setup` route:** title «تجهيز البرنامج», nav `settings`, back `#/settings`.
- **Setup checklist** (each item is done from data, and each links to the screen that does the job):
  1. اسم المسجد وشعاره. Required. Done when `mosqueName` is set.
  2. الطلاب. Required. Done when there is at least one student. Buttons: «استيراد من Excel» (primary) and «إضافة طالب».
  3. صور الطلاب. Optional. Done when no photos are missing. Buttons: «إضافة الصور بسرعة (n)» and «لن نستخدم الصور» (turns photo display off everywhere).
  4. طباعة البطاقات. Required. Done when the device-local `cardsPrintedAt` is set. Until 1.8.0 writes it, a «تم» button sets it.
  5. أجهزة أخرى. Optional. Done when sync is on.
  6. تثبيت التطبيق. Optional. Done when in standalone display mode.
- **Setup actions:** «ابدأ المسح», and «إخفاء قائمة التجهيز», which sets the device-local `setupDismissed`.
- **«أدوات التجهيز»:** an always-visible list under the checklist, linking to import, quick photos, halaqas, card-back links, card options, posts/WhatsApp, devices and install.
- **First-run redirect:** when there are no students, the device is not a scanner, setup is not dismissed, the hash is empty or `#/scan`, and there is no `?seed` → `#/setup`.
- **Zero students on the scan screen:** a supervisor sees a slim card «لا يوجد طلاب بعد» with «تجهيز البرنامج». The camera still starts. A scanner keeps its current empty text.
- **Settings top row:** a permanent «تجهيز البرنامج» row with progress «٣ من ٤» (the required items).
- **Repo rules:**
  - no AI or assistant mentions;
  - plain conventional commits with no trailers;
  - new files go in `sw.js` ASSETS;
  - version 1.7.0, with commit `chore: v1.7.0 — daily-first screens and program setup`.

## Review Focus

1. **A returning user lands on `#/setup`.** This must never happen with students, on a scanner, after dismissal, or with an explicit deep link.
2. **The «ماسح» nav and a role change while open.** No stale fourth or fifth tab, and no dead links.
3. **The backup banner** is suppressed on scan, yet still reachable and shown elsewhere when it is due.
4. **«لن نستخدم الصور»** must stop the photo nags app-wide without deleting photos.
5. **RTL and the 390 px layout** of the setup screen, and nav with 3 vs 5 items, in light and dark.

---

### Task 1: Dawn and daily cleanup

**Files:** `js/app.js`, `js/ui/backup-banner.js`, `css/app.css`, `manifest.webmanifest`, `js/views/scan.js` (picker), `js/views/student-detail.js`, `js/views/today.js`. Tests: `tests/browser/shell.btest.js`, `roles.btest.js`, `scan.btest.js`, and a new `ux-daily.btest.js`.

- [ ] Failing tests:
  - nav order;
  - scanner nav has 3 items, and re-renders on a role change;
  - banner hidden on scan and on a scanner, shown on today when due;
  - the «المزيد» row links;
  - the past-date link sits below the list;
  - «حذف» is a text button and still works;
  - the manifest shortcuts are valid.
- [ ] Implement.
- [ ] `npm test` + `bash tests/run-browser.sh`. Look at 390 px light and dark screenshots.
- [ ] Commit `feat(ui): a clean dawn screen; nav by frequency; a three-tab scanner app`.

### Task 2: «تجهيز البرنامج»

**Files:** create `js/views/setup.js`. Modify `js/routes.js`, `js/app.js` (boot redirect), `js/views/scan.js` (zero-student card), `js/views/settings.js` (top row), `js/data/repo.js` (LOCAL_KEYS `setupDismissed`, `cardsPrintedAt`), `css/app.css` and `sw.js`. Tests: `tests/routes.test.js`, `sw-assets`, a new `tests/browser/setup.btest.js`, `tests/offline-check.mjs` ROUTES, and the verify-ui ROUTES.

- [ ] Failing tests:
  - each item ticks from data;
  - redirect only under the exact guard (cover each negative case);
  - dismiss works;
  - «لن نستخدم الصور» turns photo display off and keeps photos;
  - «تم» on step 4 sets `cardsPrintedAt`;
  - the settings row progress counts the required items;
  - the zero-student scan card shows for a supervisor and not for a scanner.
- [ ] Implement.
- [ ] Run the tests. Look at screenshots of the empty, half-done and done states.
- [ ] Commit `feat(setup): a self-ticking program setup screen for the first days`.

### Task 3: e2e, docs and release 1.7.0

- [ ] verify-ui: add the setup screenshots and a11y (empty, half and done states, light and dark, 390 and desktop) and the scanner nav. Update the nav baselines.
- [ ] Full gate:
  - `npm test`
  - `bash tests/run-browser.sh`
  - `node tests/offline-check.mjs`
  - `node tests/update-check.mjs`
  - `node tests/e2e/verify-ui.mjs`
  - `node tests/e2e/firefox-print.mjs`
  - `node tests/e2e/sync-e2e.mjs`
  - `node tests/perf/perf.mjs`

  All must pass.
- [ ] Docs:
  - USER-GUIDE: rewrite the first-run section around «تجهيز البرنامج»; add the new nav order and the scanner's 3 tabs.
  - ARCHITECTURE, TESTING, CHANGELOG 1.7.0.
  - The version in `package.json`, `js/version.js` and `sw.js`.
- [ ] Commit `chore: v1.7.0 — daily-first screens and program setup`.
