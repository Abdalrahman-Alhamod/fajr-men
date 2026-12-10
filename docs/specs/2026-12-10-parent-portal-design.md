# بوابة الأهل (Parent portal) — design, release 1.9.0

## Why
The 1.6 parent page needed a second, per-student QR on the card back. With the mosque's social-link QRs, a card back could
carry up to five codes: students and parents could not tell which to scan, and sending 200 links one by one is not an
option. The owner decided (2026-12-10):

- **The card QR does not change.** One code per card, `FAJR1|<id>|<name>`, as today.
- **The supervisor's app** scans it to record attendance, as today.
- **Parents use a portal**: a page of the site (installable) with its own camera scanner.
  - Scanning the child's card shows the child's page.
  - The child is saved on the phone, so there is no re-scan.
  - More than one child can be added, from one mosque or several.
- **The portal is open by design.** Anyone who scans a card sees that child's attendance. This is accepted: the
  information is not highly secret (same exposure as the 1.6 card-back QR).
- **The card back** loses the parent QR. It keeps **at most one optional QR for the mosque's pages**, plus a text line
  pointing parents to the portal.
- **No previously printed cards exist.** There is no compatibility to keep for 1.6 parent links: drop them.

## Goals
- A parent goes from «I got the portal link once» to «my child's attendance» in one scan, and never scans again.
- The supervisor shares **one** portal link (one WhatsApp group message, the mosque poster, the card-back text line),
  never per-student links.
- The card stays a single, clear code.

## Non-goals and anti-goals
- **Non-goals:** accounts, push notifications, a parent writing anything.
- **Anti-goals:**
  - a second code on the card front;
  - any change to how the door scanner reads cards;
  - a server change or redeploy;
  - the portal pulling the whole app (IndexedDB, SheetJS) onto parents' phones.

## Design

### Keys from the card text (js/core/parent.js)
- **Input.** `material = 'fajr-parent-v2|' + id + '|' + cleanName`.
  - `cleanName` is the name exactly as the door scanner reads it (`cleanQrName` in js/core/qr-payload.js).
  - The publisher must use the same cleaned name the card QR carries (`encodeStudentQr`).
- **Derivation.** Run HKDF-SHA256 over the UTF-8 material, with empty salt:
  - `info 'pid'` gives 16 bytes, which become `pid` (base64url, 22 chars);
  - `info 'key'` gives 16 bytes, which become `pkey` (AES-128-GCM, as before).
- **Exports.**
  - `cardParentIds(id, name) → {pid, pkey, pkeyBytes}` replaces `parentIds(dataKey, id)`. The old one is removed.
  - `parseCardQr(text)` comes from qr-payload (reuse the existing decoder) and gives `{id, name}`.
- **Why the name is in it.** The 6-char id alone (32⁶) could be enumerated against the public GET. With the full name
  it cannot be guessed. A rename gives a new pid: the parent re-scans the new card. This is rare and acceptable.
- **Wire format.** Snapshot content, encryption, tag and the server API are unchanged (`PUT /v1/parent`,
  `GET /v1/parent/:pid`). Old 1.6 rows simply age out unused.

### Publisher (js/data/parent-publish.js)
- **Same rules as 1.6:** every role except scanner, at most every 30 min, only changed hashes, chunks of ≤ 100.
- **Ids.** Swap `parentIds(state.dataKey, id)` for `cardParentIds(id, name)`.
- **Bookkeeping.** The bookkeeping is keyed by pid. New pids mean one full upload after the update; that is expected.

### Portal (`parent/` folder; `parent.html` stays as a redirect to `parent/` keeping any query/hash)
- **Files.**
  - `parent/index.html`;
  - `js/parent/*` (portal);
  - `css/parent.css`;
  - `parent/manifest.webmanifest` (name «بوابة الأهل — رجال الفجر», `start_url` and `scope` `./`, its own icons, `id`);
  - `parent/sw.js` with scope `./parent/`. It caches only the portal shell, its modules, jsQR and the fonts/icons it
    uses. It is versioned with the app VERSION.
  - The portal never loads the app shell, IndexedDB or SheetJS.
- **Server.**
  - The default is `DEFAULT_SYNC_SERVER`.
  - A portal link may carry `#s=<server>` (a self-hosted mosque); children added through it remember that server.
  - Each saved child stores `{id, name, server, pid, pkey, addedAt}`.
