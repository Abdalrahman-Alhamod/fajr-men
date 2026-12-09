# Parent page — design

Date: 2026-12-09. Release: 1.6.0. Builds on sync (docs/specs/2026-12-07-multi-device-sync-design.md) and device roles (docs/specs/2026-12-09-device-roles-design.md).

## Why

The owner wants parents to follow their own child. The owner decided:
- **What a parent sees:** the child's attendance, plus the mosque's honor board, with the other top students' names showing.
- **How a parent gets in:** a QR on the back of the child's printed card.
- **What the owner accepts:** anyone holding the card can open the page, and access can't be revoked without reprinting the card.

The page needs data online, so it works only for a mosque with sync on.

## Goals

- A parent scans the QR on the card's back with any phone camera. A read-only Arabic page opens with no app, no account and no install.
- The page shows the child's attendance and the honor board, recent as of the supervisors' last sync.
- The server still can't read anything: per-student end-to-end encryption, with the key inside the QR.
- Nothing changes for mosques without sync, or for card fronts.

## Non-goals

- Revoking a single parent link. Accepted; it would need a reprint anyway.
- Messaging, notifications or parent accounts.
- Showing other students' attendance beyond the honor board.

## Anti-goals

- A parent QR that lets someone read the whole mosque's data, or any other child's attendance.
- The supervisors' scanner mistaking the back QR for a student card.
- Slowing down sync or scanning, or using up the free server limits.

## What the parent sees

The page is `parent.html`, a separate light page in the same site:

```
[logo]  مسجد …  — رجال الفجر
أحمد محمد علي · حلقة النور
حضور جمادى الآخرة ١٤٤٨:  ١٨ من ٢٢ يوماً  (٨٢٪)   أطول سلسلة: ٩ أيام
[month calendar: ✓ present · ✗ absent · — no session · future blank]
لوحة الشرف لهذا الشهر: ١. … ١٨ يوماً  ٢. …  (the child's row highlighted if listed; else «ترتيب ابنك: ١٤»)
آخر تحديث: قبل ٣ ساعات
```

- **Months shown:** the current month, plus the previous month as a tab, using the mosque's primary calendar and Hijri offset.
- **Honor board:** the same as the app's «لوحة الشرف» for the month (`topAttendees`, its limit and tie rules).
- **No data:** «لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين».
- **Unreadable:** a broken link, a wrong key or a deleted group gives «الرابط غير صالح أو انتهت صلاحيته».
- **Offline:** the last data stays in `localStorage`, with «آخر تحديث» showing its age.
- **Look:** RTL, light and dark (`prefers-color-scheme`), reusing `css/app.css` tokens where practical. The page must be fast on a cheap phone.

## Crypto and identifiers

Every value below can be computed by any device in the group, from its data key:

- `pid` = base64url(first 16 bytes of `HMAC-SHA256(hmacKey, 'parent:' + studentId)`). This is the record id on the server.
- `pkey` = 16 bytes from `HKDF-SHA256(dataKey, salt empty, info 'fajr-parent ' + studentId)`. This is the AES-128-GCM key. The info label is part of the format and must never change.
- **QR text:** `<site>/parent.html#<pid>.<pkeyB64url>`, plus `&s=<encoded serverUrl>` only when the group's server is not the default.
  - `<site>` is the app's own URL (`location` origin + path base).
  - The fragment never reaches any server.
- **Snapshot:** JSON `{v:1, name, halaqa, mosque, logo?, cal, offset, months:[{key, title, days:[{d, s:'p'|'a'|'n'}], present, sessions, rate, streak}], honor:{title, rows:[{name, n}], rank}, at}`. It is encrypted as `iv || ciphertext` and size-capped at 12 KB. The logo is included only when it is small; otherwise it is omitted.

## Server

A new table:

```sql
parent (pid TEXT PRIMARY KEY, group_id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, tag TEXT)
```

