# LinkedIn

**From:** your personal profile (not a company page). **When:** Tuesday–Thursday, morning in your time zone.
**Media:** one image (the scan screen and the honor board side by side, demo data) or video 1 with English
subtitles. Put the links in the post; LinkedIn may reduce reach for links, so if you prefer, put them in the first
comment and say so in the last line.

---

## Post (English)

```
I built an open-source app for mosques, and it taught me more about software than most paid projects.

Many mosques run a dawn (Fajr) prayer programme for boys and young men. Every morning a volunteer stands at the
door with a notebook. At the end of the month someone counts absences by hand.

Fajr Men replaces the notebook with a QR card per student. The supervisor points a phone at the door, and the
daily report and honor boards are ready to share after the prayer.

The constraints made it interesting:
→ It must work at 5 am with no signal. So it is offline-first: a PWA with no framework and no build step.
→ It holds children's names. So the data stays on the supervisor's phone. No accounts, no ads, no tracking.
→ Several phones need the same data. So sync is end-to-end encrypted, through a small Cloudflare Worker on the
  free plan that cannot read what it stores.
→ A volunteer at the door should only record attendance. So device roles are enforced by the server, not just
  hidden in the UI.
→ Absence must be fair: only days when a session was actually held count.

Three lessons I'd pass on:
1. Put the logic in a pure, tested layer first. It is where the bugs live.
2. Design data for merging on day one: stable ids, timestamps, tombstones.
3. Write down what your security model does not cover. It builds more trust than any claim.

It's free and MIT-licensed. If you know a mosque that runs a Fajr programme, I'd be grateful if you shared it.
And if you're a developer, reviews and translations are very welcome.

App (Arabic): https://abdalrahman-alhamod.github.io/fajr-men/
Code: https://github.com/Abdalrahman-Alhamod/fajr-men

#opensource #pwa #webdevelopment #privacy
```

## Post (Arabic, optional second post a week later)

```
بنيتُ تطبيقاً مجانياً مفتوح المصدر لمساجدنا: «رجال الفجر».

برامج صلاة الفجر للشباب تحتاج متابعة يومية، وغالباً تُسجَّل بالدفتر. التطبيق يجعلها بطاقة QR لكل شاب تُمسح عند الباب،
وتقرير يومي ولوحة شرف جاهزين لواتساب، وصفحة يتابع منها ولي الأمر حضور ابنه.

بُني ليعمل دون إنترنت، وليبقي بيانات الأطفال على جوال المشرف، بلا حسابات ولا إعلانات، ومزامنته بين الجوالات مشفّرة من طرف لطرف.

إن كان في مسجدكم برنامج للفجر، فشاركوه مع القائم عليه:
https://abdalrahman-alhamod.github.io/fajr-men/

#مفتوح_المصدر #المساجد #تطوير_الويب
```
