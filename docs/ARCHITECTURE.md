# Architecture — رجال الفجر (Fajr attendance PWA)

> **ملخص بالعربية.** «رجال الفجر» تطبيق ويب تقدّمي (PWA) من ملفات ثابتة فقط — HTML وCSS وJavaScript (وحدات ES) — دون
> خطوة بناء ودون أي مكتبة تُحمَّل من الإنترنت. تُحفظ كل البيانات في IndexedDB على جهاز المشرف، ويعمل التطبيق
> كاملاً دون إنترنت بعد أول فتح عبر Service Worker يخزّن كل الملفات مسبقاً. الشيفرة مقسّمة إلى طبقات: منطق بحت بلا
> واجهة (`js/core`) يُختبر في Node، ومستودع بيانات وحيد يكتب في IndexedDB (`js/data`)، وأدوات واجهة (`js/ui`)،
> وشاشات (`js/views`) يحمّلها موجّه بسيط بالـ hash. الحضور سجل واحد لكل طالب في اليوم (`studentId_date`)، والحذف
> «ناعم» بعلامة، والدمج يعتمد الأحدث `updatedAt`، فيمكن دمج نسخ عدة أجهزة دون تكرار. واتساب مجرد وجهة مشاركة
> (قائمة المشاركة في النظام أو رابط wa.me)، فلا واجهات مدفوعة. **المزامنة بين جوالات المسجد اختيارية**: صندوق بريد
> مشفَّر طرفاً لطرف على Cloudflare المجاني (`server/`) لا يرى إلا بيانات مقفلة، وكل تعارض يُحسم على الأجهزة بقواعد دمج
> حتمية (§13). هذه الوثيقة للمطوّرين (بالإنجليزية)؛ دليل
> المستخدم بالعربية في [USER-GUIDE.md](USER-GUIDE.md).

This document explains how the code is organised and the rules it implements. User-visible behaviour is described in
the user guide ([USER-GUIDE.md](USER-GUIDE.md)); section references below (§3.2 …) point to sections of this document.

## 1. Constraints that shape everything

| Constraint | Consequence in the code |
|---|---|
| Zero cost, no accounts, an **optional** sync server | Static files on GitHub Pages; all data in the browser (IndexedDB); WhatsApp only as a share target. Multi-device sync is opt-in: an end-to-end encrypted mailbox on Cloudflare's free plan (`server/`), self-hostable, configurable URL; with sync off nothing leaves the device (§13). |
| Works offline at Fajr | Service worker precaches every file (`sw.js` `ASSETS`); fonts and libraries are vendored (`fonts/`, `vendor/`). |
| No build step (simplicity, easy hosting and contribution) | Native ES modules, plain CSS, JSDoc for types; `index.html` loads `js/app.js` directly. |
| Minimum: iOS/iPadOS 15.4 or a current browser | `index.html` feature-checks `crypto.randomUUID` and `structuredClone` before the app boots and otherwise shows «حدّث نظام الجهاز أو المتصفح»; `BroadcastChannel` and `inert` are optional. |
| iPhone (Safari) is a first-class target | jsQR fallback (no `BarcodeDetector` on iOS), audio unlock on first tap, Web Share for files, `navigator.storage.persist()`. |
| Arabic, right-to-left | `<html lang="ar" dir="rtl">`, CSS logical properties, Arabic-Indic digits in the UI, Latin digits in exports (Excel, file names). |
| Data must never be lost | Every change is saved immediately; soft deletes; validated backups; automatic backup before reset/replace; reminder after 7 days. With sync, every phone keeps a full copy; conflicts are resolved by deterministic joins that never drop a live record (§13). |
| Scanning never waits for the network | Sync runs in the background on its own triggers; a scan only writes IndexedDB and queues an outbox key in the same transaction. |

## 2. Layers

```
index.html ── js/app.js (boot, theme, shell, brand, router wiring, ?seed dev hooks)
                │
                ├── js/router.js + js/routes.js      hash routes → lazy-loaded views
                ├── js/views/*.js                   one module per screen: render(root, params) → cleanup?
                │      │ uses
                ├── js/ui/*.js                      DOM helpers, canvas/PNG, camera, share, PWA glue
                │      │ uses
                ├── js/data/sync.js → sync-api.js    sync engine (HTTPS to the optional server)
                ├── js/data/repo.js → js/data/db.js  the ONLY reader/writer of IndexedDB (+ repo-sync.js)
                │      │ uses
                └── js/core/*.js                    pure logic: no DOM, no IndexedDB, no globals (node-tested)
parent/ ── js/parent/*.js (بوابة الأهل, the parent portal, 1.9.0: its own SW and manifest, core modules only, no shell, no IndexedDB; §14)
mosque/ ── js/mosque/*.js (صفحة المسجد, the card-back QR's page, 1.10.0: data in the URL fragment, no SW, no storage; §15)
sw.js  (service worker: precache + offline + update flow)          vendor/ (jsQR, qrcode, SheetJS: classic scripts)
server/ (optional sync server: Cloudflare Worker + D1; imports js/core/pow.js and js/core/sync-crypto.js)
```

Dependency rule: **core ← data ← ui ← views ← app**. `js/core` never imports from the other layers and runs in Node
(`npm test`). Views never touch IndexedDB directly; they call `repo`. Views also never import `app.js` (that would
boot the app inside the browser tests) — the exceptions read `appState.settings` only.

### 2.1 Module map

