# Daily-first UX, part 2 (1.8.0) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- browse screens lose their setup tools into one «أدوات» menu;
- printing works on "what changed since the last print";
- settings put daily device preferences first and danger last.

**Architecture:**
- **Students:** a `<details>` menu in `js/views/students.js`.
- **Cards:** in `js/views/cards.js`:
  - a device-local `cardsPrintedAt`;
  - a «الجديدة» filter;
  - `?ids=` / `?new=1` route params;
  - a collapsible options box.
- **Hand-offs:** `student-import.js`, `quick-photos.js` and `student-form.js` switch to `?ids=` / `?id=`.
- **Settings:** a reorder in `settings.js`.

**Tech Stack:** as in 1.7.0.

**Spec:** docs/specs/2026-12-09-daily-first-ux-design.md (sections 3–5). The audit is `.superpowers/ux-audit.md`.

## Global Constraints

- **Students «أدوات»:**
  - One labeled «أدوات» `<details>` replaces the cards icon, the quick-photos button and the sort row.
  - Items: «طباعة البطاقات» (`data-action="print-cards"`, honours the halaqa filter), «طباعة الجديدة (n)» (only when n > 0), «إضافة الصور بسرعة (n)» (`data-action="quick-photos"`, supervisor, missing > 0), «استيراد من Excel» (`data-action="import"`, supervisor), and the existing `select[data-sort]`.
  - A scanner's menu has only print cards and sort.
  - The photo chips (`[data-photo-filter]`) show only when photos are missing and `photoDisplay.lists !== false`.
- **`cardsPrintedAt`:**
  - device-local, in LOCAL_KEYS;
  - set on `afterprint` after a non-empty print, and after a successful ZIP export;
  - its value is the timestamp of the print.
- **The «جديدة» set:** students with `createdAt > cardsPrintedAt` or `photoAt > cardsPrintedAt`, excluding stubs created from a scanned card (`fromCard`), and excluding deleted students. When `cardsPrintedAt` is unset, every student counts.
- **Route params:**
  - `#/cards?new=1` selects the «الجديدة» set.
  - `#/cards?ids=a,b,c` selects exactly those ids (unknown ids are ignored).
  - The existing `?id=` and `?halaqa=` stay.
- **Cards filter chip:** «الجديدة منذ آخر طباعة (n)».
- **Hand-offs:**
  - The import toast «طباعة بطاقاتهم» goes to `?ids=` of the imported students.
  - The quick-photos end «طباعة البطاقات» goes to `?ids=` of the students photographed in that session.
  - The add-student success toast gains the action «طباعة بطاقته» → `#/cards?id=<id>`.
- **Options box:**
  - The set-once print options (size and «مقاسات أخرى», custom size, orientation, halaqa, punch, back side, the parent-QR back option, cut marks) go into `<details class="cards-options-box">` with the summary «خيارات الطباعة: <size> · <orientation> · …».
  - It is open while `cardsPrintedAt` is unset and closed afterwards.
  - Elements stay in the DOM with their selectors.
- **Settings:**
  - In عام, المظهر, الصوت and الاهتزاز come above the mosque name and logo.
  - «تصفير الحضور» moves to a separate «منطقة الخطر» card at the bottom of البيانات.
  - A «ماسح» sees «هذا الجهاز ماسح: يسجّل الحضور فقط» plus a «المزامنة» link first; the existing `[data-scanner-only]` notice stays below it.
  - Tab ids are unchanged.
- **Setup step 4 (from 1.7.0):** ticks from the real `cardsPrintedAt`. Remove the manual «تم» only if the step now ticks reliably; keep it if not.
- **Repo rules:**
  - no AI or assistant mentions;
  - no commit trailers;
  - version 1.8.0, with commit `chore: v1.8.0 — tools menu and print what changed`.

## Review Focus

1. **`afterprint` fires on cancel in some browsers.** `cardsPrintedAt` must not be set when the user cancels where that is detectable. Document the limit where it isn't (cancel still counts in Chrome). It must never be set for an empty print.
2. **A student edited without a photo change** must not count as new (`updatedAt` alone does not count).
3. **Tests clicking into a closed `<details>`** must open it first. Visibility assertions must be updated deliberately, not weakened.
4. **The «أدوات» menu** must be keyboard and screen-reader operable in RTL, and must close on outside tap and on Escape.
5. **The hand-off links with 300+ ids** must stay within URL limits. Use the selection in memory or session storage when the list is long, and document the approach.

---

### Task 1: The students «أدوات» menu

**Files:** `js/views/students.js`, `css/app.css`. Tests: `tests/browser/roles.btest.js`, `badges.btest.js`, `students-sort.btest.js`, and a new `ux-tools.btest.js`.

- [ ] Failing tests:
  - menu items per role;
  - the chips only when photos are missing;
  - sort still persists;
  - the menu works by keyboard and closes on Escape.
- [ ] Implement. Update the existing tests by opening the menu where they click.
- [ ] Run the tests. Look at 390 px light and dark screenshots.
- [ ] Commit `feat(students): one «أدوات» menu for the occasional tools`.

### Task 2: Print what changed

**Files:** `js/views/cards.js`, `js/data/repo.js`, `js/views/student-import.js`, `js/views/quick-photos.js`, `js/views/student-form.js`, `js/views/setup.js`, `js/views/students.js` (the «طباعة الجديدة (n)» count). Tests: `cards.btest.js`, `cards-sizes.btest.js`, `import.btest.js`, and a new `print-new.btest.js`.

- [ ] Failing tests:
  - the «جديدة» membership: new, photo changed, edited-only excluded, stubs excluded;
  - `?new=1`, `?ids=`, and a long ids list;
  - `cardsPrintedAt` written after a print and a ZIP, not after an empty print;
  - the three hand-offs;
  - the options box open on first use and closed after;
  - setup step 4 ticks.
- [ ] Implement.
- [ ] Run the tests plus `node tests/e2e/firefox-print.mjs`.
- [ ] Commit `feat(cards): print only the new and changed cards`.

### Task 3: Settings tidy

**Files:** `js/views/settings.js`, `css/app.css`. Tests: `settings.btest.js`, `roles.btest.js`.

- [ ] Failing tests:
  - the order inside عام;
  - the danger card holds the reset;
  - the scanner's role line comes first and the notice is kept.
- [ ] Implement, run the tests, look at screenshots.
- [ ] Commit `feat(settings): daily preferences first, dangerous actions last`.

### Task 4: e2e, docs and release 1.8.0

- [ ] verify-ui: screenshots and a11y for the «أدوات» menu (open), the cards options box, the «جديدة» chip and the settings order. Update the click paths and baselines.
- [ ] Full gate, the same as 1.7.0. All must pass.
- [ ] Docs:
  - USER-GUIDE: «أدوات», printing the new cards, settings order;
  - ARCHITECTURE, TESTING, CHANGELOG 1.8.0;
  - the version bump.
- [ ] Commit `chore: v1.8.0 — tools menu and print what changed`.
