# Student Sorting and Excel Import — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- A remembered sort select on the students list.
- A no-op save fix.
- An all-or-nothing Excel/CSV student import with a preview.

**Architecture:**
- **Pure logic lives in `js/core`:**
  - `sortStudents` goes in `js/core/search.js`;
  - the import parsing and validation go in the new `js/core/student-import.js`, which takes an array of rows, so there is no SheetJS dependency in core.
- **IndexedDB writes go in `js/data/repo.js`:** the `updateStudent` no-op and the new `importStudents`.
- **Views:**
  - `js/views/students.js` gets the sort select;
  - the new `js/views/student-import.js` page reads the file with SheetJS and drives the core.

**Tech Stack:**
- Plain ES modules, no build step.
- The vendored SheetJS mini (`vendor/xlsx.mini.min.js`, the `XLSX` global).
- IndexedDB.
- Tests: `node:test` unit tests, browser `.btest.js` suites, and the headless e2e scripts.

**Spec:** docs/specs/2026-12-09-sort-and-import-design.md

## Global Constraints

- **Copy:**
  - All UI copy is Arabic and is quoted verbatim from the spec where the spec gives it.
  - Numbers shown in the UI use Arabic-Indic digits (`toArabicDigits`, `countLabel`).
- **Sort setting:** key `studentsSort`, values `name|added|edited|most|least`, default `name`, added to `LOCAL_KEYS` in `js/data/repo.js`. It is never synced, never backed up, and survives a replace-restore.
- **Import limits:** 5 MB file size, 2000 data rows, and the first sheet only. Accepted files are `.xlsx`, `.xls` and `.csv`.
- **Import is all-or-nothing:**
  - one transaction through the existing create path (`createIn`), with unique names (`nameKey`) and the sync outbox;
  - `registeredOn` is today;
  - existing students are never updated.
- **Phone:** 6–15 digits after cleaning, else empty with a warning. **Birth date:** an Excel date, `YYYY-MM-DD`, `D/M/YYYY` or `D-M-YYYY`, and not in the future, else empty with a warning.
- **New files:**
  - every new runtime file goes in the service worker precache list in `sw.js`, and `tests/sw-assets.test.js` must pass;
  - the route `#/students/import` («استيراد الطلاب», nav `students`, back `#/students`) is added before `/student/:id` in `js/routes.js`.
- **Repo rules:**
  - no mention of AI or assistants anywhere;
  - plain conventional commit messages with no trailers.
- **Release:** version 1.4.0 in `sw.js` `VERSION`, `js/version.js` and `package.json`, with commit `chore: v1.4.0 — sorting and Excel import`.

## Review Focus

1. **An Excel phone column stored as numbers** (0501234567 becomes 501234567) or as `5.01E+08`. Import must use the displayed text, and must never produce an exponent string.
2. **A file whose first row is a title** («قائمة طلاب الحلقة») above the real header. The header search over the first 5 rows must skip it, and a title row must not become a student.
3. **Name spelling variants** inside the file and against existing students (أحمد/احمد, ة/ه). They must be flagged as duplicates by `nameKey`, not imported twice.
4. **A sync pull landing between preview and confirm** that adds a same-named student. The in-transaction unique check must refuse the whole import with a clear message; nothing may be half-saved.
5. **Saving the edit form without changes**, and the quick-photos flow. Neither may stamp `updatedAt`, nor set `photoAt`, unless something really changed, so «آخر تعديل» stays truthful.

---

### Task 1: Sort core and no-op save

**Files:**
- Modify: `js/core/search.js` (add `sortStudents`), `js/data/repo.js` (`updateStudent` no-op, `studentsSort` default + `LOCAL_KEYS`), `js/views/student-form.js` (send `photo` only when changed), `js/types.js` (setting doc).
- Test: `tests/small.test.js` or a new `tests/sort.test.js`; browser: `tests/browser/` suite covering the form save.

