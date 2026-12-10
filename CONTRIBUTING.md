# Contributing to «رجال الفجر»

Thank you for helping. This app is used at dawn by volunteers in mosques, often on old phones and without internet,
so every change must keep it **free, offline, simple to host and safe for the data**. Read
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first (design, data model and rules); user-visible behaviour is described
in the user guide [docs/USER-GUIDE.md](docs/USER-GUIDE.md).

> **بالعربية باختصار:** لا توجد خطوة بناء ولا مكتبات من npm؛ شغّل `python3 -m http.server 8000` وافتح المتصفح. قبل أي
> طلب دمج شغّل `npm test` و`bash tests/run-browser.sh` (وللواجهة `node tests/e2e/verify-ui.mjs`). كل ملف جديد يُضاف إلى
> `ASSETS` في `sw.js`، وعند النشر يُرفع رقم الإصدار في `sw.js` و`js/version.js` معاً. النصوص الظاهرة عربية، والأرقام
> في الواجهة عربية (`toArabicDigits`).

## Setup

Requirements: a browser, Python 3 (any static server works) and **Node.js 22+** for the tests. Chromium or Chrome for
the browser tests (`CHROME_BIN` selects the binary; default `chromium`); `pdftoppm` (poppler-utils) for the print
checks of `verify-ui`; Firefox only for `tests/e2e/firefox-print.mjs`.

```bash
git clone <repository> && cd <repository>
python3 -m http.server 8000          # or: python3 tests/serve.py 8000
# open http://localhost:8000  (demo data: http://localhost:8000/?seed=1 on an empty database — see Dev hooks)
```

There is **no build step and no `npm install`**: the app is plain ES modules, CSS and vendored libraries. Edit a file,
reload the page. The service worker only registers in a secure context; if a stale version sticks while developing,
use DevTools → Application → Service workers → "Update on reload", or a private window.

## Tests to run

| Before you push | Command | Expected |
|---|---|---|
| Always | `npm test` | all pass (pure logic, `sw.js` asset list/version, colour contrast) |
| Always | `bash tests/run-browser.sh` | `RESULT:PASS` |
| UI changes | `node tests/e2e/verify-ui.mjs http://127.0.0.1:8000/` (`ONLY=sweep,flows,qr,logo,wa,a11y,matrix,backdate,pages`) | `VERIFY:PASS`; look at the screenshots it saves |
| Service worker / boot changes | `node tests/offline-check.mjs http://127.0.0.1:8000/` and `node tests/update-check.mjs http://127.0.0.1:8000/` | `OFFLINE:PASS`, `UPDATE:PASS` |
| Data-path / list changes | `node tests/perf/perf.mjs http://127.0.0.1:8000/` | `PERF:PASS` (≤ 300 ms per screen, 1000 students × 365 days) — see the warning below |
| Print / cards changes | `node tests/e2e/firefox-print.mjs` | every QR decoded |

### Dev hooks (localhost only)

`js/app.js` honours two URL parameters, and only when `location.hostname` is `localhost` or `127.0.0.1`; on any
other origin (e.g. GitHub Pages) the parameter is just removed from the address bar. `js/dev-seed.js` is loaded on
demand for them and is not precached by the service worker.

| URL | Effect |
|---|---|
| `/?seed=1` | Inserts 25 deterministic demo students (first id `FAJR22`), 3 halaqat and a month of attendance — only into an empty database. |
| `/?seed=perf` | Replaces the database with 1000 students × 365 days (used by `tests/perf/perf.mjs`). |

> **Warning — `?seed=perf` replaces the database.** Opening `http://localhost:…/?seed=perf` (what `perf.mjs` does, in
> its own temporary browser profile) **deletes every student and attendance record** stored for that origin in that
> browser and writes 1000 synthetic students instead. Never open it in a browser profile that holds data you want
> to keep (for example, if you tried the app for real on `localhost`); take a backup first or use a private window.
> `?seed=1` only fills an empty database. Both hooks work on `localhost`/`127.0.0.1` only.

Screenshots for manual review: `node tests/screenshot.mjs "<url>" out.png 390 844 <dark 0|1> 2000 [fullPage 0|1]`
(see the header of the file for `PRE_JS`, `SAVE_JS`, `PRINT`, `PDF`). Before a release, also walk through the device
checklist in [docs/TESTING.md](docs/TESTING.md) on a real Android phone, iPhone and laptop.

CI (`.github/workflows/test.yml`) runs node tests, browser tests, offline, update and accessibility checks on every
push and pull request.

### Writing tests

- **Pure logic goes in `js/core/`** with a node test in `tests/<module>.test.js` (`node:test` + `node:assert/strict`).
  Write the failing test first.
- **Browser behaviour** (IndexedDB, DOM, canvas, views) goes in `tests/browser/<name>.btest.js` using
  `import { test, assert, assertEqual } from './harness.js'`; register it with one `import './<name>.btest.js';` line
  in `tests/browser/runner.html`. Each test opens its own database (`repo.initRepo('test-' + crypto.randomUUID())`)
  and cleans up.
- Stub platform APIs (`navigator.share`, `window.open`, the camera) rather than calling them.

## Code style

- **ES modules, no build, no dependencies.** New third-party code needs a strong reason, must be vendored in
  `vendor/` with its license recorded in `vendor/LICENSES.md`, work offline and on iOS Safari, and be precached.
