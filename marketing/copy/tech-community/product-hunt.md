# Product Hunt

**When:** a Tuesday, launch at 00:01 Pacific. Have the gallery and the first comment ready the day before.
**Maker account:** your own. Do not ask anyone to upvote: ask people to *try it and comment*.
**Topics:** Productivity, Open Source, Education, Religion (if available), Web App.

---

## Name

```
Fajr Men (رجال الفجر)
```

## Tagline (54 chars, limit 60)

```
Free, offline QR attendance for mosque Fajr programmes
```

Alternative (58 chars): `Fajr Men – QR attendance for mosque dawn-prayer programmes`

## Description (≤ 260 chars)

```
Scan a student's QR card at the mosque door, hands-free. Get the daily report and honor boards as images for WhatsApp. Works offline, data stays on the phone, no accounts or ads. Optional end-to-end encrypted sync. Arabic, open source (MIT).
```

(241 characters.)

## Links

- Website: `https://abdalrahman-alhamod.github.io/fajr-men/`
- GitHub: `https://github.com/Abdalrahman-Alhamod/fajr-men`

## Pricing

Free. Open source.

## First comment (from the maker)

```
Hi Product Hunt 👋

Many mosques run a dawn (Fajr) prayer programme for boys and young men. Every morning a volunteer stands at
the door with a notebook, and at the end of the month someone counts absences by hand and writes an honor board.

Fajr Men turns that into a QR card per student:

• At the door: point the phone, the card is recorded with a green flash and a beep. No tapping between students.
• After the prayer: the daily report is ready as clear images with the mosque's logo, to share in the class
  WhatsApp group. Absent students are counted, never named.
• Honor boards ("participants" and "most attending") for a week, a Hijri or Gregorian month, or 40 / 100 days, optionally from a start date (a 40-day Fajr challenge with "day 12 of 40").
• Fair absence counting: only days when a session was opened, only after a student joined.
• Printable A4 card sheets, Excel import and real RTL Excel reports.
• A parent scans their child's card once in the parent portal and sees this month's attendance (for mosques using sync).
• Optional sync between the mosque's phones, end-to-end encrypted, with a "scanner" role for the volunteer at
  the door.

It's a PWA with no framework and no build step, works fully offline after the first load, and keeps the data on
the supervisor's phone. No accounts, no ads, no tracking.

The interface is Arabic (it was built for Arabic-speaking mosques). If you run a programme at your mosque, or you
know someone who does, I'd love to hear what would make it more useful. And if you're a developer, the
architecture doc in the repo explains the sync design.

Thank you for taking a look.
```

## Gallery (1270×760, 6 images) and captions

All screenshots from demo data. No faces.

| # | Image | Caption |
|---|---|---|
| 1 | Hero: phone with the scan screen and the green "recorded" moment, title in English and Arabic | Scan a card at the door, hands-free. |
| 2 | Shot 2: today's report, next to the WhatsApp share dialog | The daily report, ready for the class WhatsApp group. |
| 3 | Shot 3: "most attending" honor board, dark theme | Honor boards for a week, a month or a 40-day challenge, as shareable images. |
| 4 | Shot 6: A4 sheet of QR badges, front and back | Print 10 standard badges per A4 sheet, with the mosque's name and logo. |
| 5 | Shot 10: the parent portal on a phone (demo name) | Parents scan their child's card once in the parent portal to follow attendance. |
| 6 | Diagram: phone → lock → Worker mailbox → lock → phone; "no accounts · no ads · data on your phone" | Offline-first. Optional sync is end-to-end encrypted. |

**Thumbnail (240×240):** the app icon on the brand background.
**Video (optional):** video 1 (60 s) with English subtitles added in the editor.

## Ready replies

**"Is there an English version?"**
```
Not yet: the interface is Arabic, written right-to-left. The code keeps strings in the views, and the architecture
doc describes the path to i18n. Contributions are very welcome.
```

**"How do you make money?"**
```
I don't. It's a free, MIT-licensed project for mosques. The optional sync server runs on Cloudflare's free plan,
and any mosque or organisation can run its own.
```
