# PWA directories and lists — where and what to submit

Submit only after the landing page and the privacy page are live. Use the same English texts everywhere so the
listings stay consistent. **Never** submit a URL other than the app's own address
(`https://abdalrahman-alhamod.github.io/fajr-men/`) or the repository.

---

## Shared texts

**Name:** `Fajr Men (رجال الفجر)`

**One-liner (≤ 100 chars):**
```
Free, offline PWA to record mosque Fajr prayer attendance by scanning QR cards. Arabic, open source.
```

**Short description (≈ 300 chars):**
```
Fajr Men helps mosque supervisors record attendance in dawn (Fajr) prayer programmes by scanning a QR card per student, hands-free. Daily reports and honor boards are ready as images for WhatsApp. Works offline, keeps data on the device, no accounts or ads. Optional end-to-end encrypted sync. MIT.
```

**Categories / tags:** productivity, education, offline-first, open source, Arabic, RTL, QR code, attendance.

**Screenshots:** shots 1, 2, 3, 6 and 10 from the launch guide (§2.1), 390 px wide, demo data, no faces.

---

## Where

| # | Directory | What to submit | Notes |
|---|---|---|---|
| 1 | **PWABuilder** (pwabuilder.com) | The app URL, to get the report card. | Not a listing by itself, but checks the manifest and service worker. Fix any red item before the other submissions. Its "Package for stores" is the path to Google Play (see `play-store-listing.md`). |
| 2 | **awesome-pwa** lists on GitHub (search "awesome-pwa") | A pull request adding one line under an "Apps" or "Open source" section: `- [Fajr Men](https://github.com/Abdalrahman-Alhamod/fajr-men) - Offline QR attendance for mosque prayer programmes (Arabic, MIT).` | Follow each list's CONTRIBUTING (alphabetical order, format). One PR per list. Check the list is still maintained (recent merges). |
| 3 | **awesome-selfhosted** style lists | Only if the list accepts "server optional" apps: mention the sync server (`server/`, Cloudflare Worker + D1). | Many such lists require a self-hostable server as the main component. Read the rules; skip if it does not fit. |
| 4 | **Microsoft Store** (via PWABuilder) | Optional, later. Same texts. | Needs a Partner Center account. The app keeps running on its own URL. |
| 5 | **AlternativeTo** (alternativeto.net) | A new app entry: name, one-liner, short description, website = app URL, license = open source, platforms = Web, Android, iPhone. | Add it as an alternative to generic attendance apps only where honest. |
| 6 | **GitHub topics** | Already in the launch guide §3.1. | Makes the repo appear on topic pages (`pwa`, `offline-first`, `arabic`, `mosque`…). |
| 7 | **Product Hunt** | See `tech-community/product-hunt.md`. | |
| 8 | **Arabic tech directories and blogs** | A short Arabic email with the one-liner from `messaging.md` and three screenshots. | Choose sites that list free tools for nonprofits or education. Ask, never pay. |

---

## Ready message for an Arabic tech blog or directory

```
السلام عليكم،
أعرّفكم بتطبيق «رجال الفجر»: تطبيق ويب مجاني ومفتوح المصدر (MIT) يسجّل حضور الشباب لصلاة الفجر في المساجد بمسح بطاقة QR، ويصنع لوحات الشرف والتقارير لواتساب، ويعمل دون إنترنت، وبياناته على جوال المشرف بلا حسابات ولا إعلانات.
إن رأيتموه مناسباً لقرّائكم، فهذه الروابط:
التطبيق: https://abdalrahman-alhamod.github.io/fajr-men/
الشيفرة: https://github.com/Abdalrahman-Alhamod/fajr-men
ومرفق ثلاث لقطات من بيانات تجريبية.
جزاكم الله خيراً.
```

## Tracking

Record each submission in the metrics sheet (`feedback/metrics.md`, tab «الإدراجات»): date, directory, link, status
(sent / accepted / rejected), and any visits it brought (from GitHub Insights → Traffic → Referring sites).
