# Marketing image tools

Everything under `marketing/assets/` is generated from the app itself (demo data only, no people) and can be
regenerated whenever the UI changes.

```sh
node marketing/tools/all.mjs --root /path/to/the/checkout/to/show   # screens → mockups → social → GIF
```

Without `--root` the checkout these tools live in is served. To show a newer app (for example main after a release),
point `--root` at that checkout, or serve it yourself and pass `--base`.

## Prerequisites

- Node 22+ (no npm packages), `chromium` (or set `CHROME_BIN`), `ffmpeg`/`ffprobe`, ImageMagick 7 (`magick`),
  `python3` (only for the static server).
- Ports: the static server on **8790** (`--base http://127.0.0.1:8790/`) and Chromium's DevTools on **9790**
  (`--cdp-port`). If nothing answers at `--base`, the scripts start `python3 -m http.server 8790 --bind 127.0.0.1`
  in `--root` and stop it at the end; if you already serve the app there, they use your server. Each Chromium run
  uses a fresh temporary profile and is closed (and the profile deleted) at the end.
- Demo data comes from the app's `?seed=1`, which only works on `localhost`/`127.0.0.1`.
- Nothing goes to the internet: the fake sync group and the parent page's snapshot are answered inside the browser.

## The scripts

| Script | Output | Notes |
|---|---|---|
| `shots.mjs` | `assets/screens/{name}-{light,dark}.png` (390×844 @3x; desktop 1440×900 @2x), `cards-sheet-front.png`, `cards-sheet-back.png` | `--only name,…`; targets missing in the served version are skipped with a note |
| `mockups.mjs` | `assets/mockups/{name}.png` 1080×1350 and `{name}-story.png` 1080×1920 | headlines and which screenshot each uses: the `MOCKUPS` table at the top |
| `social.mjs` | `assets/social/*.png` (GitHub, Open Graph, Facebook cover/profile, YouTube banner/thumbnail, Play feature graphic) | `--guides` outlines the safe areas (check only); `--thumb-title "…"` for a real video thumbnail |
| `gif.mjs` | `assets/gif/scan-demo.gif` (360 px, ~12 s, ≈1.5 MB) | three real scans; `--width`, `--fps` |
| `all.mjs` | all of the above | arguments are passed on |

Common options: `--base URL`, `--root DIR`, `--cdp-port N`, `--clock HH:MM` (default `05:41`: live scans show a
dawn time) and `--date YYYY-MM-DD|auto|real`. The app pages run on a shifted clock: with `auto` (default) «today» is
the real day when it is at least the 20th of the Hijri month, else the last 22nd before it, so month boards and
calendars are full (the demo data is built relative to the app's today). `--clock real --date real` turns it off.

### Screens (`shots.mjs`)

`scan` (a real scan, see below), `today`, `honor-participants`, `honor-top`, `student` (Hijri calendar), `cards`,
`share` (the «مشاركة» dialog of today's report), `import` (preview of a generated demo xlsx), `cards-sheets` (the A4
front and back; with a fake sync group, so from 1.6 the backs carry the parent-page QR), `parent` (parent.html, 1.6+,
with an encrypted snapshot of a demo student built by the app's own `js/core/parent.js` and served from inside the
browser), `desktop-honor`.

Daily-first UX (1.7/1.8), each skipped when the served app does not have it: `setup` (`setup-empty`, `setup-half`,
`setup-done`), `scanner` (a «ماسح» phone: `scanner-today` with the 3-tab nav), `today-more` (the «المزيد» row),
`students-tools` (the «أدوات» menu open), `cards-new` («الجديدة منذ آخر طباعة (n)» with «خيارات الطباعة» folded).

`sync-scanner` («إضافة جهاز» with «ماسح» chosen) needs a real sync group: it runs only with `--sync`, which starts
the served checkout's local dev sync server (`tests/server/dev-server.mjs`) on a free local port. Not part of the
default run.

The scan view is always dark in the app, so `scan-light.png` = `scan-dark.png`.

### How the scans are made

`lib/camera.mjs` renders the app's own share card for demo students who are not present yet
(`js/ui/card-export.js`), slides them over a dim background with ffmpeg into a `.y4m` file, and Chromium uses it as
the camera (`--use-file-for-fake-video-capture`). The app decodes the QR codes itself: the green banner, the counter
and «آخر المسجَّلين» are the real result. No app code is changed or patched.

## When the UI changes

- A screen scrolls to the wrong place or a selector moved: each target is a small function in `shots.mjs`
  (`PHONE_SCREENS` and the functions below it).
- New headline or screen for a mockup: the `MOCKUPS` table in `mockups.mjs`.
- Look of the posts and social images: `templates/base.css`, `templates/mockup.html`, `templates/social.html`
  (plain HTML/CSS with the app's font from `fonts/`, rendered from `file://`).
- Colours and logos: `marketing/brand/` (values from `css/app.css`).

The parent QR on the printed backs in `cards-sheet-back.png` points at the local server used for the run (as the app
does on a local copy); it is a picture of the layout, not a working link.