Routes:
- **`PUT /v1/parent`:** a device token is required, and any role may call it (a snapshot is derived data; the app publishes from every role but «ماسح»). The body is `{items:[{pid, data, tag}]}`, at most 100 per call. `tag` = base64url(first 16 bytes of `HMAC-SHA256(pkey, snapshotHash)`): equal content gives an equal tag on every device, and it tells the server nothing. An item whose tag equals the stored one writes nothing (it still counts as done for the client). The server stamps `updated_at` with its own time; a client clock is never trusted, so a phone with a wrong clock cannot lock others out. A `pid` owned by another group is refused and listed.
- **Limits:** a group that never pushed data (`has_data = 0`) may not publish (409 `no_data`); a group holds at most 5000 snapshots (a call that would add past it: 507 `group_full`, like push's quota). Both, like any failure, are quiet on the client and retried after the 30-minute spacing.
- **`GET /v1/parent/:pid`:** no auth. Returns `{data, updatedAt}`, or 404. It has CORS for the site origin, a per-IP rate limit and `Cache-Control: no-store`.
- **Group deletion** also deletes its parent rows.

Deployment, as in the roles spec: migration, then Worker deploy, then docs.

## Client: publishing snapshots

- The publisher (`js/data/parent-publish.js`) runs after a successful sync run, only on devices with sync on, **on every supervisor's device: «رئيسي» (`main`) and «مشرف» (`member`)** (a device stored before roles, with no role, counts as one). A «ماسح» (`scanner`) never publishes. It runs **at most once every 30 minutes** per device.
- It builds the snapshot of every live student whose card is printable, hashes each plaintext (ignoring the `at` stamp), and uploads only the snapshots whose hash changed since the last upload. Hashes are kept in device-local meta. An empty change set costs nothing. The group-wide work (session days, presence, the month's ranking) is computed once per run and shared by every student's snapshot.
- **Write budget:** a scan on a new day changes every student's snapshot, because the honor board is inside each one. With a 30-minute spacing a scanning morning costs about one or two content changes per student: 300 students gives about 300–600 writes a day per group, within the D1 free limits for many mosques. Several supervisors publish, but the same content costs one write (the tag): a device whose data has not yet converged may add a few extra writes until it has. The uploads (requests) grow with the supervisors' phones; the writes do not. Publishing every 10 minutes (the first draft) would have tripled the writes for no gain: parents do not need minute freshness. The scale path, if limits get tight: batch the snapshots per group.
- **Freshness:** the page is as recent as any supervisor's last sync, plus up to 30 minutes. A scan on a scanner phone shows once it has reached a supervisor's device. All devices compute the same snapshot from converged data, so the last write on the server (server time) is safe with several publishers; the snapshot's own `at` and `updatedAt` are those of the first upload of that content.

## Client: the card back

- A new card setting, «رمز ولي الأمر على ظهر البطاقة». It is device-local, default on when sync is on, and hidden when sync is off.
- When it is on and the back side is printed, each back gets the student's own parent QR, with the caption «صفحة ولي الأمر» and the hint «امسحه بكاميرا الجوال لمتابعة حضور ابنك».
- The existing contact QRs and phone bar share the remaining space, following the existing back rules: contact QRs ≥ 15 mm and dropped last-in-order with a note. The parent QR must stay ≥ 20 mm.
- **Backs become per-student.** The duplex mirroring must put each student's back exactly behind that student's front, on full and partial sheets and on rotated slots. This needs explicit tests.
- **The scanner** (`js/views/scan.js`, `parseStudentQr`) recognises a parent URL and shows «هذا رمز ولي الأمر (ظهر البطاقة) — امسح الوجه الأمامي». It records nothing.

## Testing

- **Unit tests:**
  - snapshot building: months, streak, the honor rank, the size cap;
  - `pid` and `pkey` derivation is stable (golden vectors);
  - the QR text format;
  - change detection by hash.
- **Server tests:**
  - PUT with auth, the server-stamped time, the content-tag dedupe, the no-data and 5000-row limits and the cross-group refusal;
  - GET with no auth, 404 and the rate limit;
  - group deletion cascades.
- **Browser tests:**
  - parent.html renders a snapshot fetched from the dev server, and shows the invalid and no-data states;
  - the back QR decodes to the right URL for each student, and backs align with fronts;
  - the scanner ignores parent QRs;
  - the publisher uploads only changed snapshots.
- **e2e:**
  - sync-e2e publishes from phone A and opens parent.html for one student;
  - firefox-print with the back on decodes the parent QRs on a mixed sheet.

## Docs and release

- USER-GUIDE: a parent section, with the privacy line «من يحمل البطاقة يرى حضور الطالب».
- SYNC-SERVER: the routes and the migration.
- ARCHITECTURE.
- CHANGELOG 1.6.0, the version bump and tag `v1.6.0`.
- `parent.html` and its JS go in the service worker precache list.