**Interfaces:**
- **Produces:** `sortStudents(students, by, stats)` returns a new array. Its parameters:
  - `by` is one of `name|added|edited|most|least`;
  - `stats` is a `Map(id → {presentCount, rate})`;
  - an unknown `by` gives the `name` order.
- **Produces:** `updateStudent(id, patch)` returns the stored record unchanged when no patched field differs after cleaning: no stamp, nothing queued. A `photo` patch counts as a change only when the Blob differs (a different size or type, or different bytes; compare the bytes when the sizes are equal).

- [ ] **Step 1:** Write failing unit tests:
  - each order;
  - ties broken by name;
  - `least` puts a null rate last;
  - stubs (`fromCard`) last in `edited`;
  - an unknown `by` behaves as `name`.
- [ ] **Step 2:** Write a failing test (browser or fake-IndexedDB, whichever the repo already uses for repo.js):
  - `updateStudent(id, {name: same, halaqa: same})` keeps `updatedAt` and queues nothing;
  - a real change still stamps;
  - an identical photo Blob does not set `photoAt`.
- [ ] **Step 3:** Implement it, and make the form send `photo` only when the user picked, retook or removed the photo.
- [ ] **Step 4:** Run `npm test` and `bash tests/run-browser.sh`. Expect both to pass.
- [ ] **Step 5:** Commit: `feat(students): sort helper; saving without changes is not an edit`.

### Task 2: Sort select on the students list

**Files:**
- Modify: `js/views/students.js`, `css/app.css`, and the students browser test.

**Interfaces:**
- **Consumes:** `sortStudents` from Task 1, the `studentsSort` setting, and `timeAgo(ms)` from `js/core/format.js`.
- **Produces:** the DOM hook `select[data-sort]`, whose option values are the sort keys.

- [ ] **Step 1:** Write failing browser tests:
  - the select exists with the 5 labels from the spec, in the spec's order;
  - choosing `most` reorders the rows by this month's count;
  - the choice survives leaving the page and coming back (the setting is saved);
  - in `edited`, a photo-changed student shows «تغيّرت الصورة» plus `timeAgo`, and another shows «عُدّل» plus `timeAgo`;
  - the sort combines with search and the halaqa filter.
- [ ] **Step 2:** Implement it:
  - one compact `<select>` labelled «ترتيب» in the existing filter area; no new bar;
  - the sub-line item appears only in `edited`.
- [ ] **Step 3:** Run `npm test` and `bash tests/run-browser.sh`. Look at a 390 px screenshot of the students page.
- [ ] **Step 4:** Commit: `feat(students): remembered sort order on the students list`.

### Task 3: Import core (pure)

**Files:**
- Create: `js/core/student-import.js` and `tests/student-import.test.js`.

**Interfaces:**
- **Produces:** `detectColumns(rows)` returns `{headerRow: number|-1, map: {name: number|-1, halaqa, phone, birth}}`.
  - `rows` is an array of arrays of cells.
  - A cell is `{v, w, t}` (SheetJS raw value, displayed text and type), or a plain string or number.
- **Produces:** `buildPreview(rows, map, headerRow, existingStudents, today)` returns:
  `{items: [{row: number, name, halaqa, parentPhone, birthDate, status: 'new'|'exists'|'dup'|'noname', warnings: string[]}], counts: {new, exists, dup, noname}}`.
  - `row` is the 1-based sheet row number.
  - Completely empty rows are omitted.
- **Produces:** `MAX_ROWS = 2000`, `MAX_BYTES = 5 * 1024 * 1024`, and `excelSerialToYmd(n)`.
- Constants: the header aliases and the warning and status texts are exactly as in the spec.

- [ ] **Step 1:** Write failing tests for every spec rule:
  - headers in row 1;
  - a title row before the header;
  - no header, so the mostly-text column is the name;
  - phones: leading 0 kept from `w`, Arabic digits, numeric without exponent, too short/long → empty plus warning;
  - dates: serial, `D/M/YYYY`, ISO, future → empty plus warning;
  - statuses: exists, in-file duplicate keeps the first, spelling variants, noname;
  - more than 2000 data rows → a thrown error with the Arabic message.