| Module | Responsibility |
|---|---|
| **core** | |
| `core/dates.js` | `YYYY-MM-DD` arithmetic in UTC, Saturday–Friday weeks, Umm al-Qura Hijri via `Intl` (`islamic-umalqura`) with the ±1 offset, month ranges in both calendars. |
| `core/attendance.js` | Session days, presence index, the shared `countsAsPresent` predicate, per-student stats (present/absent/rate/streak), calendar day status, daily report, the plan of a bulk day edit (`planDayAttendance`). |
| `core/honor.js` | Honor boards: participants (≥ 1 day) and top attendees (competition ranking, ties may exceed 10). |
| `core/report.js` | Excel sheet rows (summary, grid, log, single student), report title, "all time" range. |
| `core/merge.js` | Merge two data sets (newest `updatedAt` wins, earliest `registeredOn`, `resetAt` rule) and count what a merge would remove (preview). |
| `core/backup.js` | Backup format v1: build, validate, file name, reminder rule, logo data-URL check. |
| `core/ids.js`, `core/qr-payload.js` | Student ids (6 chars, no look-alikes) and the QR text `FAJR1|<id>|<name>`; `isPortalLinkText` (a link to the portal, `…/parent/` or `…/parent.html`, any host, with or without a hash: the scanner names it instead of recording); `cleanQrName` (the name exactly as the door scanner reads it). |
| `core/search.js` | Arabic-normalized search (hamza/alef/ta-marbuta/harakat folding), halaqa filters and `sortStudents` (the students list orders: name, added, edited, most / least present this month; ties by name; card stubs last when edited). |
| `core/student-import.js` | Spreadsheet import, pure (no DOM, storage or `XLSX` global): header detection in the first 5 rows (known Arabic/English headers after normalization) or, without headers, the first mostly-text column of the first 20 rows as the name; cell cleaning (phone from the displayed text, 6–15 digits; birth date from an Excel serial, `YYYY-MM-DD`, `D/M/YYYY`, `D-M-YYYY`, not in the future); `buildPreview` gives each non-empty row a status (`new`, `exists`, `dup`, `noname`, by `nameKey`) and its warnings; the limits (2000 rows, 5 MB) and the user-facing messages. |
| `core/scan-gate.js` | 3-second cooldown per QR text for the camera loop. |
| `core/card-layouts.js` | The card geometry, in millimetres: sizes and orientations, custom sizes, sheet packing (slots, some turned), crop marks, pages, badge content boxes, printed QR size, and the back of a card (`backLayout`: the brand header, one mosque QR with its label, the portal block; moved here from `views/cards.js` in 1.6.0, which re-exports it). |
| `core/whatsapp.js` | wa.me links, phone normalization to international digits, message templates and message texts. |
| `core/zip.js` | Store-only ZIP writer (CRC-32, UTF-8 names, Blob parts). |
| `core/pdf.js` | Minimal PDF 1.4 writer: one baseline JPEG per page embedded as-is (DCTDecode), fitted in A4 margins, classic xref. |
| `core/social.js` | `settings.socialLinks` (clean/validate), `socialEntries()` (absolute URLs, Telegram @handle → t.me, phone → wa.me with the country code; a local number without one is skipped) and `mosquePageHref()`: the card back's one QR, the mosque page with those links. |
| `core/social-links.js` | No imports: the link kinds, labels, `absUrl`/`shortUrl` and `linkEntry`, shared with the mosque page and the portal (which must not load `core/whatsapp.js`). |
| `core/mosque-page.js` | The mosque page's URL fragment (1.10.0): `encodeMosquePage(name, entries)` / `decodeMosquePage(fragment)` (version byte, one byte per ASCII or Arabic-block character, one-letter link codes with short forms for known addresses, base64url), `mosquePageUrl`, `mosquePageFromText` (a scanned `…/mosque/#…` link). |
| `core/pages.js` | `settings.studentsPerImage` (5–40, default 15: clean/validate), pagination, «١ من ٣» labels, page file names. |
| `core/names.js` | Unique names: `nameKey` (folded comparison key), `duplicateGroups` (live students sharing a key), the «يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي» message. |
| `core/sync-join.js` | The deterministic joins of two versions of a synced record (student, photo, day, setting, reset; attendance keeps the earliest live `time`; a card stub never beats a real student), canonical JSON tie-break, the reset rule while synced (`resetDrops`) and the hybrid clock. |
| `core/sync-crypto.js` | Web Crypto only (runs in node, the browser and the Worker): data key, HKDF-derived AES-GCM and HMAC keys, `seal`/`open`, opaque `recordKey`, base64url. |
| `core/sync-code.js` | Invite and recovery codes (`FAJRSYNC1|I|…`, `FAJRSYNC1|R|…`), the printable recovery groups, `isSyncServer` (https, or http on localhost), `DEFAULT_SYNC_SERVER` (here since 1.6.0 so parent.html can use it; `data/sync.js` re-exports it). |
| `core/parent.js` | The parent page's data (§14): `makeSnapshotContext` (the group-wide work, once per publish) and `buildSnapshot` (one child: two months, streak, the honor board and the child's rank, ≤ 12 KB, the logo dropped first), `cardParentIds(id, name)` (`pid`, `pkey` from the card text), `portalUrl` / `portalShortText` (the portal link, `#s=` only off the default server; its printed short form), `encryptSnapshot` / `decryptSnapshot` (AES-128-GCM), `snapshotHash` (ignores the `at` stamp), `snapshotTag` (the content tag the server compares). |
| `core/cards-new.js` | «Print what changed» (1.8.0), pure. `newCardStudents(students, cardsPrintedAt)`: students created, or whose photo changed (`photoAt`), after `cardsPrintedAt` (an edit alone, a `fromCard` stub and a deleted student never count; no mark = every remaining student). `nextPrintedAt(students, printedIds, cardsPrintedAt, now)`: the new mark after a print or ZIP, `now` when the whole «جديدة» set was printed, otherwise just before the earliest change among the unprinted new students (they stay «جديدة»); never backwards; the first print always sets it. `cardsLinkFor(ids, store)` / `readSelection(token, store)` / `parseIdList`: a set of cards by link, `#/cards?ids=a,b,c` up to `IDS_IN_LINK_MAX` (150), longer lists in the tab's session storage under `?sel=<token>` (gone in another tab: nobody is selected, never the whole roster). |
| `core/setup.js` | «تجهيز البرنامج» (1.7.0), pure: `setupStatus` reads every item's tick from the data each time (no state of its own): name (`mosqueName`), students (≥ 1), photos (declined, or at least one student has a photo), cards (device-local `cardsPrintedAt`, or any attendance exists; attendance alone never writes `cardsPrintedAt`: it is the «new since last print» anchor of 1.8.0, written by a print, a ZIP and the setup «تم»), sync (on), install (standalone); `done`/`total` count the first four (`SETUP_TOTAL` = 4). `photosDeclined` (every `photoDisplay` place off; «لن نستخدم الصور» saves `PHOTOS_OFF`). `landOnSetup`, the first-run rule (below). |
| `core/pow.js` | Proof-of-work for group creation (SHA-256 leading zero bits), shared by the client and the Worker. |
| `core/format.js` | Arabic digits, plural phrases, percent, 12-hour time, avatar colours (WCAG contrast helper). |
| **data** | |
| `data/db.js` | `openDb` (schema v2: v1's `students`, `attendance`, `settings` plus `outbox` and `meta` for sync; another tab's upgrade closes the connection and calls back), `req`, `withTx` (resolves only after commit; aborts on throw). |
| `data/repo.js` | Settings, students (`updateStudent` stores nothing when no field changes after cleaning: no new `updatedAt`, no `photoAt`, no outbox entry; `importStudents` adds many in ONE transaction through the create path, re-checking unique names inside it, all or nothing), attendance, scan flow, bulk day edit (`setDayAttendance`), reset, export/import (+ `previewMerge` dry run), storage info, attendance read cache. Another tab's database upgrade drops the handle (writes fail with «تم تحديث قاعدة البيانات في نافذة أخرى — أعد تحميل التطبيق») and fires `fajr:db-closed` (app.js shows a sticky reload toast). |
| `data/repo-sync.js` | Sync side of the repository (re-exported by repo.js): sync state, outbox (`listOutbox`, `ackOutbox` by stamp), `queueAll`, `readForPush` (plaintext student/photo/day/setting/reset records; day entries compact, without id/date/studentId), `getSyncEnded`/`clearSyncEnded` (marker left when the server removed the device) and `applyRemote` (joins pulled records in one transaction, writes back what differs, observes the hybrid clock). While a sync state is stored, every repo mutation takes its stamps from the hybrid clock and queues its keys. |
| `data/sync-api.js` | One `fetch` wrapper per mailbox route (server/src/handler.js), `putParent` included; every failure is a `SyncError {code, status, retryAfter}` (`unreachable` when no answer arrived). Holds the push limits the engine batches by. |
| `data/parent-publish.js` | The portal publisher (§14): `publishParents` after a successful sync run, on every device but a «ماسح» scanner, at most every 30 minutes; uploads only the snapshots whose hash changed (bookkeeping in `meta` `parent-publish`, device-local, with the `refused` pids); `refusedCount()` for Settings → «بوابة الأهل». Never throws, never logs. |
| `data/sync.js` | The sync engine: `startSync`/`stopSync` (triggers: start, `online`, visible, 20 s after the last local write via repo's `fajr:outbox` event, every 5 min while visible), `syncNow` (push outbox in batches ≤ 200 rows / ~3 MB, ack after 200; pull pages, decrypt, `applyRemote`, then advance `lastSeq`; push again if anything is queued), one run per origin (Web Locks), backoff 30 s / 2 min / 10 min; a push refused for its content never stops the pull, a row over the server cap is dropped and noted (`too_large`), a member never pushes `reset:`; `syncStatus`/`onSyncStatus`, `dismissSyncEnded`, `needsSyncBeforeSend`. |
| **ui** | |
| `ui/dom.js` | `h()` element builder (no string handlers, unsafe URLs dropped), icons, toasts, accessible modals. |
| `ui/shell.js` | Page title, view cleanup registry. |
| `ui/period-picker.js` | Week/month picker in both calendars, halaqa filter select. |
| `ui/avatar.js`, `ui/image.js`, `ui/brand.js` | Avatars, photo/logo normalization, the shared logo object URL. |
| `ui/board-canvas.js` | Canvas renderer of the honor boards, the daily board and the QR card PNG. |
| `ui/board-pages.js` | The shared boards / daily report as pages: ≤ N students each, 1080 × ≤ 1920 px, names ≥ 34 px (JPEG at quality 0.92 for sharing, JPEG at 2× for the PDF). |
| `ui/share-pages.js` | «مشاركة» dialog: «عدد الطلاب في كل صورة» control, page previews, WhatsApp album + text, share sheet, PDF. |
| `ui/qr.js`, `ui/scanner.js`, `ui/feedback.js` | QR generation (SVG/matrix), camera scanning, beeps/vibration with iOS unlock. |
| `ui/share.js`, `ui/whatsapp-share.js` | Web Share / download (several files at once; a ZIP beyond 10 downloads), pre-rendered images for share buttons, WhatsApp flows. |
| `ui/excel.js` | SheetJS workbooks (RTL, column widths) and file names; the import template `نموذج-الطلاب.xlsx` (`buildTemplateWorkbook`, `downloadImportTemplate`). |
| `ui/card-export.js` | Card PNGs and bounded ZIP parts. |
| `ui/backup-flow.js`, `ui/backup-banner.js` | Backup now, safeguard backup before destructive actions, the 7-day reminder. |
| `ui/pwa.js` | Service-worker registration and update toast, install prompt, standalone detection. |
| `ui/sync-status.js` | Sync status in words and colour (`syncStatusText`, `pendingText`, `syncTone`), the header dot (`createSyncIndicator`), and the pre-send check `ensureSyncedBeforeSend` («لم تكتمل المزامنة»). |
| `ui/sync-gate.js` | Who may resolve a same-name pair: this device with sync off, else a main device (synchronous; the role is pushed in by the status). |
| `ui/duplicates.js` | «طالبان بالاسم نفسه» notice (students list, student page) and the resolve dialog («دمج» → `repo.mergeStudents`, «مختلفان» → rename; members see «بانتظار قرار الجهاز الرئيسي»). |
| **views** | `scan`, `students` (search, halaqa and photo filters; one `<details class="students-tools">` «أدوات» holds print cards (follows the halaqa filter), «طباعة الجديدة (n)» when `newCardStudents` is not empty, quick photos, import and the «ترتيب» select kept in the device-local `studentsSort`; per role, a «ماسح» gets print and sort only; it closes on Escape (focus back on the summary), on a tap outside and when focus leaves it, and has no `aria-haspopup`), `student-import` (`#/students/import`: read the first sheet of an xlsx or CSV with the vendored SheetJS mini build — CSV as text, UTF-8, UTF-16 with a BOM or windows-1256, so leading zeros survive; legacy .xls is refused with «احفظه بصيغة xlsx» — then the preview with status chips and the column mapping, and `repo.importStudents` on confirm), `quick-photos` (students without a photo, one at a time), `student-form`, `student-detail`, `today`, `honor`, `reports`, `cards` (the «جديدة» chip and `?new=1`, `?ids=` / `?sel=`; the set-once options in `<details class="cards-options-box">`, open while `cardsPrintedAt` is unset and one summary line after; `beforeprint` records the shown ids and time when the preview is complete, `afterprint` and the ZIP's `onDone` call `markPrinted`; the hash follows halaqa, `new` and the link selection, and drops the selection with «إلغاء الاختيار»), `settings` (five tabs: عام · المنشورات · الصور والبطاقات · البيانات · المزامنة; `#/settings?tab=posts` opens one), `settings-sync` (the «المزامنة» tab: create, join by scan or paste, status and «مزامنة الآن», the «بوابة الأهل» card on every role (share / copy the portal link, its QR in a dialog, the refused-pages warning), invite QR with countdown, devices, recovery, leave/delete), `setup` (`#/setup` «تجهيز البرنامج»: the six items from `core/setup.js`, the inline mosque name, «لن نستخدم الصور», «تم» on the cards, «ابدأ المسح», «إخفاء قائمة التجهيز», «أدوات التجهيز», and the join offer for a new phone of a mosque already in sync), `install`. |
| **parent** | The portal (`parent/index.html`): `parent/main.js` (hash routes `#` home, `#add`, `#c=<pid>`, `#s=<server>` for the session; the saved children in `localStorage` `fajr-portal:children`; add, open, remove), `parent/view.js` (the child view: fetch, decrypt, cache, month tabs, calendar, honor board, the states), `parent/camera.js` (live jsQR scan with torch, a photo decoded). |
| `js/types.js` | JSDoc typedefs only (`Student`, `Attendance`, `Settings`, `BackupV1`, `CardLayout`, …). Never loaded. |
| `js/dev-seed.js` | Dev-only demo data (`?seed=1`) and the performance data set (`?seed=perf`); localhost only, not precached. |

### 2.2 Router and views

`js/routes.js` is a pure table (`path`, `view`, `title`, `nav`, `back`) with `matchRoute(hash)` (query string after
`?` becomes params, e.g. `#/honor?tab=top`, `#/cards?halaqa=…`, `#/cards?id=…`). `js/router.js` serializes
navigations: each waits for the previous render **and its cleanup** (e.g. stopping the camera) before the next view
renders, and a superseded render is discarded. A view is `export async function render(root, params)`; it may return
a cleanup function or register cleanups early with `onCleanup()` (so resources are released even if render throws).
After each render the router moves focus to `#view` (screen readers announce the new page; the next Tab goes into
the content) and scrolls to the top.

Cross-view events on `window`: `fajr:settings` (settings saved → theme, brand, backup banner) and `fajr:data`
(students/attendance changed → backup reminder).

**Navigation (1.7.0).** `NAV` in `app.js` is ordered by how often a screen is used: المسح · اليوم · الطلاب · الشرف ·
التقارير, then the desktop-only `extra` items (بطاقات QR, الإعدادات; hidden on phones by CSS). `renderNav()` filters it:
a «ماسح» keeps the items marked `scanner: true` (المسح · اليوم · الطلاب) plus the extras; `.nav-items` uses auto columns,
so three or five tabs fill the bar. It runs at boot and again from `onScannerChange`, so a role change while the app is
open leaves no stale tab. The today view ends with «المزيد» (لوحة الشرف, التقارير) for everyone: the scanner's way to
those screens. `manifest.webmanifest` `shortcuts`: «المسح» `./#/scan`, «تقرير اليوم» `./#/today`, «لوحة الشرف» `./#/honor`.

**Backup banner suppression.** `updateBanner()` (app.js) calls `banner.setSuppressed(route.view === 'scan' ||
isScanner())` on every route change and role change, and once before the first check, so a launch onto the scan screen
never flashes it. Suppressed means hidden; when suppression lifts the last answer shows at once and a fresh check runs.
Being due is unchanged (`shouldRemindBackup`), so the reminder still appears on any other screen.

**First run (`#/setup`).** `maybeLandOnSetup` (app.js) runs after the role is known and before the router's first
render. It applies `core/setup.landOnSetup`: no students, not a «ماسح», `setupDismissed` unset (device-local), the
launch hash `''`, `#`, `#/` or `#/scan`, and no `seed` query parameter (captured before `maybeSeed` drops it). Then it
`history.replaceState`s to `#/setup` (no extra history entry). The cheap checks go first, so the students are only
read when everything else allows it. Any explicit deep link wins. The settings page starts with a permanent
`a[data-setup-row]` «تجهيز البرنامج» «N من ٤» (not on a «ماسح», which can do none of the items). The scan screen with
no students shows a slim `[data-scan-empty]` card linking there; the camera starts as usual. `#/settings?…&join=scan`
(the setup join offer) opens the sync tab and starts the join scanner once (`syncPanel({ startJoin })`, only when sync
is off and the device is not a «ماسح»); the flag is always dropped from the address with `replaceState`.
`#/settings?…&focus=halaqat|social` scrolls that card into view.

## 3. Data model

IndexedDB database `fajr-attendance`, schema version 2 (`js/data/db.js`; v1 → v2 only adds the two sync stores, no
data migration). Typedefs: `js/types.js`.

| Store | Key | Indexes | Record |
|---|---|---|---|
| `students` | `id` | — | `Student` |
| `attendance` | `id` = `studentId_date` | `studentId`, `date` | `Attendance` |
| `settings` | `key` (single row `'app'`) | — | `Settings` |
| `outbox` | `key` (`student:<id>`, `photo:<id>`, `day:<ymd>`, `setting:<name>`, `reset:`) | — | `{key, stamp}`: a synced record changed here and not yet pushed |
| `meta` | `key` | — | `sync` (the `SyncState`: server, group, token, role, data key, `lastSeq`, …; absent = sync off), `clock` (hybrid clock), `stamps` (per-key settings stamps), and the «removed» marker |

**Student** — `id` (6 chars from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`), `name` (required), `photo` (Blob, 256×256 JPEG, or
null), `parentPhone`, `birthDate`, `halaqa` (optional strings, `''` when absent), `registeredOn` (`YYYY-MM-DD`),
`createdAt`, `updatedAt` (epoch ms), `deleted` (tombstone), `deviceId`. Since v1.2.0 also: `aliases` (ids of students
merged into this one: their printed cards record this student), `mergedInto` (on a tombstone left by «دمج»: the
survivor's id; a scan of that card records the survivor), `photoAt` (the photo's own version stamp: the photo
syncs as a separate record, so a name edit and a photo edit on two phones do not overwrite each other) and
`fromCard` (true on a student made by scanning an unknown card, id and name only; cleared by any edit; §13.3).

**Attendance** — `id`, `studentId`, `date`, `time` (`HH:MM` local; `''` for a manual entry made on a later day — a
back-dated entry has no real time), `method` (`scan` | `manual`), `deviceId`, `createdAt`, `updatedAt`, `deleted`.

**Settings** — shared (travel in backups): `mosqueName`, `mosqueLogo` (Blob ≤ 512 px PNG; data URL in files),
`primaryCalendar` (`hijri` default | `greg`), `hijriOffset` (−1/0/+1), `resetAt`, `countryCode` (`''` or 1–4 digits),
`messageTemplates` (only the templates that differ from the defaults), `photoDisplay` (`{scan, cards, boards, lists}`
booleans, all `true` by default: where student photos appear; a context turned off renders no avatar at all —
`ui/avatar.avatar(student, size, context)` returns null — and the layout reflows; merge keeps this device's value,
replace takes the file's), `studentsPerImage` (5–40, default 15: students per shared board image; same merge/replace
rules; files without it stay valid), `socialLinks` (`{whatsapp, telegram, facebook, phone}` strings ≤ 300 chars,
`''` when unset: the mosque contacts shown on the mosque page whose QR the card back prints; files without it stay valid; merge fills
only the links empty on this device, replace takes the file's). **Device-local** (never in a backup, kept on
replace-restore): `deviceId`, `theme`, `sound`, `vibrate`, `lastBackupAt`, `cardLayout` (new installs: `std-p`; see §6),
`cardCutMarks`, `cardHalaqa`, `cardPunchMark`, `cardBack`, `shareTime`, `shareNames`, `waAllNames`, `syncServer` (the address typed
before creating a group), `studentsSort` (the students list order, since v1.4.0; an unknown value reads as `name`). Sync secrets (token, data key, recovery secret, server URL of the group) live in `meta`, never in
`settings`, backups or logs. Settings missing from a stored row (e.g. a v1.0.0 row) take their
defaults on read (`readSettingsIn`), so new keys never need a migration. The theme is
also mirrored in `localStorage['fajr-theme']` so `index.html` can paint the right theme before the app boots.

### 3.1 Invariants

1. **One record per student per day, everywhere.** The attendance id is `${studentId}_${date}`; two devices that scan
   the same student on the same day produce the same id, so merges never duplicate (§3.2).
2. **Dates are local Gregorian `YYYY-MM-DD`.** The Hijri date is computed for display only (`core/dates.js`), so
   changing the Hijri offset re-labels history without rewriting it.
3. **Session day** = a date with at least one live attendance record (any student). **Absent** = a session day on or
   after the student's `registeredOn`, not in the future, without a record. Other days are neither. A manual
   entry on a past non-session day turns it into a session day (the UI warns). Attendance is never recorded for a
   future day.
   **Counts as present** = `countsAsPresent(student, rec)`: `!rec.deleted && rec.date >= student.registeredOn`
   (`core/attendance.js`). Every present counter uses it — per-student stats, honor boards, the daily report and the
   Excel log — so moving `registeredOn` later hides earlier records everywhere at once (they stay stored; the form
   warns «سيُستبعد N أيام حضور قبل هذا التاريخ»). Session days are still computed from all live records.
4. **Soft delete.** Deleting a student or cancelling a day writes a tombstone (`deleted: true`, new `updatedAt`), so an
   older backup cannot bring it back. Views only see live records. The only hard delete is **reset attendance**, which
   clears the store and records `resetAt`.
5. **`resetAt`.** On merge, attendance records with `createdAt < resetAt` (the later `resetAt` of both sides) are
   dropped, so reset attendance never returns from an older file. Reviving a tombstone sets a fresh `createdAt` for
   the same reason.
6. **Every write stamps `updatedAt` and `deviceId`** (repo), and runs in one transaction that resolves only after it
   has committed (`withTx`).
7. **Scan of an unknown card creates the student** from the QR (name + id), registered today; a deleted student is
   restored and **re-registered today** (days while deleted are not absences). When the stored name differs from the
   QR name, the stored one wins. QR names are cleaned (whitespace collapsed; control, zero-width and bidi
   characters removed; ≤ 80 characters).

**Back-dated bulk entry** (`repo.setDayAttendance(ymd, {add, remove}, {moveRegistration})`, the daily report's
«تعديل حضور هذا اليوم»). The view sends a **delta** — `add` = students the user checked, `remove` = students the user
unchecked, relative to what the edit screen showed — never the whole day: students the user did not touch are never
written, so a scan or a cancellation made meanwhile (another tab) survives, and a record cancelled elsewhere is not
revived. `ymd` is today or earlier (a future day throws; so does `markPresent`). Inside one readwrite transaction over
`students` + `attendance`, `core/attendance.planDayAttendance` re-plans the delta against the stored records of that
day: adding a student already present or removing one not present is a no-op; added students get a new or revived
record (`manual`, fresh `createdAt`, `time` = now's `HH:MM` only when `ymd` is today, else `''`); removed students lose
only a record that counts as present (a hidden record before `registeredOn` is left alone); with `moveRegistration`,
added students registered after `ymd` have `registeredOn` moved back to `ymd` (otherwise they are skipped and counted).
Deleted/unknown ids are ignored. The view confirms first when the day was not a session day or when registrations
would move, and asks before leaving with unsaved changes (`shell.setLeaveGuard`, consulted by `app.js` on every hash
change; `beforeunload` for reloads). Records without a time sort after the timed ones (`byTime`) in the daily report
and the Excel log. Dates are validated as real calendar days (`dates.isValidYmd`: repository, deep link, backup files).

### 3.2 Merge rules (`core/merge.js`, restore → «دمج»)

- Per id (students and attendance): the newer `updatedAt` wins; ties keep the local record.
- Students keep the **earlier** `registeredOn` of both sides.
- `resetAt` = max of both; attendance created before it is dropped (invariant 5).
- Settings: this device's choices win; the file only fills in what is missing (logo when there is none locally,
  mosque name and country code when empty; templates: file ∪ local with local priority).
- **Merge preview.** The restore screen first runs the merge as a dry run (`repo.previewMerge` → `mergeData` stats
  `studentsRemoved` / `attendanceRemoved`): live local records the file would delete or hide (newer `resetAt`, newer
  tombstones). If any, the merge option says so, a danger confirmation shows the counts, and a safeguard backup is
  made first — exactly like «استبدال».
- «استبدال» (replace) takes the file as it is (including its `resetAt` and logo) but keeps device-local settings.
- Both run in **one transaction**: a failure leaves the database untouched. The file is validated first.

### 3.3 Attendance read cache

Reading all attendance is the most frequent query (every screen, the backup reminder after every scan) and the slowest
one (~0.8 s for 1000 students × 1 year). `repo.listAttendance()` keeps the records in memory after the first read:

- records are **frozen** and shared between callers (copy before changing);
- this tab's writes (`markPresent`, `unmarkPresent`, `recordScan`, `setDayAttendance`) update the cache after commit; `deleteStudent`,
  `resetAttendance` and `importBackup` drop it;
- other tabs announce their writes on a `BroadcastChannel('fajr-data:<db>')`, which drops the cache; without
  `BroadcastChannel` nothing is cached;
- a generation counter prevents a read that overlapped a write from installing a stale snapshot;
- memory cost is the records themselves (a few hundred bytes each: tens of MB for 187k records, a few MB for 300
  students over a year) — every screen already held a full copy while rendering before the cache existed.

## 4. Backup format v1

One JSON file, `fajr-backup-YYYY-MM-DD-HHMM.json` (`core/backup.js`, `repo.exportBackup`):

```json
{
  "app": "fajr-attendance",
  "version": 1,
  "exportedAt": 1764730000000,
  "settings": { "mosqueName": "…", "mosqueLogo": "data:image/png;base64,…", "primaryCalendar": "hijri",
                "hijriOffset": 0, "resetAt": null, "countryCode": "966", "messageTemplates": {} },
  "students":   [ { "id": "F7K3M9", "name": "…", "photo": "data:image/jpeg;base64,…", "parentPhone": "", "birthDate": "",
                    "halaqa": "", "registeredOn": "2026-11-01", "createdAt": 0, "updatedAt": 0, "deleted": false, "deviceId": "…" } ],
  "attendance": [ { "id": "F7K3M9_2026-12-03", "studentId": "F7K3M9", "date": "2026-12-03", "time": "05:12",
                    "method": "scan", "deviceId": "…", "createdAt": 0, "updatedAt": 0, "deleted": false } ]
}
```

`validateBackup` rejects (with an Arabic message, before anything is written): another `app`, a `version` other than 1,
non-array students/attendance, a file over 300 MB (`MAX_BACKUP_BYTES`, checked by the restore screen; the app's
own backups reach ~60–75 MB after years), bad settings types (`hijriOffset` ∉ {−1, 0, 1}, unknown calendar, invalid country
code, templates that are not strings ≤ 1000 chars), a logo that is not a base64 **PNG/JPEG/WebP** data URL ≤ 2 MB
(never SVG), any student without `id`/`name`/`registeredOn`/timestamps/`deleted` or with a duplicate id, optional
student fields of the wrong type (`halaqa`/`parentPhone`/`birthDate` must be strings or absent; `photo` absent/null or a
base64 JPEG/PNG/WebP data URL), and any
attendance record whose `id` is not `studentId_date` or is duplicated. Unknown template keys from a newer version are
ignored. Tombstones are included in files so deletes propagate through merges. Since v1.2.0 a student may also carry
`aliases`, `mergedInto` and `fromCard` (validated when present) and `photoAt` (exported as stored); older files stay
valid, 1.1.x ignores these fields, and the format version stays 1. While synced, a merge restore gives everything it added or changed a fresh clock stamp so the
other phones take it (photos are compared by size, see §13.5).

A future format change must bump `version`, keep reading v1, and add node tests in `tests/backup.test.js`.

## 5. Sharing, WhatsApp and the user-activation rule

Browsers only open the share sheet (`navigator.share`), start a download or open a window **during a user gesture**
(a tap), and iOS Safari is strict about it. Rendering a board PNG or building a backup can take longer than that
activation lasts, so the app prepares the payload *before* the tap:

- The «مشاركة» dialog (`ui/share-pages.js`) renders the board/day pages when it opens (and again when «عدد الطلاب في
  كل صورة» changes); its send buttons stay disabled until the images are ready, so the tap that sends them is fresh.
  The PDF is built on its first tap; if that took longer than the activation (`navigator.userActivation.isActive`),
  the button reads «ملف PDF جاهز — اضغط للإرسال» and a second tap shares it.
- `createImageShare()` pre-renders the single card PNG ~600 ms after the view settles; the share button awaits that
  cached promise (normally already resolved).
- `prepareBackup()` starts exporting while a confirmation dialog is open; the share happens on the confirm tap.
- The Excel file is built synchronously inside the tap (`fullReportFile`).
- If a share still fails (lost activation, platform refusal), the file is downloaded instead; a cancelled share sheet
  (`AbortError`) is silent. A WhatsApp share that fails this way cannot open wa.me any more (the tap is used up and
  the popup would be blocked), so a sticky toast offers «فتح واتساب» for a fresh tap.

WhatsApp (`ui/whatsapp-share.js`, `core/whatsapp.js`) is only a share target — no API, no server:

| Action | Mechanism |
|---|---|
| Image/file + caption to any chat or **group** (daily report, honor boards, reports Excel, single card) | System share sheet with `{files, text}` → the user picks WhatsApp, then the chat/group. Boards and the daily report go through the «مشاركة» dialog (`ui/share-pages.js`): all their pages in one share (an album), or one PDF. |
| Same on desktop / browsers that cannot share files | The file downloads, then `https://wa.me/?text=…` opens WhatsApp Web/Desktop to pick the chat; the user attaches the file. |
| Text to any chat or group (student report) | `https://wa.me/?text=…` (chat chooser). |
| Message to a parent | `https://wa.me/<international digits>?text=…`. Local numbers (`05…`) use `settings.countryCode`; if it is empty the app asks once and saves it. |

The app never claims a message was sent (it cannot know). Long lists are cut to fit a 4000-character wa.me link
(«… و٢٠ آخرون»); the images carry the full list. Group messages name the present students only (absentees are
counted, never named). Templates support `{اسم_الطالب} {اسم_المسجد} {التاريخ} {الفترة} {عدد_الحضور} {عدد_الغياب}
{النسبة} {الحلقة}`; values are inserted as plain text and never re-expanded. Posting into a group automatically is
impossible without WhatsApp's paid Business API, so the app does not pretend to (the user guide explains the chooser).

## 6. QR cards

- QR text `FAJR1|<id>|<name>` (UTF-8, error correction M), drawn as SVG on screen/print (black on white, 4-module
  quiet zone, crisp edges) and module-by-module on whole pixels in PNGs.
- Card geometry has one source, `core/card-layouts.js` (pure, millimetres, no DOM): the printed sheet, the screen
  preview, the card PNG and the tests all read it. A **layout value** is a preset and an orientation
  (`<preset>-p|-l`), a custom printed size `custom:<W>x<H>` (mm, one decimal) or `stickers`; `layoutOf(value)`
  resolves it (anything unknown → `std-p`, the default of a new install).

| Preset | Label | Printed card (portrait W × H) | Per A4 sheet (p / l) | Smallest printed QR |
|---|---|---|---|---|
| `std` (recommended) | «قياسية (بطاقة بنكية)» | 54 × 85.6 mm | 10 / 10 | 30 mm portrait, 25 mm landscape |
| `md` | «متوسطة» | 70 × 100 mm | 8 / 8 | 40 mm portrait, 25 mm landscape |
| `lg` | «كبيرة ٩×١١ سم» | 84 × 104 mm | 4 / 4 | 25 mm |
| `in4x3` | «٤×٣ إنش» | 76 × 102 mm | 5 / 5 | 25 mm |
| `wide` | «٦٩×٩٥» | 69 × 95 mm | 8 / 8 | 25 mm |
| `stickers` | «ملصقات» (QR + name) | 48 × 56 mm | 20 | 25 mm |

- **Custom size:** the user types the holder's inside opening (W 45–190, H 45–270 mm); `parseCustom` prints the card
  2 mm smaller each way and accepts it only when all eight punch × photo × halaqa combinations meet the hard rules
  (`checkLayout`: every box inside the cut-safe area without overlaps, room for the name and the mosque name, the
  QR symbol ≥ `minSymbolMm`), dropping the photo box first where it does not fit. A refusal carries the user-facing
  reason and the previous layout stays. The orientation follows the numbers.
- **Sheet packing** (`packSheet`, `cardSlots`): inside 5 mm page margins, k strips of upright cards on top, then
  strips of cards turned 90° below; every split is tried and the most cards win (a tie: the fewest strips). Cards in
  a strip share their edges (one guillotine cut per line); the block and each strip are centred. A slot is
  `{x, y, w, h, rot}` (`w × h` is its footprint; `rot` 90 = turned on the sheet only, the card keeps its design).
  `perPage(value)` is the packed count, shown in the picker («٥٤×٨٥٫٦ مم، ١٠ في الصفحة»); `cropMarks` draws the
  cut lines of the strips in use into the margins, shortened to the room there.
- **Back side** (`views/cards.js` `backCard` / `backSheet`; the geometry `backLayout` lives in `core/card-layouts.js`
  and is re-exported from `views/cards.js`): each front sheet is followed by its back, every back on its card's slot
  mirrored in x (`210 − x − w`) and turned the other way (−90°), so a long-edge duplex print lines up. Since 1.9.0
  the back is **one shared design** again (built once, cloned into every slot): the brand header (logo + mosque
  name), at most **one** QR, the **mosque page** since 1.10.0 (`mosquePageHref(appSite(), …)`: the name and every link in
  the URL fragment; Settings → «رمز صفحة المسجد على ظهر البطاقة», `cardBackMosque`, default on; 1.9's
  `cardBackLink` 'none' reads as off) with its label «صفحة المسجد», and with sync the portal block «تابع حضور ابنك: بوابة
  الأهل» + `portalShortText(portalUrl(appSite))` (no scheme, no hash; it breaks only after «/» and «.»).
  `backLayout(value, {qr, portal, punch})` keeps every box inside the bleed-safe margin (under the band): the QR is
  the largest from 15 to 32 mm; `stack` (QR + label in the middle, the portal block across the bottom) or `side` (the
  portal block on the right, the QR on the left), the roomier one winning, a tie going to the card's shape; the
  header shrinks (9 → 7 mm), then goes, only when the QR would be under 15 mm. `portalTextSizes` fits the line (3 →
  2 mm, one line before two) and the link (≤ 2 lines, ≥ 1.7 mm); the tests sweep every size, both orientations,
  punch on and off, with the live site's link and a long self-hosted one. The back prints when there is a link or
  sync; from a plain-http address the page warns that the printed portal link works only on that network.
- Badges (`kind: 'badge'`, every size and orientation): `badgeBoxes(value, {photo, halaqa, punch})` returns every
  content box in mm. Portrait: the 8 mm lanyard band with the 13 × 3.2 mm punch-hole guide (punch on), the photo
  beside the brand panel, name, halaqa, QR, id. Landscape: the band along the top long edge (punch on), the QR on
  one side with the id under it, brand, photo, name and halaqa on the other. Punch off drops the band and the
  content uses the whole card. The printed card (inline mm styles) and the PNG (`ui/board-canvas.js` `drawBadge`)
  both draw from it. Badge QR codes use version ≥ 4 (`qrMatrix(text, {minVersion})`), so the quiet zone, hence the
  layout, is fixed. Badge PNGs are ≥ 1200 px on the short side at the exact card proportions, the scale chosen so
  each module is a whole number of pixels.
- Stored values of 1.2.x map on read: `badge` → `std-p`, `badge-lg` → `md-p`, `cr80` → `std-l`, `8` → `wide-l`;
  `cr80` and `8` (no band before) also turn `cardPunchMark` off, once (`legacyLayoutPatch`, `data/repo.js`).
- Cards show the halaqa only when «إظهار الحلقة على البطاقة» is on **and** the student has one (never «بدون حلقة»).
- Print uses a named page `@page fajr-cards { size: A4; margin: 0 }` plus an injected unnamed `@page` while the
  cards view is mounted (browsers without named pages); the sheet height is 296.5 mm to avoid a blank trailing page.
  Printed sheets have size containment (`contain: size`): without it Firefox leaves out the top strip of turned
  cards on every sheet after the first.
- The preview builds sheets three at a time with a yield in between (hundreds of cards never freeze the page).
- **ZIP export** (`ui/card-export.js`): one ≥ 1200 px PNG per student named `<name>-<id>.png` (sanitized, unique),
  stored (no compression; PNG is already compressed) by `core/zip.js`. Large selections are split into **parts of at
  most 50 cards and 50 MB** (`…-جزء-k-من-n.zip`); a part is built, handed to the user (tap to download/share), then
  dropped before the next is built, so peak memory is one part whatever the class size (iOS-safe). Each PNG stays a
  Blob; only its CRC is computed from the bytes.

## 7. Service worker, offline and updates

- `sw.js` precaches every app file listed in `ASSETS` into `fajr-<scope-path>-<VERSION>` (`cache: 'reload'` bypasses
  the HTTP cache). Cache names include the scope path, so several apps can live on one `github.io` origin.
- Fetch: navigations to the app root are answered with the cached `index.html`; other same-origin GETs are cache-first
  with network fallback; cross-origin requests and `/tests/` are never handled. **Self-heal:** a cache miss for a URL in
  `ASSETS` (an evicted entry) is fetched and put back, so the next offline launch is complete again
  (`tests/offline-check.mjs` evicts two files and checks).
- **Update flow:** a changed `sw.js` installs in the background and *waits*. `ui/pwa.js` shows the sticky toast
  «يوجد تحديث جديد للتطبيق» with «تحديث»; tapping it posts `SKIP_WAITING` to the waiting worker, which activates,
  deletes old caches and claims the clients; every open tab reloads exactly once on `controllerchange`. Updates are
  also checked whenever the app returns to the foreground. Data (IndexedDB) is untouched.
- **Release procedure:** bump `VERSION` in `sw.js` **and** `APP_VERSION` in `js/version.js` to the same value
  (`tests/sw-assets.test.js` fails if they differ); add every new runtime file to `ASSETS` (the same test fails if a
  file under `js/ css/ vendor/ fonts/ icons/` is missing, except `js/dev-seed.js` and `js/types.js`). Without a
  version bump installed apps keep the old files.

## 8. Testing strategy

| Layer | Tool | Command | What it proves |
|---|---|---|---|
| Pure logic | `node:test` | `npm test` | dates/Hijri, absence rules, ranking, merge, sync joins (both orders), record crypto, sync codes, proof-of-work, name folding, backup validation, ZIP, WhatsApp texts and phones, card geometry, routes, `sw.js` asset list + versions, colour contrast of the design tokens. |
| Browser units | in-page harness (`tests/browser/*.btest.js`) in headless Chromium | `bash tests/run-browser.sh` | repo/IndexedDB (incl. the read cache), router, shell, views (scan, reports, boards, cards, settings, WhatsApp payloads with stubbed `navigator.share`/`window.open`), images, logo; the daily-first nav, banner suppression and «المزيد» (`ux-daily`); «تجهيز البرنامج» (`setup`: every tick source, the join offer and its flag, the first-run landing in a real app frame and every case where it must not happen). |
| End-to-end UI | CDP, no deps | `node tests/e2e/verify-ui.mjs` (`ONLY=sweep,flows,qr,logo,wa,a11y,setup,matrix,backdate,pages,import,tools,roles,parent`) | every route × 390 light/dark, 1280, 360, empty DB (no JS errors, no overflow, Arabic digits), the nav order; user flows; «تجهيز البرنامج» (`setup`: first-run landing, empty / half / done at 390 and 1280 × light and dark, the join offer to the camera, the settings row, a11y); real PDF printing with every QR decoded; ZIP contents; logo everywhere; WhatsApp payloads; accessibility audit; option matrix (theme × calendar × offset incl. month boundaries, period × halaqa vs the raw DB, Excel parsed, data shapes, overlap check); back-dated bulk entry vs the raw DB; the students sort and the import page (a generated xlsx on the real file input → the preview); the «أدوات» menu, the cards options box with the «جديدة» chip and the settings order (`tools`, 390/1280 × light and dark, a11y); the scanner's screens and its three-tab nav, and `join=scan` ignored on a scanner and on a phone already in the group (`roles`); the portal (`parent`: empty, add, home with two children, child, the remove confirm, no data, offline at 320 / 360 / 390 / 1280 × light and dark, a11y and overflow; the Settings «بوابة الأهل» card and its QR dialog; the new card back); the portal routes in the layout matrix. |
| Offline | CDP | `node tests/offline-check.mjs` | every route works with the network cut, all responses from the SW. |
| Update | CDP | `node tests/update-check.mjs` | update toast → one reload → new cache, data kept. |
| Firefox print | WebDriver BiDi | `node tests/e2e/firefox-print.mjs` | every size × orientation, the stickers and a custom size print in Firefox too: ⌈25 / perPage⌉ pages, 25 unique QR codes decoded (turned cards turned back first), the smallest ≥ the layout's `minSymbolMm`; then the back side with sync on (std-p mixed, md-p, lg-p): behind every front (std-p, md-p, lg-p, std-l) the back's one QR decodes to the mosque link chosen in Settings (≥ 10 mm symbol). |
| Sync server | `node:test` + `node:sqlite` D1 stand-in | `npm test` (`tests/server/handler.test.js`) | every route of `server/src/handler.js`: auth, roles, single-use invites and challenges, proof-of-work, push upsert by `updatedAt`, paging by rows and bytes, quotas, rate limits, cleanup; the parent routes (PUT stamped with server time, equal tag writes nothing, cross-group refusal, no data / 5000-row cap, public GET, 404, rate limit, group deletion cascade). |
| Sync in the browser | in-page harness | `bash tests/run-browser.sh` (`outbox`, `sync`, `sync-ui`, `duplicates` `.btest.js`) | outbox and stamps, `applyRemote` joins, the engine against a fake server (batches, backoff, removal, refused pushes), lifecycle, the sync tab, status dot, pre-send check, duplicates dialog. |
| Sync end-to-end | CDP, two browser profiles + `tests/server/dev-server.mjs` | `node tests/e2e/sync-e2e.mjs` | create, invite QR decoded from a screenshot, join by paste, offline scans on both phones, «مزامنة الآن», earliest arrival time kept, «طالبان بالاسم نفسه» → «دمج», device removal keeps data, «لم تكتمل المزامنة», a scanner phone, and the portal (A publishes; another browser opens `parent/#s=<server>`, adds one child from a photo of the card and sees the attendance). |
| Performance | CDP | `node tests/perf/perf.mjs` | render budgets with 1000 students × 365 days (below). |
| Devices | manual | [`docs/TESTING.md`](TESTING.md) | install, camera at dawn, iOS sound, airplane mode, WhatsApp on real phones. |

CI (`.github/workflows/test.yml`) runs node tests (with the server's), browser tests, offline, update, a11y and the
sync end-to-end checks on every push in
the runner's Google Chrome (`CHROME_BIN`). Results of the full manual + automated sweep: [`UI-VERIFICATION.md`](UI-VERIFICATION.md).

## 9. Performance

Budget: every main screen renders in **≤ 300 ms on a desktop** with 1000 students and a year of history, and long
work (card previews, ZIP, board PNGs) never blocks the page for long.

`tests/perf/perf.mjs` seeds 1000 students × 365 days (≈ 187,000 attendance records) through the dev-only `?seed=perf`
hook and measures hash change → content painted (median of 3), plus the longest main-thread task:

| Screen | Desktop (CPU ×1) | Longest task | Phone-class (CPU ×4) |
|---|---|---|---|
| Students list (1000 rows) | 121 ms | 73 ms | 414 ms |
| Student page (calendar) | 38 ms | — | 144 ms |
| Today (≈ 700 present, 300 absent) | 189 ms | 141 ms | 779 ms |
| Honor — participants (month) | 130 ms | 98 ms | 562 ms |
| Honor — top 10 (month) | 35 ms | — | 143 ms |
| Reports (month, 1000-row table) | 212 ms | 144 ms | 765 ms |
| QR cards preview — first sheet / all 125 sheets | 147 ms / 2.2 s | 66 ms | 573 ms / 8.7 s |
| Honor board PNG, 1000 participants (share/download) | 509 ms | — | 2.0 s |

Measured 2026-12-03 with headless Chromium on the development machine (`node tests/perf/perf.mjs`; phone-class with
`CPU_THROTTLE=4`); all desktop numbers are within the 300 ms budget. Seeding the data set takes ~14 s. The one full
IndexedDB read of a session (~0.8 s for 187k records) happens at launch, off the critical path (the backup-reminder
check warms the cache); the first screen after a relaunch measured 171 ms. The cards preview is built in chunks, so
the page stays responsive while it completes (longest main-thread task: 66 ms). On phone-class CPUs the busiest screens (today,
reports, participants) take 0.6–0.8 s with this extreme data set; at the intended size of one mosque (≈ 300 students) they
scale down roughly linearly.

Two hotspots shape the design: reading all attendance from IndexedDB would take ~800 ms per screen (hence the read
cache, §3.3), and laying out 1000 student rows ~200 ms (hence `content-visibility: auto` on the rows).

Other budgets already enforced by tests: QR card preview of 300 students ≈ 1 s, 300-card ZIP in 6 parts of ≈ 11 MB
with ≈ 14 MB JS heap, board PNGs capped at 16 megapixels (`MAX_HEIGHT`), photos ~20 KB, logo ≤ 512 px.

## 10. Accessibility

- Text colours meet **WCAG AA 4.5:1** on every surface in both themes (`tests/contrast.test.js` reads the tokens from
  `css/app.css`); white-on-colour fills use the `-strong` tokens; avatar colours are darkened per hue until the white
  initial reaches 4.5:1 (`avatarColor`).
- Touch targets are **≥ 44 × 44 px**; compact controls keep their look and get an invisible `::after` hit area.
- Every control has an accessible name (icon buttons use `aria-label`), dialogs trap focus and restore it, the
  background is `inert` while a dialog is open, toasts are announced through two separate live regions (polite
  `role="status"` and, for errors, `role="alert"` — never nested), tabs use roving `tabindex`, `:focus-visible`
  shows a ring, a skip link leads to `#view`, `prefers-reduced-motion` disables animations.
- `verify-ui.mjs` phase `a11y` checks names, positive `tabindex`, `alt`, `role="img"` labels, target sizes, focus
  after navigation and visible focus on Tab, on every route at 390 (light and dark) and 1280, plus two dialogs.

## 11. Scaling notes

- **Many students.** The data path is linear in records; 1000 students × 1 year stays within budget (§9). Beyond
  that, next steps in order: query attendance by date range through the `date` index for period screens; virtualize
  very long lists (the student list already skips off-screen layout); move PNG/ZIP rendering to a worker with
  `OffscreenCanvas` where Safari supports it.
- **Several devices / supervisors.** Built in v1.2.0 as optional sync (§13). Exchanging backup files (restore →
  «دمج», §3.2) still works without it. The server's scale path (several D1 databases, photos in R2, the paid plan) is
  in [`SYNC-SERVER.md`](SYNC-SERVER.md) and §5.9 of the design.
- **Other languages (future i18n).** Out of scope for now; strings are Arabic literals in views and
  `core/whatsapp.js`. The path: move strings into a per-locale dictionary module, keep logical CSS properties (RTL/LTR
  already work), make `toArabicDigits` locale-aware, and keep Excel/file names Latin. Hijri/Gregorian handling and
  the Saturday week start would become settings.
- **Hosting elsewhere.** All paths are relative (`./`), so any static host or sub-path works; HTTPS is required for
  the camera and the service worker (or `localhost`).

## 12. Known limitations

- Data lives on one device; losing the phone without a backup loses the data. Safari may evict data of non-installed
  sites after weeks without use — the app asks for persistent storage, encourages installing and reminds about
  backups.
- Sync needs the app open (no background sync on iOS) and a server; its own limitations are in §13.5.
- WhatsApp cannot be posted to automatically (no free API); the user picks the chat/group. Some iOS WhatsApp versions
  drop the caption when a file is shared — the text must then be pasted.
- Hijri dates follow Umm al-Qura with one global ±1 day offset; a local sighting that differs within a month is not
  modelled per month.
- The camera needs HTTPS (or localhost) and permission; scanning in very dark places needs the torch (not all
  phones/browsers expose it).
- Board PNGs with very many entries are capped in height (16 megapixels) and shrink avatars; a 1000-name board is
  large (~9 MB).
- Strings are Arabic only.

## 13. Multi-device sync (optional, v1.2.0)

Design and rationale: [`specs/2026-12-07-multi-device-sync-design.md`](specs/2026-12-07-multi-device-sync-design.md).
Server, deploy and threat model: [`SYNC-SERVER.md`](SYNC-SERVER.md), [`../server/README.md`](../server/README.md).
With sync off (no `meta.sync` row) nothing below runs and the data stays as before, except the unique-name rule
(`core/names.js`), which applies always.

### 13.1 Group, roles, codes

- «إنشاء مزامنة للمسجد» (`sync.createGroup`): solve the proof-of-work on a server challenge, create the group, make a
  random 32-byte data key, store the `SyncState` in `meta`, show the recovery code, then upload everything
  (`repo.queueAll` + a run) with progress. This device is **main**.
- «إضافة جهاز» (`createInvite`, main): a `FAJRSYNC1|I|…` QR with the server URL, group id, a 128-bit single-use secret
  (10 minutes) and the data key. The new phone scans it («انضمام بمسح الرمز») or pastes it («إدخال الرمز يدوياً»),
  joins as **member** and uploads its own data too. A recovery code (`FAJRSYNC1|R|…`) joins as **main** and is
  rotated (the new one is shown). The invite's expiry is checked by the server only (the joining phone's clock may
  be wrong).
- Main only: devices list (remove, promote, role changes), new recovery code, delete the group, reset attendance, resolving
  same-name pairs. Anyone: leave (`leaveGroup`; when the server cannot be reached, `leaveLocally` after a
  confirmation, so a mosque can always move to another server). A group keeps at least one main (`last_main`).
- Create and join refuse while live students share a name (`duplicates`), so a group never starts with a pair.
- **Roles (v1.5.0)**: `main` («رئيسي»), `member` («مشرف») and `scanner` («ماسح»), stored and enforced by the server
  (design: [`specs/2026-12-09-device-roles-design.md`](specs/2026-12-09-device-roles-design.md)). The invite dialog
  asks «نوع الجهاز:» first, nothing chosen («مشرف — كل شيء» / «ماسح — تسجيل الحضور فقط»); no invite or QR exists until a
  choice is tapped («جارٍ تجهيز الدعوة…» in a polite live region meanwhile), and each choice creates its own invite
  (`createInvite({role})`), and the QR is hidden while the new one is on its way. The device list shows a role badge
  per device and «جعله ماسحاً» / «جعله مشرفاً» (`setDeviceRole`, PATCH; `last_main` guard). A scanner pushes `day`
  records only; anything else is refused whole with 403 `forbidden_kind`.
- **Capability handshake**: the client adds `caps=roles` to the query of every authenticated call (`sync-api.js`;
  a query parameter, not a custom header, so it never fails an older Worker's CORS preflight) and
  `caps: ['roles']` when it joins; the server refuses to make a device without it a scanner (409 `update_required`,
  the invite stays unused): «حدّث التطبيق على ذلك الجهاز ثم افتحه مرة، وبعدها اجعله ماسحاً» on the main, «حدّث التطبيق
  ثم امسح رمز الانضمام مرة أخرى» on the joining phone. An older Worker ignores the caps and an invite's role: the
  invite answer then has no `role` echo, and `createInvite({role: 'scanner'})` refuses it (code `server_outdated`,
  «حدّث خادم المزامنة أولاً»), as does `setDeviceRole(id, 'scanner')` on its 422 ([`SYNC-SERVER.md`](SYNC-SERVER.md) §1).
- The scan view never records a sync code (it shows where to use it); a sync code is never parsed as a student card.

### 13.2 What travels

`data/repo-sync.js` turns local data into plaintext records, `core/sync-crypto.js` seals each `{kind, id, payload}`
whole (AES-GCM, random IV), and the server sees only `{key: HMAC(kind:id), kind, updatedAt, data}`:

| Kind | Payload | `updatedAt` |
|---|---|---|
| `student` | the student without `photo`/`photoAt` (incl. `aliases`, `mergedInto`, `fromCard`) | `student.updatedAt` |
| `photo` | `{id, photoAt, dataUrl \| null}` | `photoAt` |
| `day` | `{date, entries: {studentId: Attendance}}`, **compact**: entries without `id`, `date`, `studentId` (rebuilt on apply); tombstones included | largest entry `updatedAt` |
| `setting` | `{key, value, updatedAt}` per shared key (`FILE_KEYS` + the logo as a data URL) | the key's stamp (`meta.stamps`) |

Size caps per sealed record (server and `sync-api.MAX_DATA`): photo 64 KB, day 512 KB, **setting 512 KB** (the logo,
a ≤ 512 px PNG: about 290 KB of PNG fits), student 4 KB, reset 1 KB. A record over its cap is never sent: it stays on
the phone and in its backups, and the tab shows «بعض البيانات كبيرة جداً ولم تُرفع» until dismissed.
Pulled students and day entries are checked with the backup record rules (`core/backup` `isStudentRecord`,
`isAttendanceRecord`); a malformed one is skipped, so a later backup always validates.
| `reset` | `{resetAt}` | `resetAt` |

Local-only settings (theme, sound, card layout, share options, `syncServer`, …) never sync.

### 13.3 Stamps, outbox, joins

- **Hybrid clock** (`meta.clock`): while synced, every mutation stamps `updatedAt = max(now, last seen + 1)`, so a
  phone with a slow clock still wins with its newer edits. Pulled stamps move the clock forward.
- **Outbox**: every repo transaction that changes a synced record queues its key in the same transaction (the scan
  path included: no network on the critical path) and fires `fajr:outbox`. `ackOutbox` removes a key only if its
  stamp did not change since it was read, so an edit made during a push stays queued.
- **Joins** (`core/sync-join.js`, applied by `repo.applyRemote` in one transaction): newest `updatedAt` wins, ties by
  canonical JSON; per attendance entry inside a day, and when both versions are live the **earliest non-empty
  `time`** is kept; a student follows the winning version (its `registeredOn` too) and keeps the union of
  `aliases`; `resetAt` is the max. When the joined result differs from the pulled one, the key is queued with a
  stamp above it (the server keeps its row on a tie), so every device converges after one more round.
- **Card stubs**: a card scanned on a phone that does not have the student yet creates one from the card's id and
  name, marked `fromCard: true` (cleared by any edit but a photo, by delete and by «دمج»). In the student join a
  stub never wins over a real version, whatever the stamps: a live one is kept as is, a deleted one comes back (as a
  card scan revives it, registered on the stub's day), a merged one stays merged (the scan moves to the survivor).
  A stub is stamped `STUB_STAMP` (1), below every real version, so its push never replaces a row the server holds
  (it is refused, acked, and the pulled real record repairs the stub); the hybrid clock is not involved and any
  edit stamps normally. A stub stamped higher (made before this rule) still loses, and the kept version is
  written back at `max + 1`.
- **Reset rule** (`resetDrops`): a reset drops the attendance created before `resetAt` **and dated on or before the
  reset's local day**, on the main and on every phone that pulls it, and in a merge restore (and its preview) while
  synced; a scan from a later day survives a phone whose clock is behind. With sync off a merge restore keeps the
  plain `createdAt < resetAt` rule of invariant 5.
- **Same-name pairs** are derived (`duplicateGroups`), never stored. «دمج» (`repo.mergeStudents`): the earlier
  `createdAt` survives, the other becomes a tombstone with `mergedInto`, its attendance moves over (earliest time
  per day), its id joins `aliases`, empty fields are filled. A card of either id then records the survivor.

### 13.4 The engine (`data/sync.js`)

One run (Web Lock `fajr-sync`): push the outbox in batches (≤ 200 rows, ≤ ~3 MB), ack after each 200; pull pages
from `lastSeq`, decrypt (rows that fail are skipped, never stop sync), `applyRemote`, advance `lastSeq`; learn this
device's role from the device list (the first run after start, manual runs, every 6th run, and right after a push
refused as `forbidden`); every pull page also carries `role`, stored before the page is applied; push again if
the apply queued anything. **Demotion to scanner** (a pull's `role`, the device list, or a push refused with
`forbidden_kind`): `repo.dropRefusedEdits` drops the queued keys that are not `day:`; when it dropped edits the pull
restarts from seq 0 so the group's versions replace them, the `day:` keys are pushed again in the same run, and
`fajr:sync-demoted` shows «تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته غير المرسلة» once. A main made member or
scanner drops its queued `reset:`. Triggers: start, `online`, visible,
20 s after the last local write, every 5 min while visible, «مزامنة الآن». Offline waits for `online`; other failures
back off 30 s / 2 min / 10 min. 401 / 403 `removed` / 404 turn sync off, keep the data and leave a marker: «أُزيل
هذا الجهاز…» (removed) or «حُذفت مزامنة هذا المسجد» (404 `no_group`). A push refused for its content keeps its rows
queued without blocking the pull.

UI: the header dot and the tab's status (`ui/sync-status.js`), the pre-send check before every report share
(today, honor, reports: pending changes or no pull in 2 minutes → «لم تكتمل المزامنة»; with sync on the view then
reloads students and attendance before it builds the report, question or not), the duplicates notice and gate
(`ui/duplicates.js`, `ui/sync-gate.js`). Open views (today, honor, reports, students) redraw on `fajr:data`
(`ui/shell.onDataChange`: grouped, not while a dialog is open or the day is being edited, removed with the view). While synced, restore «استبدال» is refused («أوقف المزامنة أولاً»)
and a member cannot reset attendance.

**Scanner UI** (`ui/sync-gate.js`: `isScanner`, `onScannerChange`, the `fajr:role` event). A scanner gets no add,
import or quick-photo entry (students), no «تعديل»/«حذف» or photo buttons (student page), no «دمج» (duplicates), no
synced settings (only theme, sound, vibration and post options; the «البطاقات» tab is hidden), no restore and no
reset. Routes marked `edit: true` in `routes.js` (the student form, import, quick photos) show «هذا الجهاز للمسح فقط —
اطلب من المشرف إجراء التعديل» and redraw when the role changes (`app.js`). An unknown card records nothing on a
scanner (a card stub is a `student` record): «بطاقة غير معروفة على هذا الجهاز — زامن أو اطلب من المشرف إضافته». In
«تعديل حضور هذا اليوم» a scanner never moves a registration (`planDayAttendance` `moveRegistration: false`): students
before their registration are skipped and the diff line says «لن يُسجَّل …» (`repo.setDayAttendance` enforces it too).
A scanner takes pulled `student`, `photo` and `setting` records as they are, without joining or queueing them back
(it could not push them); days are joined as everywhere (`repo-sync.applyRemote`).
The repo enforces it too, from the role stored in IndexedDB (the UI's role can lag it for a moment after a demotion):
on a scanner `createStudent`, `importStudents`, `updateStudent` (photos included), `deleteStudent`, `renameHalaqa`,
`mergeStudents`, `importBackup` and a `saveSettings` patch with any key outside `LOCAL_KEYS` throw
`code: 'scanner_only'` («هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل») and write nothing, so no edit the server
would refuse is ever stored. Device-local settings and attendance stay writable. The two synced settings a scanner's
screens may set, `countryCode` (student page) and `studentsPerImage` (share pages), are used for that message or
share only.

### 13.5 Known limitations

- A merge restore detects changed photos by **byte size** (a Blob cannot be read inside the transaction): a
  replaced photo of the same size is not re-sent.
- Good rows that shared a batch with a refused row stay queued and are re-sent with it on the next run.
- Members follow the group's reset; only a main pushes `reset:`.
- Same-name pairs wait for a main device's decision; until then both students count separately.
- A leave or delete the server cannot answer (`UNREACHABLE_CODES`: `unreachable`, `offline`, `server`/5xx) offers
  «الخروج على هذا الجهاز» (`sync.leaveLocally`: sync off on this device, data kept, no «removed» marker) for the
  server-gone codes, with a warning when this is a main that knows of no other main (the group then needs the
  recovery code); for `offline` (this phone has no network) the tab only says «اتصل بالإنترنت ثم حاول». The server keeps listing that device until a main removes it or the group is cleaned up.
- A reset made during a session can drop that day's scans from a phone whose clock is behind and that had not
  pulled the reset yet; the guide says to reset outside a session.
- A member could push a `reset:` key disguised as kind `setting` before any reset exists, blocking later resets of
  the group (accepted: members are trusted supervisors; see SECURITY.md). A scanner cannot (it pushes `day` only).
- Role changes reach a phone at its next pull; until then it may queue edits, which are dropped then (the notice says
  so). A removed or demoted phone keeps what it already had.
- Device names are not encrypted (the server lists them); the UI suggests «جوال المشرف ١».
- Sync runs only while the app is open; a removed device keeps what it already had (no key rotation).

## 14. بوابة الأهل, the parent portal (optional; a page since 1.6.0, the portal since 1.9.0)

Design: [`specs/2026-12-10-parent-portal-design.md`](specs/2026-12-10-parent-portal-design.md) (the 1.6 page:
[`specs/2026-12-09-parent-page-design.md`](specs/2026-12-09-parent-page-design.md)). Server routes:
[`SYNC-SERVER.md`](SYNC-SERVER.md) §1 and §1.2. Only for a mosque with sync on.

- **The card QR does not change** (`FAJR1|<id>|<name>`): the door scanner records with it, and a parent scans the
  same code in the portal. One link for every parent: the portal, `<site>/parent/` (`portalUrl`; `#s=<server>` only
  when the group is not on `DEFAULT_SYNC_SERVER`). A supervisor shares it from Settings → «المزامنة» → «بوابة الأهل»
  (Web Share, else WhatsApp with a ready message; copy; a large QR in a dialog); the card back prints it as short text.
- **Ids and keys** (`core/parent.js` `cardParentIds`, permanent formats): HKDF-SHA256 over the UTF-8 of
  `'fajr-parent-v2|' + id + '|' + cleanQrName(name)` (the name exactly as the scanner reads it), empty salt, gives
  `pid` (info `pid`, 16 bytes, base64url) and `pkey` (info `key`, 16 bytes, AES-128-GCM). The name is in it so that
  the 6-char id alone cannot be enumerated against the public GET; a rename gives a new pid (the parent scans the new
  card).
- **Snapshot** `{v:1, name, halaqa, mosque, logo?, photo?, cal, offset, months, honor, at}`: the current and the previous
  month (`days: [{d, s: p|a|n}]`, present, sessions, rate, streak), the app's `topAttendees` board for the current
  month and the child's rank; since 1.10.0 `photo`, the child's 96 px WebP/JPEG thumbnail as a data URL
  (`isSnapshotPhoto`, ≤ 7000 chars; the publisher draws it only for changed students, and hashes the photo by its
  version `photoAt:size`, so every device sends the same tag). Plaintext ≤ 12 KB (the photo is kept; the logo goes
  first, then honor rows from the end, keeping the child's own); the server takes ≤ 20000 base64url chars (about
  14.9 KB of plaintext). A snapshot without `photo` shows the initials avatar. Sealed with AES-128-GCM, random 96-bit IV, `iv || ciphertext` in base64url.
- **Publisher** (`data/parent-publish.js`): `sync.js` fires `publishParents()` after a successful run and forgets it.
  It runs on every supervisor's device («رئيسي» and «مشرف»; a «ماسح» never publishes), at most once every 30
  minutes (`at` is claimed before the work, so a failed run waits too), builds every live student's snapshot from one
  shared context (`makeSnapshotContext`: about 0.1 s for 300 students × a year on a laptop), and uploads in chunks of
  100 only those whose `snapshotHash` changed, each with its `snapshotTag` (base64url of the first 16 bytes of
  `HMAC-SHA256(pkey, snapshotHash)`). The server writes nothing for an item whose tag equals the stored one, so the
  same content from several supervisors costs one write. The server stamps the time. Any failure (offline, 429, 507
  `group_full`, 409 `no_data`, a 422) is quiet and retried after the spacing.
- **Refused pids**: pids are global (from the card text), so someone who knows a card's text could put a row under
  its pid from another group before this group's first publish. The server never overwrites another group's row and
  lists the pid as refused; the publisher keeps the refused pids of live students in its bookkeeping (`refused`,
  device-local; an accepted upload takes a pid off), and Settings → «بوابة الأهل» says «تعذّر نشر صفحات N من الطلاب
  لأن رمزها محجوز على الخادم» with the fix: change the name slightly and print a new card (a new pid).
- **The portal** (`parent/index.html`; `parent/manifest.webmanifest` «بوابة الأهل» with its own icons `icons/portal*`;
  `parent/sw.js`, scope `parent/`, caching only the portal's page, modules, jsQR, fonts and icons, its `VERSION`
  following `APP_VERSION`; `js/parent/*`, `css/parent.css`): it never loads the app shell, IndexedDB or SheetJS.
  Screens: home (the saved children with this month and «آخر تحديث»; «إضافة ابن»), add (live jsQR with torch, or
  «اختيار صورة للبطاقة»; another code is named, not saved), child (the 1.6 view: month tabs, calendar, honor board)
  with «رجوع» and «إزالة» (confirmed). Since 1.10.0 a newly added child opens on `#c=<pid>&new`: a confirmation card
  with the avatar, full name, halaqa, mosque, this month and «آخر تحديث», «نعم، هذا ابني» / «ليس ابني» (removes it);
  avatars (photo or initials) on the home cards and the child header; a scanned card BACK (`mosquePageFromText`)
  opens the mosque page in the portal (`#m=<fragment>`, `js/mosque/view.js`), adds nothing, and the last three stay
  under «مسجدكم» (`fajr-portal:mosques`). A card is looked up on the session's `#s=` server, the default and the saved
  children's servers; a valid card with no data yet is saved and says so. Each child is
  `{id, name, server, pid, pkey, addedAt}` in `localStorage` `fajr-portal:children`; the last snapshot per pid stays
  encrypted under `fajr-parent:<pid>` for offline; `#s=` holds for the session (`sessionStorage`). `parent.html`
  redirects to `parent/`, keeping the query and the hash.
- **Scanner guard**: the scan view checks `isPortalLinkText` before `recordScan` and says «هذا رابط بوابة الأهل، وليس
  بطاقة طالب»; nothing is recorded, on every role.
- **Limits** (accepted): the portal is open by design: anyone holding the card (or a photo of it) sees the page; a
  page stops only with a rename and a new card, or with the group's deletion; a deleted student's page keeps its last
  snapshot until the group is deleted. The page is as fresh as any supervisor's last sync plus up to 30 minutes.
  The printed short link carries no `#s=`, so on a self-hosted server parents should open the shared link.

## 15. صفحة المسجد, the mosque page (1.10.0)

- **Why**: the card back has room for one QR, and a mosque may have several links (WhatsApp group, Telegram,
  Facebook, a WhatsApp contact number). The one QR opens `<site>/mosque/#<fragment>`, a static page that shows the
  mosque's name and the app logo and every link as a large button; with no links, the mosque only.
- **No server**: everything is in the URL fragment, which the browser never sends; nothing is stored anywhere. A
  change of name or links needs a reprint of the backs. `core/mosque-page.js` keeps the fragment short (a realistic
  full set is about 190 characters with the live base; tests/mosque-page.test.js keeps it under 300) so the printed
  QR stays readable at the back's 28–32 mm on every preset.
- **Files**: `mosque/index.html`, `js/mosque/main.js` (the page), `js/mosque/view.js` (the view, shared with the
  portal), `css/mosque.css`. It imports only `core/mosque-page.js` and `core/social-links.js`; no service worker of
  its own (the app SW precaches its modules, not the page). A missing or broken fragment shows a friendly message.
- **Safety**: decoded links must be http(s) with a host and no spaces or control characters; unknown codes are
  skipped; the name loses control and bidi-override characters.
