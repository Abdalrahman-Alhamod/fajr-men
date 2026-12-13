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
- Nothing goes to the internet: the fake sync group (on the default sync server's address) and the portal's snapshots
  are answered inside the browser (`lib/portal.mjs`).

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
front and back; with a fake sync group, so from 1.10 the back's one QR is the mosque page, carrying the mosque secret
from 1.11), `honor-40` («الأكثر حضوراً» on «٤٠ يوماً» from a start date 11 days back: «اليوم ١٢ من ٤٠», 1.11+),
`mosque-page` («صفحة المسجد», mosque/, as the card back opens it; from 1.11 with the demo mosque logo, answered inside
the browser as the supervisors' phones publish it), `portal` and `parent` («بوابة الأهل», 1.9+: the home with two saved children, and one child's page; the
snapshots are built and encrypted by the app's own `js/core/parent.js` from the card text and answered from inside the
browser), `settings-portal` (Settings → «المزامنة» → «بوابة الأهل»), `desktop-honor`.

Daily-first UX (1.7/1.8), each skipped when the served app does not have it: `setup` (`setup-empty`, `setup-half`,
`setup-done`), `scanner` (a «ماسح» phone: `scanner-today` with the 3-tab nav), `today-more` (the «المزيد» row),
`students-tools` (the «أدوات» menu open), `cards-new` («الجديدة منذ آخر طباعة (n)» with «خيارات الطباعة» folded).

`sync-scanner` («إضافة جهاز» with «ماسح» chosen) needs a real sync group: it runs only with `--sync`, which starts
the served checkout's local dev sync server (`tests/server/dev-server.mjs`) on a free local port. Not part of the
default run.

The scan view is always dark in the app, so `scan-light.png` = `scan-dark.png`.

Every seeded session (shots and videos) saves a made-up mosque logo (`lib/demo-mosque.mjs`: a green disc with a white
mosque), so the cards show a mosque logo beside the photo and on the back, as a real mosque's would. The card back's
QR is answered with the public site's address (`lib/portal.mjs` patches `appSite()` of `js/views/cards.js`), so a QR
in a guide's picture opens the real mosque page.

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

**The live portal link.** The app derives the portal's link from where it runs, so on a local server Settings and
the card back would show `127.0.0.1…/parent/`. The shots and videos answer `js/core/parent.js` with `portalUrl()` set
to the public site (`https://abdalrahman-alhamod.github.io/fajr-men/parent/`), and the fake sync group sits on the
default sync server's address, so the link has no `#s=` (`lib/portal.mjs`; it stops with a clear error if that code
moves). Nothing is sent to that server: its requests are answered or failed inside the browser.

## Videos (`video.mjs`)

The how-to videos of `marketing/copy/video-scripts/` (scripts 01–10), driven in the app along each shot list and
framed like the mockups. Silent: the owner adds the voice.

```sh
# all videos the pipeline can drive, against the checkout to show (served on --base, started if needed)
node marketing/tools/video.mjs --root /path/to/checkout --base http://127.0.0.1:8790/ --cdp-port 9790
node marketing/tools/video.mjs --only 01,06            # some of them
node marketing/tools/video.mjs --only 06 --compose-only # re-frame the existing raw clip (captions, layout) without recording
```

Output in `marketing/assets/video/`, per video `NN-slug`:

| File | What |
|---|---|
| `NN-slug-raw.mp4` | the app alone, 780×1688 (390×844 at DPR 2), H.264 yuv420p, 30 fps, no sound |
| `NN-slug-9x16.mp4` | 1080×1920: brand line and caption in the top third, the phone below (Reels, Shorts, WhatsApp status) |
| `NN-slug-16x9.mp4` | 1920×1080: the phone in the middle, the title on the right, the caption on the left (YouTube, landing page) |
| `NN-slug-thumb.png` | 1280×720 YouTube thumbnail (the `thumb` template of `social.html` with the video title and a still) |
| `NN-slug.ar.srt` | the script's subtitles, copied from `copy/video-scripts/` |

How it works:

- **Timeline.** A 1 s logo intro, then every row of the script's «جدول اللقطات» for exactly its time span, then a
  2 s logo + link outro (unless the last row already is the logo and link). The raw clip, both framed versions and
  the `.ar.srt` share this timeline. The `.ar.srt` files in `copy/video-scripts/` were shifted by +1 s for the
  intro (December 2026), so their times are the clip's times.
- **Captions** are the «النص على الشاشة» column, read from the script at run time, rendered as images by Chromium
  (`templates/video.html`; correct Arabic shaping), not by ffmpeg. Change the wording in the `.md`, re-run.
- **On screen** per row: the `VIDEOS` table at the top of `video.mjs` (taps with a visible touch dot, typing,
  smooth scrolls). Scans are real: the demo students named in the script get today's attendance removed, their
  app-rendered cards pass a fake camera on a timeline (`lib/camera.mjs` `buildCameraTimeline`) and the app decodes
  them (green, then yellow for the same card again, red for a QR that is not a card). The headless camera has no
  torch and needs no sound tap, so in video 06 «الفلاش» and «اضغط لتفعيل الصوت» are un-hidden to show them.