- **Screens.**
  1. **Home.**
     - It lists the saved children as cards: name, mosque name, this month's attendance, «آخر تحديث».
     - Tapping a card opens the child.
     - **«إضافة ابن»** is the primary button.
     - With no children, the empty state explains in one line «امسح بطاقة ابنك» with the button.
  2. **Add.**
     - The live camera scanner uses jsQR, with a torch toggle when available.
     - **«اختيار صورة للبطاقة»** decodes from a photo (for a laptop, or a camera refused).
     - Feedback:
       - On a valid card it saves, then opens the child.
       - On a non-card QR it says «هذا ليس رمز بطاقة طالب».
       - If the child is already saved, it opens them.
       - If the card is valid but the server has nothing yet, it saves anyway and shows the 1.6 no-data text: the page
         fills after the supervisors' next sync.
  3. **Child.** The 1.6 child view (calendars, rate, streak, honor board), with «رجوع» and **«إزالة»** (confirm).
- **Offline.** The last snapshot is kept per pid, as 1.6 does, and shown with «آخر تحديث». Never a blank page, never a
  raw error.
- **Accessibility and layout.** Same bar as the app: RTL, AA contrast, 44 px targets, both themes, and no overflow at
  320/360/390/1280.

### Supervisor app
- **The door scanner** treats a portal link (any URL to `parent/` or `parent.html`) as «هذا رابط بوابة الأهل، وليس
  بطاقة طالب», as 1.6 does for parent links.
- **Settings → «المزامنة»: a card «بوابة الأهل».**
  - It shows when sync is on, on every role. Without sync it is absent: there is nothing to show parents.
  - Its text is one line: «يمسح وليّ الأمر بطاقة ابنه من البوابة فيرى حضوره، ومن يحمل البطاقة يرى حضور الطالب».
  - **«مشاركة الرابط»** uses the share sheet, or WhatsApp text, with a ready message.
  - **«نسخ الرابط»** is also offered.
  - **«عرض الرمز»** shows the portal URL as a large QR on screen, for parents at the mosque door.
  - The link includes `#s=` only when the group's server is not the default.
- **Card back** (js/views/cards.js):
  - Remove the parent QR, its toggle «رمز ولي الأمر على ظهر البطاقة», the `cardParentQr` setting, and the per-student
    back.
  - The back has the mosque name and logo, plus one line «تابع حضور ابنك: بوابة الأهل» with the short portal URL as
    text. The line shows only when sync is on.
  - There is at most **one** QR, for the mosque's pages, chosen in Settings among the social links: «الرابط على ظهر
    البطاقة». It defaults to the first link; «بلا رمز» is allowed.
  - The back is the same for every student again (one sheet design).
- **The kit poster** (guides/kit.html) gets the portal QR. That is in the marketing task.

## Tasks (release 1.9.0)
1. **Core + publisher + portal.**
   - Write `cardParentIds`, switch the publisher to it, and build the portal (screens, scanner, storage, SW,
     manifest, redirect).
   - Tests: unit (derivation vectors, rename gives a new pid, tests across time zones as in 1.6), browser (portal add,
     open, remove, no-data, offline, non-card QR, already saved), and sync-e2e (supervisor publishes; the portal adds a
     child by scanning the card text and shows it).
2. **App side + release.**
   - Door scanner refusal, the Settings «بوابة الأهل» card, and the card back.
   - verify-ui phases for the portal (all states, 320–1280, both themes, a11y, overflow) and for the new card back and
     the settings card.
   - Docs: USER-GUIDE, ARCHITECTURE, TESTING, CHANGELOG 1.9.0, README, privacy.html.
   - Version 1.9.0; the full gate set run sequentially.
3. **Marketing.**
   - Rewrite guides/parent.html, the about page parent section, the kit poster (portal QR) and the copy that mentions
     the card-back parent QR.
   - Re-script and re-render video 09 for the portal.
   - Regenerate the shots, site images, PDFs, check-site and site-layout.

## Rulings (controller's calls, owner can override)
- The portal lives at `parent/`, with its own SW and manifest, so a parent installs a small app, not the supervisor app.
- The name is part of the key (anti-enumeration); a rename means a re-scan.
- The card-back mosque QR is one chosen link (default: the first), not a combined page, because there is no hosting for
  a link page.
