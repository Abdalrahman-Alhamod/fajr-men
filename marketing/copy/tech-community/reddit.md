# Reddit

**General rules for every sub:**
- Read the sidebar rules the same day you post: they change. If self-promotion is unclear, message the mods first.
- Post from an account with real history (comments that help others). Reddit's long-standing guideline: most of
  your activity should not be about your own project.
- One sub per day. Never cross-post the same text everywhere.
- Answer every comment for the first few hours. Accept criticism without arguing.
- No vote requests, no alt accounts.

---

## 1. r/PWA

**When:** any weekday. **Flair:** "Showcase" or the closest one.

**Title:**
```
Offline-first PWA for mosque attendance: no framework, no build step, works on iOS Safari
```

**Body:**
```
I built a PWA that mosque volunteers use at dawn to record attendance by scanning QR cards. It has to work in a
mosque doorway at 5 am, often with no signal, on whatever phone the volunteer has, so offline and iOS were the
two hard requirements. Some things I learned that may help others here:

- Service worker precaches every file listed in one ASSETS array; a test fails the build if a runtime file is
  missing from it or if the SW version and the app version differ. Cache names include the scope path, so
  several apps can live on one github.io origin.
- Self-heal: if an entry in ASSETS was evicted, the SW fetches it on the next request and puts it back.
- Update flow: the new SW waits; the app shows "update available"; the tap posts SKIP_WAITING and every tab
  reloads exactly once on controllerchange.
- iOS: no BarcodeDetector, so jsQR as a fallback; audio needs one tap before the first beep; Web Share with
  files must happen inside the user's tap, so images and PDFs are rendered *before* the tap and the button
  stays disabled until they are ready.
- navigator.storage.persist() plus an install prompt, because Safari may evict data of non-installed sites.
- An offline check (CDP, no deps) opens every route with the network cut and asserts every response came from
  the SW.

Live app (Arabic, RTL): https://abdalrahman-alhamod.github.io/fajr-men/
Code (MIT) and architecture notes: https://github.com/Abdalrahman-Alhamod/fajr-men

Happy to answer questions about the iOS quirks in particular.
```

---

## 2. r/opensource

**When:** any weekday. Check whether the sub has a weekly self-promotion thread; if it does, post there.

**Title:**
```
Fajr Men: an MIT-licensed attendance app for mosque dawn-prayer programmes, built to keep children's data on the phone
```

**Body:**
```
Mosques in many countries run dawn (Fajr) prayer programmes for boys and young men. Attendance is usually kept
in a notebook. I built a free, open-source replacement: a QR card per student, scanned at the door, with daily
reports and honor boards shared to WhatsApp.

The open-source angle matters for this audience in two ways:

1. Trust. These are children's names and parents' phone numbers. Being able to read the code, and to see that
   there are no accounts, ads or trackers, is part of what lets a mosque say yes.
2. Independence. Optional sync between the mosque's phones runs on a small end-to-end encrypted server
   (Cloudflare Worker + D1, free plan). Any mosque or organisation can deploy its own from the same repo and
   enter its address in the app. If the public server disappeared tomorrow, every phone would keep a full copy.

What would help most:
- Reviews of the sync threat model (docs/SYNC-SERVER.md).
- Translations: the UI is Arabic only; the architecture doc describes the i18n path.
- Testing on low-end Android phones.

Repo: https://github.com/Abdalrahman-Alhamod/fajr-men
App: https://abdalrahman-alhamod.github.io/fajr-men/
```

---

## 3. r/webdev — Showoff Saturday

**When:** **Saturday only** (the sub removes showcase posts on other days). Use the "Showoff Saturday" flair.

**Title:**
```
[Showoff Saturday] Framework-free PWA with E2E-encrypted sync on a free Cloudflare Worker
```

**Body:**
```
A side project that is now used for real: attendance for mosque dawn-prayer programmes, by scanning a QR card
per student at the door.

Stack, deliberately boring:
- Static files on GitHub Pages. Native ES modules, JSDoc types, no bundler, no framework.
- IndexedDB through one repository module (the only code that touches the DB). Pure logic lives in js/core and
  runs in Node tests.
- Service worker precache, fully offline after the first load.
- Canvas-rendered share images (paginated so WhatsApp compression keeps names readable), a tiny store-only ZIP
  writer and a minimal PDF writer, both hand-written.
- Optional sync: records are sealed with AES-GCM on the phone and pushed to a Worker + D1 "mailbox" that only
  stores opaque rows and sequence numbers. Device roles are enforced on the server.

Perf budget: every main screen renders in ≤ 300 ms on a desktop with 1000 students × 365 days (~187k records),
thanks to an in-memory attendance cache and content-visibility on long lists.

The UI is Arabic and right-to-left (logical CSS properties everywhere), with WCAG AA contrast and 44 px targets.

Demo: https://abdalrahman-alhamod.github.io/fajr-men/
Code: https://github.com/Abdalrahman-Alhamod/fajr-men

Feedback on the architecture very welcome.
```

---

## 4. r/islam

**Before posting:** r/islam has strict rules on self-promotion and links. **Message the moderators first** with the
text below and post only if they agree. If they prefer, post it in a weekly or community thread instead.

**Message to the moderators:**
```
Assalamu alaikum. I made a free, open-source app (no ads, no accounts, no data collection) to help mosques record
attendance in their Fajr programmes for young people. Would a short, non-promotional post about it be acceptable
in the sub, or is there a thread you would prefer? I am happy to follow whatever you decide. JazakAllahu khayran.
```

**Title (if approved):**
```
A free tool for mosques that run Fajr programmes for young people
```

**Body:**
```
Assalamu alaikum,

Many of our mosques run programmes to encourage boys and young men to pray Fajr in the masjid. The volunteers
who run them often keep attendance in a notebook and count it by hand at the end of the month.

I built a free tool for them, as sadaqah: each young man gets a printed QR card, the supervisor scans it at the
door, and at the end of the week, the month or a 40-day challenge the app makes an honor board the mosque can print and put up. Parents
can follow their own son's attendance by scanning his card once in the parent portal.

It has no ads, no accounts and no tracking; the data stays on the supervisor's phone. The interface is in
Arabic. It is open source, so anyone can check how it works.

If your mosque has a Fajr programme, perhaps share it with the person who runs it:
https://abdalrahman-alhamod.github.io/fajr-men/

I would be grateful for any advice from brothers and sisters who have run such programmes, and for your duas.
```

**Notes for r/islam:**
- No religious claims about reward, no hadith or verses in the post.
- "As sadaqah" is only true if you intend it; remove the phrase if you prefer not to say it.
- Do not debate in the comments; thank people and answer practical questions.