- **Rows the browser cannot film** (a real door, hands, the phone's install/print/share sheets, WhatsApp itself)
  become a text card with the caption on the brand background; the log lists them. Put real footage over them in
  the editor if you film it. Videos 02 (install) and 08 (two phones joining a sync group) are phone footage only
  and are skipped. A row that needs a screen the served version lacks (e.g. 1.8 «أدوات» on 1.7) makes the video
  skip with the reason.
- A row whose actions take longer than its time span is cut at the end of the span (logged with `!`).
- **Coverage.** Driven now (06 and 10 rendered from 1.8.1; 01, 03, 04, 05, 07 and 09 from 1.11.0, with the demo mosque logo, the
  1.10.7 card front, the one-QR card back, «٤٠ يوماً» in 07 and the portal's «نعم، هذا ابني» in 09): 01 (overview; its parent scene is the
  child's page in the portal), 03 (zero to first Fajr: the 1.7 «تجهيز البرنامج» flow; the print dialog and
  real-footage rows are text cards), 04 (Excel import), 05 (printing, with «أدوات», the 1.9 card back and «طباعة
  الجديدة»; the print dialog and cutting rows are text cards), 06 (scan at the door), 07 (today report and honor
  board to WhatsApp), 09 (the parent portal: «إضافة ابن», the demo card read by the portal's own camera, the child's
  page, back to the list), 10 (backup/restore; the «second phone» is the same app restoring the file it just made;
  the share sheet is a text card). Phone-only, skipped: 02 (install), 08 (two phones, sync).
- The portal's camera in video 09 is the same fake camera (`portalFeed`: one card on a 640 px feed, the size the
  portal decodes). When the camera closes, the headless screencast sends no frame until the page scrolls, so the shot
  nudges the page by 3 px and back after the scan.
- Slow by design: about 3–4 min per 60 s video (recording in real time, then two encodes). Not part of `all.mjs`.

### What the owner adds

1. **Voice-over**: record the «التعليق الصوتي» column on a phone (voice memo app), in a quiet room, one take per
   row is fine. Read along the `.ar.srt` (each cue is one line of the voice-over at its time in the clip).
2. **Lay it under the clip** in CapCut (phone) or DaVinci Resolve (laptop): import `NN-slug-9x16.mp4` (or
   `-16x9`), put the voice on the audio track and move each line to start at its cue time (the SRT times line up
   with the clip; the first second is the logo). Optionally import the `.ar.srt` as captions to burn in (Reels,
   WhatsApp status) or upload it separately (YouTube → subtitles).
3. Export 1080p, 30 fps. The 15 s cut of video 01 for ads: 0:06–0:21 of the clip.

## The public pages (about/, guides/, privacy.html)

The landing page `about/`, the guides `guides/` and `privacy.html` are plain HTML/CSS served by GitHub Pages next to
the app (`https://abdalrahman-alhamod.github.io/fajr-men/about/`, `…/guides/`, `…/privacy.html`). They load the
app's fonts from `fonts/` and nothing from other sites. Shared style: `about/about.css`; guide layout and print:
`guides/guides.css`.

After regenerating the marketing images (`all.mjs`), refresh the site in three commands:

```sh
node marketing/tools/site-images.mjs     # images → about/img, guides/img (WebP); template xlsx; app QR; version stamp
node marketing/tools/print-guides.mjs    # guides → marketing/print/{mosque,scanner,parent,kit,mosque-kit}.pdf
node marketing/tools/check-site.mjs      # every local link, image and anchor resolves; <img> sizes and alt
node marketing/tools/site-layout.mjs     # every site page at 320/360/390 px: nothing spills past the screen edge → SITE:PASS
```

| Script | Output | Notes |
|---|---|---|
| `site-images.mjs` | `about/img/`: `og.png`, `scan-demo.mp4` + poster `scan-demo.webp`, the «يوم في البرنامج» screens and the portal. `guides/img/`: `{name}-{light,dark}.webp` by the `shots.mjs` names, `cards-sheet-{front,back}.webp`, `card-back.webp` (one card cut from the back sheet), `app-qr.svg`, `portal-qr.svg` (the portal link, for the parent guide and the kit poster). `guides/files/students-template.xlsx` | ImageMagick + ffmpeg. The template and QR are built with the app's own code (`js/ui/excel.js`, `js/ui/qr.js`); the version comes from `js/version.js` and is written into every `[data-app-version]` and the JSON-LD. `--root <checkout>` takes those from another checkout. Screens not generated yet are listed as «pending»: their slots stay hidden (the `<img>` hides its figure on error) until a later run |
| `print-guides.mjs` | `marketing/print/*.pdf` | Chromium `printToPDF` with each page's CSS `@page` (A4; the parent sheet A5). `mosque-kit.pdf` joins the kit in the order its intro lists (poppler `pdfseparate`/`pdfunite`). Static server on **8791**, DevTools on **9791** (`--base`, `--cdp-port`) |
| `check-site.mjs` | report | offline; external links are listed, not fetched; the site's own absolute URLs (canonical, `og:image`) are checked as files |
| `site-layout.mjs` | report | needs a static server on the checkout root (default `http://127.0.0.1:8765/`) and Chromium; run it after every change to `about/`, `guides/` or `privacy.html` |

**For the owner:** the one-minute video and the Facebook / WhatsApp channel links go in the `SITE` object at the top
of `about/index.html` (marked `TODO(owner)`). An empty value hides its button or link.
