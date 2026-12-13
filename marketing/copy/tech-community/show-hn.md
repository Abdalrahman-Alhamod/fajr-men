# Show HN

**When:** a weekday, 8–10 am US Eastern (Tuesday–Thursday is usually best). Stay online for the first 3 hours to answer every comment.
**Link:** the repository (HN readers want the code). The app link goes in the text.
**Rules:** HN asks that a Show HN be something people can try. No vote requests anywhere, ever.

---

## Title (79 chars)

```
Show HN: Offline-first PWA for mosque prayer attendance with E2E-encrypted sync
```

## URL

```
https://github.com/Abdalrahman-Alhamod/fajr-men
```

## Text

```
Many mosques run a dawn (Fajr) prayer programme for boys and young men: they come before sunrise, a volunteer
writes down who came, and at the end of the month someone counts absences by hand and writes an honor board.

Fajr Men (رجال الفجر) replaces the notebook. Each student gets a printed QR card; the supervisor points a phone
at the door and the cards are recorded without touching the screen (green + beep, yellow if already recorded
today). After the prayer the daily report and honor boards (week, month, or a 40/100-day window from a chosen start) are ready as images to share in the
class WhatsApp group.

Try it (Arabic UI, works on a laptop too): https://abdalrahman-alhamod.github.io/fajr-men/

Some choices that may interest HN:

- No framework and no build step. Native ES modules, JSDoc types, IndexedDB, a service worker that precaches
  every file. Static files on GitHub Pages. Works fully offline after the first load.
- Data stays on the phone. No accounts, no analytics. Backups are a single JSON file; merges are by newest
  updatedAt with soft-delete tombstones, so two phones' backups merge without duplicates.
- Optional multi-device sync through an end-to-end encrypted "mailbox": a Cloudflare Worker + D1 on the free
  plan. Records are sealed on the phone with AES-GCM (HKDF-derived keys), record keys are HMACs, so the server
  sees neither names nor dates. Conflicts are resolved on the devices with deterministic joins (attendance keeps
  the earliest arrival time). Phones join in person by scanning a single-use, 10-minute invite QR.
- Device roles are enforced by the server: a "scanner" phone (the volunteer at the door) can push attendance
  only, whatever its app does.
- A parent portal: parents open one link and scan their child's own card once; the page's id and key are derived
  from the card's text on the phone, and the key never reaches a server.
- Fair absence counting: only days when a session was actually opened count, and only after the student's
  registration date. Hijri (Umm al-Qura, ±1 day) and Gregorian calendars.
- Real RTL Excel exports, printable A4 card sheets (10 standard badges per page, duplex backs that line up),
  and accessibility (WCAG AA contrast, 44 px targets, keyboard and screen reader).

The test setup is plain too: node:test for the pure logic, an in-page harness in headless Chromium for the
browser units, and dependency-free CDP scripts for end-to-end, offline, update, print and two-phone sync checks.

MIT licensed. It is a side project built for real mosques, so I would especially value feedback on the sync
design and its threat model (docs/SYNC-SERVER.md) and on anything that would make it easier for others to
self-host or contribute.
```

## Ready answers for likely comments

**"Why not React/a framework?"**
```
Mostly longevity and contribution: a mosque volunteer can open any file and read it, there is nothing to
install or rebuild, and the app has no runtime dependencies that can go stale. Native modules + a small hash
router were enough. The cost is some hand-written DOM code; the views stay small because pure logic lives in
js/core and is tested in Node.
```

**"What does the server see?"**
```
Group ids, the number, kinds, sizes and timestamps of records, device names as typed (not encrypted), roles,
and IP addresses. Not student names, phone numbers, photos or attendance. The full threat model, including what
I accepted (no key rotation after removing a device; whoever holds the recovery code controls the group), is in
docs/SYNC-SERVER.md §5.
```

**"Why not CRDTs?"**
```
The data model is small and mostly last-writer-wins by nature (a student record, one record per day of
attendance). Deterministic joins with a hybrid clock were enough: newest stamp wins, ties broken by canonical
JSON, and attendance inside a day merges per student keeping the earliest arrival. Both orders are tested.
```

**"Isn't the free Cloudflare plan a single point of failure?"**
```
Yes, for sync only. Scanning never touches the network, every phone keeps a full copy, and a mosque can move to
another server (or self-host the same Worker) without losing data. Over the free limits requests fail until
00:00 UTC; nothing is billed.
```

**"Kids' data?"**
```
That is the main reason for the design: no accounts, data on the supervisor's phone, absent students are never
named in group messages, and the parent portal shows only that child plus the public honor board. The README and
user guide say plainly that whoever scans a card can see that student's attendance.
```
