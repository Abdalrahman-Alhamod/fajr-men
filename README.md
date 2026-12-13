**English** · [العربية](README.ar.md)

<div align="center">

<img src="icons/icon-192.png" width="96" height="96" alt="Rijal al-Fajr logo">

# Rijal al-Fajr («رجال الفجر»)

**A free app that records students' Fajr-prayer attendance by scanning a QR card, and works offline.**

[![Open the app](https://img.shields.io/badge/Open_the_app-1f6f5c?style=for-the-badge)](https://abdalrahman-alhamod.github.io/fajr-men/) &nbsp;
[![Mosque guide](https://img.shields.io/badge/Mosque_guide-2b4c7e?style=for-the-badge)](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html) &nbsp;
[![Parent guide](https://img.shields.io/badge/Parent_guide-6a4c93?style=for-the-badge)](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html)

[![release](https://img.shields.io/github/v/release/Abdalrahman-Alhamod/fajr-men?label=release)](https://github.com/Abdalrahman-Alhamod/fajr-men/releases/latest)
[![tests](https://img.shields.io/github/actions/workflow/status/Abdalrahman-Alhamod/fajr-men/test.yml?branch=main&label=tests)](https://github.com/Abdalrahman-Alhamod/fajr-men/actions/workflows/test.yml)
[![license MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![offline-first PWA](https://img.shields.io/badge/offline--first-PWA-1f6f5c)

<img src="marketing/assets/gif/scan-demo.gif" width="300" alt="Scanning three cards in a row with the camera (demo data)">

</div>

## What it is

**Rijal al-Fajr** is a free, open-source (MIT), offline-first Progressive Web App (PWA) that records students' attendance at the
congregational dawn (Fajr) prayer: a supervisor scans one QR card per student, and the app does the rest. It produces
reports and honor boards you can print or send to WhatsApp. The interface is fully Arabic (RTL). It runs on Android, iPhone
and laptop, works **offline** after the first visit, and all data stays **on the device**. No accounts, no ads, no tracking.

**Why?** To encourage young people to keep up the Fajr prayer. The supervisor scans a queue of students in seconds, the app
counts attendance and absence fairly, and it makes honor boards to hang in the mosque or send to the circle's group. When a
mosque has several supervisors, the optional **sync** keeps the data the same on all their phones.

More: [Landing page](https://abdalrahman-alhamod.github.io/fajr-men/about/) · [Privacy policy](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html) · [All guides](https://abdalrahman-alhamod.github.io/fajr-men/guides/)

<p>
<img src="docs/images/today.png" width="240" alt="Today's report">
<img src="docs/images/honor-top-dark.png" width="240" alt="Most-present honor board">
<img src="docs/images/student.png" width="240" alt="Student page and calendar">
</p>
<img src="docs/images/desktop-honor.png" width="740" alt="Honor board on a laptop">

## Features

- **Fast camera scanning** without touching the screen between students: colour, sound and vibration feedback, no duplicates within a day, a torch for dim light, and manual entry for a student who forgot the card. Works on iPhone too.
- **Fair absence counting:** absence is counted only on days when attendance was opened, and only after the student's registration date.
- **Per-student calendar** in both Hijri (Umm al-Qura, with a ±1 adjustment) and Gregorian, with the percentage and longest streak.
- **Today's report and honor boards** (participants / most present) for a week, a month, the last 40 days or the last 100 days, for everyone or one circle (halaqa), as images ready to share.
- **A 40-day Fajr challenge:** «من تاريخ» on the honor board and the reports starts the 40 (or 100) days on a day you pick, with «اليوم k من ٤٠» while it runs.
- **Real Excel reports** (right-to-left): summary, attendance table, log. Gregorian months use the Levantine names (كانون الثاني، شباط، آذار …).
- **Import students from Excel** (xlsx or CSV) with a ready template and a preview of what will be added or skipped.
- **Sorting** the student list by name, newest, last edited, or most/least present.
- **WhatsApp:** send images and reports to any group or chat, and messages to parents from editable templates.
- **Printable QR cards** on A4 (recommended standard size: 10 per sheet, other sizes, or a custom size), portrait or landscape, with crop marks. The front has the mosque logo beside the student's photo, the mosque name and «رجال الفجر» under both, then the name and the QR; the back (optional) has the mosque's logo and name, one large QR to the **mosque page** (every mosque link as a button, the parent portal first, and the mosque logo with sync, on cards printed from 1.11) and the contact number, or high-resolution images (ZIP). Print only the **new** cards (added or photo changed since the last print) from «أدوات» on the students screen.
- **First-run setup checklist** («تجهيز البرنامج»): mosque name and logo, students, photos, card printing; checks itself off as you go.
- **Mosque identity:** name and logo on boards, cards and reports.
- **Parent portal** («بوابة الأهل»): a parent scans their child's card in the [portal](https://abdalrahman-alhamod.github.io/fajr-men/parent/) and follows the attendance (requires sync).
- **Optional sync between supervisors' phones:** end-to-end encrypted, no accounts. Each phone has a role: **مشرف** (supervisor: everything) or **ماسح** (scanner: attendance only).
- **Your data is safe:** instant saving, backup and restore (replace or merge across devices), an automatic copy before a reset, and a weekly reminder.
- Light and dark themes, fully Arabic, accessible (AA contrast, 44 px touch targets, keyboard and screen reader).

## Get started

1. **Open the app** on your phone while online: <https://abdalrahman-alhamod.github.io/fajr-men/>
2. **Install it** to the home screen (below); it then works without internet.
3. **Set up:** enter the mosque name, add the students (by hand or from Excel), print the cards, then scan them at Fajr. Step by step in the [Mosque guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html). Scanner volunteers: [Scanner guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/scanner.html). Printing ready-made cards: [Mosque kit](https://abdalrahman-alhamod.github.io/fajr-men/guides/kit.html).

### Install on a phone

- **Android (Chrome):** menu ⋮ → «Install app» / «Add to Home screen».
- **iPhone (Safari only):** Share ⬆︎ → «Add to Home screen» → «Add».
- **Laptop (Chrome or Edge):** the install icon in the address bar.

Open it from the icon; it then works offline. **Settings → Data → Install the app** explains the steps with pictures.

**Supported devices:** iPhone/iPad on **iOS 15.4 or later** (Safari), and a current Chrome, Edge, Firefox or Samsung Internet. On an older browser the app shows an «update your device or browser» page.

## Sync between the mosque's phones (optional)

For a mosque where several supervisors record from their own phones: one phone taps **Settings → Sync → «Create sync for the mosque»**, and the others join by scanning the code on its screen («Add device»), each as **supervisor** (everything) or **scanner** (attendance only). Data then syncs on its own whenever there is internet; scanning never waits for the network. Before you send a report the app warns you if sync has not finished. Without sync the app works as is on a single device. Full explanation: [Mosque guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html).

> **Privacy:** the mosque's data is encrypted on the device before upload, so nobody but your devices can read it, not even the server's owner.

Sync needs a small free server (Cloudflare) that stores encrypted data only. Deploying it or running your own: [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md).

## Parent portal

Parents follow their child's attendance on their own phone, with no app and no account: they open the **[parent portal](https://abdalrahman-alhamod.github.io/fajr-men/parent/)** («بوابة الأهل»), tap «إضافة ابن» and scan the child's card (the same card used at the door), then check the child's photo, name, halaqa and month before confirming. One phone can follow several children. Scanning the card's back shows the mosque page instead; with a phone's camera, that page also opens the portal. Supervisors share the link from Settings → المزامنة → «بوابة الأهل». Details: [Parent guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html).

## Privacy

- All data (students, photos, attendance, settings) is **on your device**, in the browser's storage. No accounts, ads or tracking, and without sync the app sends no data anywhere.
- **With sync:** mosque data is encrypted on the device before upload, so nobody but your devices can read it, not even the server's owner. The server sees record counts, sizes and modification times, the **device names as typed** (unencrypted) and phone IP addresses, but not student names or parents' numbers. So give devices generic names such as «Supervisor phone 1». A phone joins only by scanning a code from the main device, and the main device can remove any phone.
- Sending to WhatsApp happens only when you press the button and choose the chat yourself.
- The backup file contains student data and parents' numbers: keep it somewhere safe and do not publish it.
- **Back up** at least weekly (Settings → Data → Backup) and keep it off the phone. Install the app to the home screen: Safari may delete data of non-installed sites after a period of disuse. Do not use private (incognito) browsing.

Details: [Privacy policy](https://abdalrahman-alhamod.github.io/fajr-men/privacy.html) · [SECURITY.md](SECURITY.md)

## Documentation

| Document | Contents |
|---|---|
| [Mosque guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/mosque.html) | The illustrated guide for mosque supervisors (Arabic) |
| [Scanner guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/scanner.html) · [Parent guide](https://abdalrahman-alhamod.github.io/fajr-men/guides/parent.html) · [Mosque kit](https://abdalrahman-alhamod.github.io/fajr-men/guides/kit.html) | Guides for scanner volunteers and parents, and the printable kit |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | The full illustrated user guide in the repository (Arabic) |
| [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md) · [server/README.md](server/README.md) | Sync server: deployment, self-hosting, free-plan limits, secrets, threat model |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Architecture, data model, merge rules, offline behaviour, performance, scaling |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contributing: setup, code style, tests, adding a screen |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [SECURITY.md](SECURITY.md) | Security policy and reporting vulnerabilities |
| [docs/TESTING.md](docs/TESTING.md) · [docs/UI-VERIFICATION.md](docs/UI-VERIFICATION.md) | Manual device testing and automated UI verification |

## Contributing and contact

- **Contributing:** welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
- **Questions and ideas:** [Discussions](https://github.com/Abdalrahman-Alhamod/fajr-men/discussions). **Bugs:** [open an issue](https://github.com/Abdalrahman-Alhamod/fajr-men/issues/new/choose). Security issues: [SECURITY.md](SECURITY.md).
- Releases: [GitHub Releases](https://github.com/Abdalrahman-Alhamod/fajr-men/releases).

## Development

**No accounts, no build step, no npm dependencies.** Plain HTML/CSS/ES modules; data lives in the browser's IndexedDB on the supervisor's device; a service worker makes it work fully offline. Optional multi-device sync uses a small end-to-end encrypted mailbox (a Cloudflare Worker + D1 on the free plan, in `server/`); the server never sees names or phone numbers. Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Structure

```
index.html, manifest.webmanifest, sw.js   entry page, PWA manifest, service worker (precache + update flow)
js/app.js                                  boot, theme, shell, router wiring
js/core/    pure logic (dates, attendance rules, honor boards, merge, backup format, ...), node-tested
js/data/    IndexedDB access (db.js) and the repository (repo.js), the only data reader/writer
js/ui/      DOM helpers, canvas/PNG rendering, camera, sharing, PWA glue
js/views/   one module per screen
parent/, js/parent/, css/parent.css       the parent portal (its own manifest and service worker)
css/        app.css (design tokens, light/dark themes, RTL via logical properties)
vendor/     jsQR, qrcode-generator, SheetJS (with licences)   fonts/  IBM Plex Sans Arabic   icons/  app icons
server/     the optional sync server (Cloudflare Worker + D1): handler, schema, wrangler.toml, deploy steps
tests/      node tests, browser tests (tests/browser), end-to-end checks (tests/e2e), offline/update/perf checks,
            sync server tests and a local dev sync server (tests/server)
docs/       architecture, user guide, device checklist, UI verification, screenshots
```

### Run

```bash
python3 -m http.server 8000      # any static server; open http://localhost:8000
```

Edit a file and reload. The camera works only on `localhost` or over HTTPS. Node.js 22+ and Chromium/Chrome are needed only for the tests.

### Test

```bash
npm test                                   # node unit tests: pure logic, sw.js asset list/version, colour contrast
npm run test:browser                       # browser unit tests in headless Chromium -> RESULT:PASS
npm run test:offline -- <url>              # every route offline -> OFFLINE:PASS
npm run test:update -- <url>               # update toast, one reload, data kept -> UPDATE:PASS
npm run test:e2e -- <url>                  # screens, flows, print, WhatsApp, a11y -> VERIFY:PASS
npm run test:perf -- <url>                 # 1000 students x 365 days -> PERF:PASS
npm run test:sync -- <url>                 # three phones (one scanner), the parent portal + a local sync server -> SYNC-E2E:PASS
```

`<url>` is a running static server (default `http://127.0.0.1:8765/`); `CHROME_BIN` selects the browser. Manual device checklist: [docs/TESTING.md](docs/TESTING.md).

### CI

GitHub Actions runs the node tests (including the sync server's handler tests), browser, offline, update, accessibility and sync end-to-end checks on every push and pull request ([`.github/workflows/test.yml`](.github/workflows/test.yml), [Actions](https://github.com/Abdalrahman-Alhamod/fajr-men/actions)).

### Deploy and release

Publish the repository root as static files, for example GitHub Pages: **Settings → Pages → Deploy from a branch**, branch `main`, folder `/ (root)`. All paths are relative, so it works under a repository sub-path. Keep the empty `.nojekyll` file. To publish an update to installed phones, bump the version to the same value in **two places**, `APP_VERSION` in `js/version.js` and `VERSION` in `sw.js` (`npm test` fails if they differ, or if a new file is not added to `ASSETS` in `sw.js`), then push to `main`. Open apps show an «update available» toast with an **Update** button; data is untouched. See [CONTRIBUTING.md](CONTRIBUTING.md#releasing-version-bump).

Minimum platform: iOS/iPadOS 15.4 or a current Chrome/Edge/Firefox/Samsung Internet (`crypto.randomUUID`, `structuredClone`).

## License

Released under the [MIT License](LICENSE). Vendored libraries and fonts keep their own open licenses ([vendor/LICENSES.md](vendor/LICENSES.md), `fonts/OFL.txt`).
