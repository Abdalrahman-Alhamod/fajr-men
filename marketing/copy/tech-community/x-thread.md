# X (Twitter) thread

**When:** a weekday morning (US/EU overlap). Attach media to tweets 1, 4 and 7 (demo data only, codes blurred).
**Length:** every tweet below is under 280 characters.

---

**1/**
```
I built an offline-first PWA that mosques use at 5 am to record who came to the dawn prayer.

No framework. No build step. No accounts. End-to-end encrypted sync on a free Cloudflare Worker.

A thread on the choices behind it 🧵
```
*Media: video 1, 15-second cut (scan → green → next card).*

**2/**
```
The problem: a volunteer at the mosque door with a notebook, every morning. Absences counted by hand at the end of the month.

The fix: a QR card per student, scanned without touching the screen. Daily report and honor boards ready for WhatsApp after the prayer.
```

**3/**
```
Constraint #1: it must work in a doorway with no signal.

So: static files on GitHub Pages, native ES modules, IndexedDB, and a service worker that precaches every file. A test fails if any runtime file is missing from the precache list.
```

**4/**
```
Constraint #2: it holds children's names and parents' numbers.

So the data stays on the supervisor's phone. No accounts, no analytics, no ads. Backups are one JSON file. Group messages never name absent students.
```
*Media: the daily report image (demo data).*

**5/**
```
Constraint #3: mosques have several supervisors.

Sync is optional. The server is a mailbox: a Worker + D1 that stores opaque rows and sequence numbers. Records are sealed on the phone with AES-GCM; row keys are HMACs, so the server sees no names and no dates.
```

**6/**
```
Phones join in person: a single-use invite QR, valid 10 minutes, carries the group key. The key never goes to the server.

Conflicts are resolved on the devices with deterministic joins. Same student scanned on two phones? One record, earliest arrival kept.
```

**7/**
```
Constraint #4: the volunteer at the door should only record attendance.

The "scanner" role is enforced by the server: it may push attendance rows only. A modified app still can't change students for everyone else.
```
*Media: the «إضافة جهاز» dialog with «ماسح» selected (QR blurred).*

**8/**
```
Parents open one portal link and scan their child's own card once. The page's id and key are derived from the card's text on the phone; the key never leaves it.

Trade-off stated plainly: whoever scans the card can see that student's attendance.
```

**9/**
```
Testing without a framework: node:test for pure logic, an in-page harness in headless Chromium, and dependency-free CDP scripts for offline, updates, printing and a two-phone sync run.

Budget: ≤ 300 ms per screen with 1000 students × 365 days.
```

**10/**
```
It's free and MIT-licensed. Arabic UI, right-to-left.

App: https://abdalrahman-alhamod.github.io/fajr-men/
Code + architecture notes: https://github.com/Abdalrahman-Alhamod/fajr-men

Reviews of the sync design and translations are very welcome.
```