- **Layers:** `core` (pure, no DOM/IndexedDB) ← `data` (the only IndexedDB access) ← `ui` ← `views` ← `app.js`.
  Views must not import `app.js` (it boots the app) — read settings with `getSettings()`.
- **Formatting:** 2 spaces, LF, UTF-8, semicolons, single quotes, trailing commas in multi-line literals, lines up to
  ~120 characters ([.editorconfig](.editorconfig)). Prefer small functions and early returns.
- **JSDoc:** every exported function in `js/core`, `js/data` and `js/ui` has a concise typed JSDoc block
  (`@param`/`@returns`, shared types from `js/types.js`, e.g. `import('../types.js').Student`).
- **DOM:** build elements with `h()` from `js/ui/dom.js` (never `innerHTML` with user data); listeners are functions.
  Every icon-only control gets an `aria-label`; touch targets stay ≥ 44 px; text colours must keep ≥ 4.5:1 contrast
  (`tests/contrast.test.js` checks the tokens).
- **CSS:** use the design tokens (`--c-*`) and logical properties (`inline-start`, `margin-inline`…) so RTL stays
  correct; test both themes. Component conventions are listed at the top of `css/app.css`.
- **Text:** user-facing strings are Arabic; numbers in the UI use Arabic-Indic digits (`toArabicDigits`), exports
  (Excel, file names) use Latin digits. Count phrases use `countLabel()`.
- **Data safety:** never hard-delete students or attendance (write tombstones with `updatedAt`); every mutation goes
  through `js/data/repo.js` and stamps `updatedAt`/`deviceId`; destructive actions need a confirmation and a backup.
  A change to the backup format bumps `version` and keeps importing older files.
- **User activation:** anything that opens the share sheet, downloads or opens a window must run directly from the
  tap; prepare slow payloads beforehand (see `createImageShare`, `prepareBackup`).

## How to add a screen (view)

1. Create `js/views/<name>.js` exporting `async function render(root, params)`. Append your content to `root`;
   register cleanups with `onCleanup(fn)` from `js/ui/shell.js` (or return a cleanup function) for timers, camera,
   listeners and object URLs.
2. Add the route to `ROUTES` in `js/routes.js` (`path`, `view`, Arabic `title`, highlighted `nav` item, optional
   `back`). Add a nav entry in `js/app.js` only if it belongs in the main navigation.
3. Add the file to `ASSETS` in `sw.js`.
4. Add browser tests (`tests/browser/<name>.btest.js`) and the route to `ROUTES` in `tests/e2e/verify-ui.mjs` (and to
   `tests/offline-check.mjs` when it must work offline — every screen should).
5. Check 390 px light/dark, 360 px and 1280 px screenshots, and run the a11y phase.

## How to add a module

- Pure logic: `js/core/<name>.js` + `tests/<name>.test.js`. Browser helper: `js/ui/<name>.js` + a browser test.
- Add it to `ASSETS` in `sw.js` — `tests/sw-assets.test.js` fails otherwise (only `js/dev-seed.js` and `js/types.js`,
  which are never loaded in production, are excluded).

## Releasing (version bump)

Versions follow [Semantic Versioning](https://semver.org/) (current: **1.8.1**). Installed apps only receive new
files when the service worker changes, so every release bumps the version in three places:

1. `VERSION` in `sw.js` **and** `APP_VERSION` in `js/version.js` to the same new value, written `v<major>.<minor>.<patch>`
   (e.g. `v1.0.0` → `v1.1.0`); `npm test` (`tests/sw-assets.test.js`) fails if they differ. The value is shown in
   Settings → معلومات (the browser test in `tests/browser/settings.btest.js` checks the current value — update it).
2. `version` in `package.json` to the same number without the `v`.
3. Make sure every new file is in `ASSETS`.
4. Move the `[Unreleased]` entries of [CHANGELOG.md](CHANGELOG.md) to a new version section with the date.
5. Optionally add the release notes `marketing/github/releases/vX.Y.Z.md` (Arabic bullets, an English line; the
   first line `# X.Y.Z — title` is the release title). Without it the CHANGELOG section is used.
6. Run all the checks above, then push to `main` (GitHub Pages deploys it). Phones show «يوجد تحديث جديد للتطبيق».
7. Tag and push the tag: `git tag -a vX.Y.Z -m "vX.Y.Z — …" && git push origin vX.Y.Z`. The **release** workflow
   (`.github/workflows/release.yml`) refuses a tag whose version differs from `package.json`, `js/version.js`,
   `sw.js` or the CHANGELOG (`node .github/scripts/release-notes.mjs vX.Y.Z --check` runs the same gate locally), runs
   the whole test suite, then creates the GitHub Release with the notes and marks the highest version «Latest». To
   (re)publish an older tag or backfill every release: Actions → release → Run workflow (a tag, or «all»).

## Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org/): `feat(scope): …`, `fix(scope): …`, `perf: …`,
  `a11y: …`, `docs: …`, `test: …`, `ci: …`, `chore: …`. Subject in the imperative, ≤ 72 characters; explain the why
  in the body.
- One logical change per pull request, with tests, updated docs (user guide for visible changes) and a changelog
  entry. Include before/after screenshots for UI changes (no real student data).

## Reporting bugs and security issues

Use the bug report template (Arabic or English) and never attach real backups, names or phone numbers. Security
problems: see [SECURITY.md](SECURITY.md).