- [ ] **Step 2:** Implement it.
- [ ] **Step 3:** Run `npm test` and expect it to pass.
- [ ] **Step 4:** Commit: `feat(import): parse and check a student list from spreadsheet rows`.

### Task 4: Import page, save and entry points

**Files:**
- Create: `js/views/student-import.js`.
- Modify:
  - `js/data/repo.js`: `importStudents(items)` runs one transaction calling `createIn` for each item, plus a unique check, and throws without saving anything on any failure;
  - `js/routes.js`, `js/app.js` (if views are registered there), `js/views/students.js` (the empty-state action), `js/views/settings.js` (the data-tab row), `js/ui/excel.js` (the template download), `css/app.css` and `sw.js` (precache).
- Test: a new `tests/browser/import.btest.js`.

**Interfaces:**
- **Consumes:** `detectColumns`, `buildPreview`, `MAX_ROWS` and `MAX_BYTES` from Task 3; `XLSX.read(data, {type:'array', cellDates:false})` and `XLSX.utils.sheet_to_json(ws, {header:1, raw:false})`. Prefer reading the cell objects directly so both `v` and `w` are available.
- **Produces:** `importStudents(items)` returns `Promise<Student[]>`. The DOM hooks are:
  - `[data-import-file]` (the file input);
  - `[data-import-template]`;
  - `[data-import-summary]`;
  - `[data-import-status="<status>"]` (the filter chips);
  - `[data-import-map]` (the mapping line and its selects, `select[data-map-field="name|halaqa|phone|birth"]`);
  - `[data-import-confirm]`;
  - `[data-import-again]`.

- [ ] **Step 1:** Write failing browser tests. They build a real xlsx in the test with `XLSX.utils.aoa_to_sheet` and `XLSX.write`. Cover:
  - the preview counts and chips;
  - a mapping change re-running the preview;
  - confirm creating the students, with their outbox entries queued;
  - a same-named student added between preview and confirm, so the confirm refuses and nothing is saved;
  - an oversize file refused;
  - the empty state showing «استيراد من Excel»;
  - the settings data tab row;
  - the template download producing a readable xlsx with the four headers.
- [ ] **Step 2:** Implement the page following the spec's steps 1–3. Show the success toast «أُضيف … طالباً» with the action «طباعة بطاقاتهم» linking to `#/cards`.
- [ ] **Step 3:** Run `npm test` and `bash tests/run-browser.sh`. Look at 390 px screenshots of steps 1 and 2.
- [ ] **Step 4:** Commit: `feat(import): import students from an Excel or CSV file`.

### Task 5: e2e, docs and release 1.4.0

**Files:**
- Modify: `tests/e2e/verify-ui.mjs`. Add screenshots of the sort select and of the import page (choose and preview) at light/dark × 390/1280, and include the import page in the a11y checks.
- Modify: `docs/USER-GUIDE.md` (sorting, and an import section that mentions the template), `docs/ARCHITECTURE.md`, `CHANGELOG.md` (1.4.0), `README.md` (only if it lists features), and the version bump.

- [ ] **Step 1:** Update verify-ui and run the full gate:
  - `npm test`
  - `bash tests/run-browser.sh`
  - `node tests/offline-check.mjs <url> <dir>` (create the dir first)
  - `node tests/update-check.mjs <url>`
  - `node tests/e2e/verify-ui.mjs <url> <dir>`
  - `node tests/e2e/firefox-print.mjs <url> <dir>`
  - `node tests/perf/perf.mjs`

  All must pass.
- [ ] **Step 2:** Write the docs and bump the version. `tests/sw-assets.test.js` must pass.
- [ ] **Step 3:** Commit: `chore: v1.4.0 — sorting and Excel import`.
