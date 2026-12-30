# Changelog

All notable changes to «رجال الفجر» are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The version string shipped to phones is
`APP_VERSION` in `js/version.js`, which must equal `VERSION` in `sw.js` (see CONTRIBUTING.md → Releasing).

## [Unreleased]

<!-- Add entries under Added / Changed / Fixed / Removed / Security; move them to a new version section on release. -->

## [1.11.3] — 2026-12-30

### Fixed
- **Sending a report could wait over a minute on a weak connection:** «مزامنة الآن ثم الإرسال» awaited the whole sync
  (each request may take up to the 60-second timeout, after any run already in progress). It now waits at most 8 s,
  then says the internet is slow and enables «إرسال على أي حال» while the sync goes on; a sync that ends while the
  question is open goes on to the share dialog as before. (Drawing the images was measured at under 2 s for 120
  students with photos on a phone-speed CPU.)

## [1.11.2] — 2026-12-30

### Fixed
- **Parent pages missed late scans:** the publisher ran at most once every 30 minutes even after «مزامنة الآن», so a
  child scanned after the morning's first publish showed absent in «بوابة الأهل» while the app showed him present. A
  manual sync now publishes at once; a publish the 30-minute spacing skipped runs when the spacing ends, or as soon as
  the app goes to the background; a run cut short by closing the app no longer holds back the next one.

## [1.11.1] — 2026-12-13

### Changed
- **The card back is exactly as before 1.11:** its QR carries the mosque name and links only (no `k` / `s` lines) and
  the back layout is the 1.10.8 one (no module-aware step), so new cards match the ones already printed.

### Removed
- The mosque logo on «صفحة المسجد» (1.11.0): the page shows the app icon again, and the supervisors' devices no
  longer publish a mosque item (snapshot format back to 2). The owner kept the printed backs unchanged.

## [1.11.0] — 2026-12-13

### Added
- **A start date for the 40 / 100 days:** «من تاريخ» on the honor board and the reports picks the first day of a
  challenge (the window may run past today; «اليوم k من ٤٠» while it runs). Remembered on the device for both screens;
  clearing it returns to the last 40 / 100 days.
- **The mosque logo on «صفحة المسجد»** for mosques with sync: the card-back QR carries a key derived from the group's
  data key, the supervisors' devices publish the logo encrypted in the existing parent-snapshot slot, and the page shows
  it on a plate (the app icon until it loads, or when anything fails). Cards printed from 1.11 carry it.

### Changed
- The card back picks its compact step when a dense QR would print under 0.25 mm per module (the same 1.5 design).
- The parent publisher sends the mosque item in its own request; snapshot format 3.

## [1.10.8] — 2026-12-13

### Added
- **40 and 100 days:** the honor board and the reports track the last 40 days and the last 100 days, besides the week
  and the month («٤٠ يوماً» / «١٠٠ يوم»; the arrows move by the same number of days, never past today).

### Changed
- Gregorian months use the Levantine names everywhere (كانون الثاني، شباط، آذار … كانون الأول) instead of يناير، مارس ….
- Card front: the student's name gets 1 mm more height (the photo is 21 mm on the standard badge), so a name never
  runs into the QR's quiet zone.

## [1.10.7] — 2026-12-10

### Changed
- **Card front:** the logo sits beside the photo at its full height; the mosque name and «رجال الفجر» share one navy
  row under both, then the student's name. Every larger portrait size uses this standard layout scaled to the card
  (logo, names and QR grow with it) instead of the short side panel.

### Fixed
- Names ending in «ي» («أبي») lost the dots under the last letter on cards (the line clamp clipped them).

## [1.10.6] — 2026-12-10

### Changed
- **Card back:** no «تواصلوا معنا» title; the mosque page QR is larger (up to 48 mm; about 47 mm on the standard badge)
  with a larger «صفحة المسجد» under it.

## [1.10.5] — 2026-12-10

### Changed
- **The card front as in 1.5 on every phone:** the halaqa line is off for everyone (the setting is now
  `cardHalaqaLine`; a phone's stored «on» from before is dropped), so the side panel shows the larger logo, the mosque
  name and «رجال الفجر». «إظهار الحلقة على البطاقة» in «خيارات الطباعة» turns it back on.

## [1.10.4] — 2026-12-10

### Changed
- **The card back is the 1.5 design again** (before the parent QR): the navy header with the mosque's logo and name,
  «تواصلوا معنا», one large QR (up to 40 mm) labelled «صفحة المسجد» in place of the four contact codes, and the navy
  «للتواصل» bar with the number as dialled at home (no country code).

## [1.10.3] — 2026-12-10

### Changed
- **The card back as before 1.9, with one QR:** the navy header with the mosque's logo and name (a long name now shrinks
  to fit on two lines instead of being cut), one large QR (up to 38 mm) with «صفحة المسجد» under it, and the mosque's
  contact number at the bottom as it is dialled at home, without the country code («للتواصل: 0944…»).
- **No portal line on the card back:** parents reach «بوابة الأهل» from the mosque page, where it now comes first under
  the mosque name.
- **The halaqa on the card front is off by default:** the side panel shows the logo, the mosque name and «رجال الفجر»
  («إظهار الحلقة على البطاقة» in «خيارات الطباعة» turns it back on).

## [1.10.2] — 2026-12-10

### Changed
- **A fuller card back:** the mosque page QR is larger (up to 38 mm) in a gold frame with «صفحة المسجد» on a navy tab
  under it, and the portal line sits in a soft gold box instead of under a thin rule.

## [1.10.1] — 2026-12-10

### Changed
- **«صفحة المسجد» redesigned:** a dawn header (night sky to first light, the mosque on the horizon) with the name, then
  «تواصل مع المسجد»: each link a coloured card that says what it does («انضم إلى مجموعة المسجد», «تابع قناة المسجد», …),
  then «حضور الفجر في هذا المسجد» with what the app does there and, on the page itself, «افتح بوابة الأهل». A mosque
  without links says so plainly.

### Fixed
- **Photos and the new details did not reach parents right after the update.** A supervisor's phone published at most
  every 30 minutes, so the first 1.10 run could wait; a phone whose last run made the older snapshot format now
  publishes at once. The portal also reloads once when its new version takes over, instead of showing the old one until
  the next visit.

## [1.10.0] — 2026-12-10

### Added
- **«صفحة المسجد» behind the one card-back QR.** The QR on the back of every card now opens a page of the site,
  `mosque/`, with the mosque's name, the app logo and **every** mosque link as a large button (WhatsApp group,
  Telegram, Facebook, and the WhatsApp contact number, which opens the chat). With no links the page shows the mosque
  only and one line about «رجال الفجر». There is no server: the name and the links travel inside the link itself
  (after `#`, never sent to any server), kept short so the QR stays readable; a broken link shows a friendly message.
- **Settings → الصور والبطاقات → «رمز صفحة المسجد على ظهر البطاقة»** (on by default) and **«فتح الصفحة»** to see the
  page as it will print. The label under the QR is «صفحة المسجد».
- **The portal shows the new child's details to confirm.** After scanning a card the parent sees the photo, the full
  name, the halaqa, the mosque, this month's attendance and «آخر تحديث», then «نعم، هذا ابني» opens the page, or
  «ليس ابني» removes the child and goes back to scanning.
- **Avatars in the portal:** every child on the home list and in the child's header shows the photo, or the initials
  as in the app.
- **A card back scanned in the portal** shows the mosque page right there (no error, no child added); «رجوع» returns
  home, where the last mosques scanned stay under «مسجدكم».

### Changed
- The parent snapshot now carries a small photo of the child (96 px WebP or JPEG, a few KB, encrypted with the rest);
  it is drawn only for the students whose photo changed. Snapshots from 1.9 without a photo still open, with initials.
- Privacy: the portal page includes the child's small photo; the mosque page's data lives in its link and is visible
  to whoever scans the card.

### Removed
- **«الرابط على ظهر البطاقة»** (which one link the back printed): the back prints the mosque page with all of them. A
  phone set to «بلا رمز» starts with the new switch off.

## [1.9.1] — 2026-12-10

### Fixed
- **بوابة الأهل stuck on «جارٍ التحميل…»** on phones that had opened the supervisor app (or a 1.6 parent page) before
  1.9: the app's older service worker answered the portal's shared files from its old cache. The portal now installs
  its own worker and reloads once under it. New check: `tests/portal-old-worker.mjs` (also in CI).

## [1.9.0] — 2026-12-10

### Added
- **بوابة الأهل (the parent portal)** at `parent/`, one link for every parent:
  https://abdalrahman-alhamod.github.io/fajr-men/parent/. A parent taps «إضافة ابن» and scans the child's card
  (the same front the door scanner reads) with the camera, or picks a photo of it; one phone follows several children,
  each with this month at a glance, and opens the 1.6 page (two months, calendar, honor board). It installs on its own
  («بوابة الأهل», its own icon and service worker) and works offline with the last copy. «إزالة» forgets a child.
- **Settings → المزامنة → «بوابة الأهل»** on every role: «مشاركة الرابط» (the share sheet, or WhatsApp with a ready
  message), «نسخ الرابط» and «عرض الرمز» (a large QR for a poster or a parents' meeting). A self-hosted server's link
  carries it. If another group already holds the page of some cards, it says how many and what to do.
- **Settings → الصور والبطاقات → «الرابط على ظهر البطاقة»**: which mosque link the card back prints, or «بلا رمز».

### Changed
- **One card back for everyone** again: the logo and the mosque name, at most one QR (the chosen mosque link) with
  its label, and with sync «تابع حضور ابنك: بوابة الأهل» with the portal's short address. Every part stays inside the
  card at every size and orientation, punch hole on or off. The per-student parent QR and its switch are gone: the
  card's own front now opens the child's page in the portal.
- A child's page is now keyed from the card text (id and name), so a rename gives a new page; reprint the card.
- The door scanner says «هذا رابط بوابة الأهل، وليس بطاقة طالب» for the portal's link and records nothing.
- `parent.html` (the 1.6 page) now opens the portal.
- Privacy: how the portal is open by design, what `#s=` carries, and how to stop a page.

### Removed
- The parent QR on the card back («رمز ولي الأمر على ظهر البطاقة») and the per-student back links. Cards printed with
  1.6–1.8 backs still work at the door; their back QR now opens the portal, where the parent adds the child by scanning the card's front.

## [1.8.1] — 2026-12-10

### Fixed
- **«بطاقات QR» on narrow phones:** the one-line «خيارات الطباعة» summary pushed the whole top of the screen 11 px past the
  edge at 360 px wide (and more at 320 px). The line now shortens with «…» and the screen fits every width.

### Tests
- The layout check measures every element against the screen edges, not only the page width (a clipping container hid
  this overflow), and runs every screen at 320, 360, 390 and 1280 px.
- The update check waits for the reload itself instead of a fixed delay, so a slow CI runner does not fail it.

## [1.8.0] — 2026-12-10

### Added
- **«أدوات» on the students list:** one menu holds what is used now and then: «طباعة البطاقات», «طباعة الجديدة (ن)»,
  «إضافة الصور بسرعة (ن)», «استيراد من Excel» and the sort. A «ماسح» phone gets print and sort only. It closes on Escape,
  on a tap outside and when focus leaves it.
- **Print only what changed.** The cards screen has «الجديدة منذ آخر طباعة (ن)»: students added, or whose photo changed,
  since the last print (a name or halaqa edit alone does not count). The phone remembers when you last printed or saved
  the cards as ZIP; a cancelled ZIP, an empty print and a half-drawn preview are not counted, and printing one student
  or one halaqa leaves the other new students new. In Chrome and the installed app a cancelled print dialog still counts
  as a print. «تم» in «تجهيز البرنامج» empties «الجديدة» too. A phone that has not
  printed yet (new, or upgraded) shows every student as new until the first print, ZIP or «تم».
- **«طباعة بطاقته»** after adding a student, next to the existing «طباعة بطاقاتهم» after an import: they stay until used or
  until you leave the page, and open only those cards. The end of «إضافة الصور بسرعة» prints only the students
  photographed in that session.
- **«خيارات الطباعة»:** size, orientation, crop marks, back side and the other set-once options sit in one box: open
  until the first print on this phone, then one summary line.

### Changed
- **Settings, daily first:** the theme, sound and vibration come before the mosque name and logo; the reset is alone in
  «منطقة الخطر», last in «البيانات» (not shown on «مشرف» and «ماسح» phones). A «ماسح» phone opens «عام» on its role and a
  «المزامنة» link.
- The cards link keeps the chosen halaqa and the selection in the address; «إلغاء الاختيار» clears it, and an expired
  long selection says so («لم يعد هذا الاختيار محفوظاً»).

## [1.7.0] — 2026-12-10

### Added
- **«تجهيز البرنامج»: the first days in one screen.** A new phone opens on a checklist of what to do before the first
  dawn: «اسم المسجد وشعاره», «الطلاب», «صور الطلاب», «طباعة البطاقات», and the optional «أجهزة أخرى» and «تثبيت التطبيق».
  Each step ticks itself when it is done, wherever you did it, and has a button to the screen that does it. The top
  shows the progress, e.g. «٢ من ٤», and «البرنامج جاهز» when the four main steps are done. «ابدأ المسح» goes to the scan
  screen; «إخفاء قائمة التجهيز» makes the app open on the scan screen on this phone from now on (the choice is not synced).
- «صور الطلاب» counts as done once photos are hidden or at least one student has a photo (not every student), and «طباعة البطاقات» once «تم» is pressed or any attendance exists, so phones upgraded from 1.6 and «مشرف» phones do not show the setup as unfinished.
- Type the mosque name right on the setup screen.
- **«لن نستخدم الصور»** for mosques that do not want photos: photos are hidden everywhere and the reminders to add
  them stop. No photo is deleted, and «إظهار الصور» brings them back.
- **«تم»** under «طباعة البطاقات» once the cards are printed.
- **«أدوات التجهيز»** under the checklist: links to the import, quick photos, halaqas, the card-back links, the card
  size and options, posts and WhatsApp, the mosque's devices and install.
- **Joining a mosque that already uses the app:** on a new, empty phone the setup screen asks «المسجد يستخدم التطبيق على
  جوال آخر؟». «انضم بمسح رمز الجوال الرئيسي» opens the camera on the sync tab straight away.
- The setup screen stays reachable: it is the first row of the settings, «تجهيز البرنامج» with «N من ٤».
- The scan screen with no students yet shows «لا يوجد طلاب بعد» with «تجهيز البرنامج». The camera still starts.
- **App icon shortcuts** (Android and laptop, once installed): long-press the icon for «المسح», «تقرير اليوم» and «لوحة
  الشرف».
- **«المزيد»** at the bottom of «اليوم»: «لوحة الشرف» and «التقارير».

### Changed
- **The bottom bar follows the day:** المسح · اليوم · الطلاب · الشرف · التقارير.
- **A «ماسح» phone has three tabs:** المسح · اليوم · الطلاب. Honor and reports are under «المزيد» on اليوم. The bar
  changes at once when the phone's role changes.
- The backup reminder no longer covers the scan screen and is never shown on a «ماسح» phone. It still shows on the
  other screens when a backup is due.
- «تسجيل يدوي»: «تسجيل لتاريخ سابق» moved below the list, next to «إغلاق».
- Student page: the tiles are تعديل · بطاقة QR · Excel, and «حذف» is a small button under them.
- The app opens on «تجهيز البرنامج» only on a phone with no students that is not a «ماسح». It never does this after
  «إخفاء قائمة التجهيز», or when you open a link to a particular screen.

## [1.6.0] — 2026-12-09

**Before you update:** migrate and redeploy the sync server first: put your real `database_id` in your local
`server/wrangler.toml`, run `npx wrangler d1 execute fajr-sync --remote --file=migrations/0003_parent.sql`, then
`npx wrangler deploy`, then publish the app (docs/SYNC-SERVER.md §1). A 1.6.0 app against an older server syncs as
before; only the parent page stays empty («لم تُنشر بيانات بعد») until the server is updated.

### Added
- **The parent page.** With sync on, the back of each student's card carries that student's own QR, «صفحة ولي الأمر»
  with «امسحه بكاميرا الجوال لمتابعة حضور ابنك». A parent scans it with any phone camera and gets a read-only page
  (`parent.html`), with no app and no account: the child's name and halaqa, the current and previous month's
  calendar (✓ حاضر · ✗ غائب · — لا تحضير) with the month's attendance and longest streak, the month's honor board
  with the child marked «ابنك» (or «ترتيب ابنك: …»), and «آخر تحديث: …». Light and dark follow the phone.
- The page is end-to-end encrypted with a key per student that exists only in that QR: the server stores ciphertext
  only. **Whoever holds the card sees the student's attendance** («من يحمل البطاقة يرى حضور الطالب»).
- The page keeps the last copy on the parent's phone and shows it offline. Before the first upload it says «لم تُنشر
  بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين»; a broken link, or a deleted group, says «الرابط غير صالح أو انتهت
  صلاحيته».
- The supervisors' phones («رئيسي» and «مشرف») upload the pages after they sync, at most once every 30 minutes, and
  only those that changed; the same page from two phones is written once, so the server's free limits do not shrink
  as phones are added. «ماسح» phones upload nothing for it.
- Printing cards from a local http copy of the app shows «تنبيه: هذه النسخة تعمل من عنوان محلي، ورمز ولي الأمر المطبوع
  منها لن يعمل خارج هذه الشبكة — اطبع من التطبيق المثبّت.»
- A card switch, «رمز ولي الأمر على ظهر البطاقة» («من يحمل البطاقة يرى حضور الطالب»): on by default with sync, kept
  on this phone only, hidden without sync. «طباعة الوجه الخلفي» can be turned on with the parent QR alone.
- The scanner ignores the parent QR: «هذا رمز ولي الأمر (ظهر البطاقة) — امسح الوجه الأمامي», nothing recorded.
- Sync server: `PUT /v1/parent` (a device token; at most 100 snapshots, stamped with the server's time, an unchanged
  content tag writes nothing, another group's id refused, a group with no data refused, at most 5000 per group) and
  `GET /v1/parent/:pid` (no auth, `Cache-Control: no-store`, 60 per minute per IP); deleting a group deletes its
  snapshots. Migration `server/migrations/0003_parent.sql`.

### Changed
- **Card backs are per student.** Each back is printed exactly behind its own student's front, on full and partial
  sheets and on turned slots. With the parent QR on, the standard size keeps 2 of the 4 contact QRs («هذا المقاس يتسع
  لـ ٢ من ٤ رموز تواصل»); «متوسطة» and larger keep all 4.
- The «يتسع لـ X من Y» note now also shows when no contact QR fits.

## [1.5.0] — 2026-12-09

**Before you update:** the sync server must be migrated and redeployed first (`server/migrations/0002_roles.sql`,
then `wrangler deploy`; see docs/SYNC-SERVER.md §1). A 1.5.0 app against an older server cannot sync. And a phone
must run 1.5.0 before it can become a «ماسح»: on an older app the main shows «حدّث التطبيق على ذلك الجهاز ثم افتحه
مرة، وبعدها اجعله ماسحاً».

### Added
- **Device roles in sync: «مشرف» and «ماسح».** «إضافة جهاز» asks «نوع الجهاز:» before the QR: «مشرف — كل شيء» or
  «ماسح — تسجيل الحضور فقط»; the QR appears only once one is tapped, and each choice makes its own invite. The main's «الأجهزة» list shows
  each phone's role («رئيسي», «مشرف», «ماسح») and turns a phone into one or the other («جعله ماسحاً» / «جعله مشرفاً»).
- A «ماسح» phone scans, marks and cancels attendance by hand, views every list and report, sends reports and prints
  cards. It cannot add, edit, delete or merge students, import, change photos, change the mosque's synced settings,
  restore a backup or reset attendance; the screens only for editing say «هذا الجهاز للمسح فقط — اطلب من المشرف
  إجراء التعديل». Its own device settings (theme, sound, vibration, post options) stay editable.
- The sync server enforces the roles: a «ماسح» can send attendance only, whatever its app does.
- A «ماسح» scanning a card it has not received yet records nothing and says «بطاقة غير معروفة على هذا الجهاز — زامن
  أو اطلب من المشرف إضافته». In «تعديل حضور هذا اليوم» it never moves a student's registration date.
- A phone made «ماسح» with unsent edits drops them (its attendance is kept and sent), takes the group's versions,
  and says «تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته غير المرسلة».

### Changed
- The app tells the sync server which features it understands (a `caps` query parameter), so a phone on an older
  app is never made a «ماسح». Against a sync server that has not been updated yet, syncing works as before and a
  «ماسح» invite or «جعله ماسحاً» says «حدّث خادم المزامنة أولاً». Sync server API: invites take (and answer) a role, `PATCH /v1/devices/:id` takes `scanner`, pulls return the
  caller's role, and a scanner pushing anything but attendance gets 403 `forbidden_kind` (server/README.md → API).

### Fixed
- The icon above a notice card's title (e.g. «الطالب غير موجود») is now centred; it sat off to one side.

## [1.4.0] — 2026-12-09

### Added
- **Sort the students list.** One «ترتيب» select next to the student count: «الاسم» (default), «الأحدث إضافة»,
  «آخر تعديل», «الأكثر حضوراً» and «الأقل حضوراً» (this month's attendance, the month shown on the list). It works
  with the search, halaqa and photo filters, and each device remembers its choice (never synced or backed up).
- In «آخر تعديل» each row says when it changed: «عُدّل قبل …», or «تغيّرت الصورة قبل …» when the last change was the
  photo, so the students whose cards need reprinting are at the top.
- **Import students from Excel** (`#/students/import`): from the empty students list («استيراد من Excel») or
  Settings → «البيانات» («استيراد طلاب من Excel»). Reads an .xlsx or a CSV file (UTF-8, UTF-16 or the Arabic Windows
  encoding), up to 5 MB and 2000 rows; an old .xls file is refused with a request to save it as xlsx. The columns
  (name required; halaqa, parent phone and birth date optional) are found from the header row or, without one, from
  the data; «تغيير» lets the user pick them. «تنزيل نموذج» downloads `نموذج-الطلاب.xlsx`, a ready template.
- The preview shows every row before anything is saved: «سيُضاف ٤٢ طالباً · يُتخطّى ٣», with chips for «جديد»,
  «موجود مسبقاً», «مكرر في الملف» and «بلا اسم», and warnings for a phone or birth date that is dropped. «إضافة …»
  saves all the new students in one go or none at all, through the same checks as adding one by hand (unique
  names included); they sync like any new student. The toast «أُضيف … طالباً» offers «طباعة بطاقاتهم».

### Fixed
- Saving the student form without changing anything no longer counts as an edit: the student keeps its «آخر تعديل»
  time, the photo is not marked as changed, and nothing is queued for sync.

## [1.3.0] — 2026-12-09

### Added
- **Card sizes for every badge holder.** «بطاقات QR» → «مقاس البطاقة»: the recommended «قياسية (بطاقة بنكية)»
  (54 × 85.6 mm, 10 per A4 sheet) comes first; «مقاسات أخرى» lists «متوسطة» (70 × 100), «كبيرة ٩×١١ سم»
  (84 × 104, for the common 9 × 11 cm holders), «٤×٣ إنش» (76 × 102), «٦٩×٩٥», «ملصقات» and «مقاس مخصص». Each
  line says what prints, e.g. «٥٤×٨٥٫٦ مم، ١٠ في الصفحة».
- **Portrait or landscape** («عمودي» / «أفقي») for every size. The landscape badge puts the QR on one side and the
  brand, photo, name and halaqa on the other; «علامة ثقب الشريط» works in both orientations.
- **Custom size:** type the holder's inside opening (measured with a ruler); the card prints 2 mm smaller each way,
  e.g. «تُطبع ٩٠×١١٠ مم، ٤ في الصفحة» for a 92 × 112 mm opening. A size the content cannot fit is refused with the
  reason, and the previous size keeps printing.

### Changed
- **More cards per sheet:** cards may be turned on the sheet (only on the paper: once cut, a card keeps its
  orientation), so the standard badge prints 10 per sheet instead of 9 and «متوسطة» 8 instead of 4. Cards still share
  their cut lines; the page margin is 5 mm. The back side follows every turned card, so duplex printing lines up.
- Old choices carry over: «بطاقة تعليق — قياسية» opens as «قياسية» portrait, «بطاقة تعليق — كبيرة» as «متوسطة»
  portrait, «بطاقة بنكية» as «قياسية» landscape and «٨ بطاقات» as «٦٩×٩٥» landscape. The last two had no punch band,
  so «علامة ثقب الشريط» is turned off for them, once. Their cards are now landscape badges (no logo header across
  the top).
- Turning the punch mark off drops the band: the card's content uses the whole card.
- Card PNGs (download, share, ZIP) follow the chosen size and orientation.

## [1.2.0] — 2026-12-07

### Added
- **Sync between the mosque's phones (optional).** Settings → «المزامنة»: one phone taps «إنشاء مزامنة للمسجد» and
  becomes the main device; other phones join by scanning the QR of «إضافة جهاز» («انضمام بمسح الرمز», or «إدخال
  الرمز يدوياً»), valid 10 minutes for one phone. Students, photos, attendance and the mosque's shared settings then
  become the same on every phone, automatically (at start, when back online or in the app, shortly after each change,
  every 5 minutes) or with «مزامنة الآن». Scanning never waits for the network; changes made offline are sent later.
- Two phones scanning the same student on the same day keep one record with the **earliest** arrival time.
- The main device lists the phones («الأجهزة») and can remove one («إزالة») or make it main («جعله رئيسياً»); a
  removed phone keeps its data and works on its own. «خيارات متقدمة»: «رمز استرداد جديد», «حذف مزامنة المسجد»,
  «الخروج من المزامنة», and the server address before creating a group. When the server cannot be reached, leaving
  (or deleting) offers «الخروج على هذا الجهاز», so a mosque can always move to another server.
- **Recovery code** («احفظ رمز الاسترداد»), printable or copied, shown at creation: on any phone it joins as main
  after a lost main phone, and is then replaced by a new one.
- Sync status: a coloured dot in the top bar (green synced, amber waiting or offline, red failed) and «آخر مزامنة:
  …», «… بانتظار الرفع» in the tab.
- **Before sending** the daily report, an honor board or a report with changes not yet synced: «لم تكتمل المزامنة»
  with «مزامنة الآن ثم الإرسال» or «إرسال على أي حال».
- **«طالبان بالاسم نفسه»:** two students with the same name (e.g. added on two phones offline) are flagged on the
  students list and the student page; «دمج» makes them one student with both attendances and both cards working,
  «مختلفان» opens the rename. With sync, only a main device decides; others show «بانتظار قرار الجهاز الرئيسي».
- The sync server (`server/`): an end-to-end encrypted mailbox for a free Cloudflare account (Worker + D1), with
  proof-of-work on group creation, single-use invites, rate limits and quotas. Deploy, self-hosting, free limits,
  secrets and threat model: `docs/SYNC-SERVER.md`.
- Tests: the server's handler tests, sync browser tests and a two-phone end-to-end check against a local sync
  server (`tests/e2e/sync-e2e.mjs`, also in CI).
- Open screens (today, honor board, reports, students) update by themselves when records arrive from the other
  phones, and every report is rebuilt from what the phone holds at the moment it is sent.
- A card scanned on a phone that does not have that student yet records the attendance without ever wiping the
  student's details (halaqa, parent phone) on the other phones; a deleted student's card brings him back with his
  details, as on the phone itself.

### Changed
- **Unique names:** a student can no longer be added or renamed to a name another student already has (Arabic
  spelling variants folded): «يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي». Applies with or without sync.
- Settings has a fifth tab, «المزامنة».
- While synced, restore «استبدال» is unavailable («أوقف المزامنة أولاً»; «دمج» works and syncs) and resetting
  attendance is for the main device only.
- Database schema version 2 (adds the local `outbox` and `meta` stores; existing data is untouched). Students may
  carry `aliases`, `mergedInto`, `photoAt` and `fromCard`, also in backup files (still format version 1; older files
  stay valid, and 1.1.x reads these files too).
- While synced, a student's registration date follows the latest edit; a reset drops the attendance recorded before
  it on or before its day (a later day's scans survive a phone whose clock is behind): reset outside a session.
- Requires Node 22.13 or later for development (`node:sqlite` in the server tests).

### Security
- Sync data is encrypted on the phone (AES-GCM) before upload; the server never sees names, phone numbers, photos
  or attendance (it does see device names as typed, and IP addresses). Device tokens, the group key and the recovery code are never written to backups or logs.

## [1.1.3] — 2026-12-06

### Fixed
- Card back: a contact number written in the local form (leading 0) with no country code set printed a QR code
  that WhatsApp could not open; it is now left off the card, and Settings → «الصور والبطاقات» warns under the
  number to set the country code or write it in the international form.
- Cards: the page count under the title now includes the back pages when «طباعة الوجه الخلفي» is on.
- WhatsApp: a message too long for a wa.me link is copied on a fresh tap («نسخ الرسالة وفتح واتساب») after the
  images download, so the copy is never refused; a missing clipboard always shows a message.
- Badges: the mosque name with the «رجال الفجر» line is fitted the same way on the printed card and the PNG.

## [1.1.2] — 2026-12-06

### Added
- Settings → المنشورات: «إظهار ساعة الوصول في تقرير اليوم المشارَك» — turn it off to share the daily report images
  (and PDF) with names only.
- Settings → المنشورات: «الأسماء في المنشورات» — full names, first and last name, or first name only in the shared
  images and WhatsApp messages (compound names such as «عبد الرحمن» stay whole).
- Settings → المنشورات: «كل الأسماء في رسالة واتساب» — the daily report and honor board messages list every name
  in one message instead of shortening long lists to «… و٣٠ آخرون»; a message too long for a wa.me link is
  copied to the clipboard and WhatsApp opens without it.

### Changed
- Card back: the mosque's contact number has its own bar across the bottom; the QR codes grow into the room the
  address lines used.
- Settings are organised in four tabs: «عام», «المنشورات» (what shared images and WhatsApp messages contain, country
  code, templates), «الصور والبطاقات» (photo visibility, card back links) and «البيانات» (backup, install, info).
- Shared images: the mosque logo is larger.
- Shared board and daily report images are high-quality JPEG instead of PNG: much faster to prepare on phones and
  about four times smaller to send (WhatsApp re-encodes images as JPEG anyway).
- Images never wait more than 2 s for the fonts, and the progress text updates between pages.

### Fixed
- A browser test compared the settings page with a fixed version string; it now reads `APP_VERSION`.

## [1.1.1] — 2026-12-06

### Changed
- Card back: link QR codes print without the address text (the platform name stays).

## [1.1.0] — 2026-12-06

### Added
- **Lanyard badges:** two portrait layouts — «بطاقة تعليق — قياسية» 54 × 85.6 mm (CR80 portrait, fits standard badge
  holders), 3 × 3 = 9 per A4, and «بطاقة تعليق — كبيرة» 70 × 100 mm, 2 × 2 = 4 per A4 (three 70 mm columns would leave
  no printable margin). Lanyard-safe top band (8 mm) with an optional punch-hole guide («علامة ثقب الشريط»), the
  mosque logo and name, a large photo (26 / 36 mm wide), the name fitted in up to two lines, the halaqa, a QR of at
  least 30 / 40 mm (printed symbol, 4-module quiet zone, QR version ≥ 4) low on the card and the id under it. The
  standard badge is the default layout of new installs; existing installs keep their remembered layout.
- Badge PNGs (single card download/share and ZIP) at the badge's exact proportions, ≥ 1200 px wide, QR on whole pixels.
- **Halaqa on cards** option «إظهار الحلقة على البطاقة» (remembered on the device).
- **Photo visibility** (Settings → «الصور», `settings.photoDisplay`, carried in backups): scan screen, printed cards,
  boards and the daily report, on-screen lists. A context turned off shows no avatar at all and the layout reflows.
- **Students without photos:** «بدون صورة (ن)» / «بصورة (ن)» filters on the students list (combined with search and
  halaqa) and on the cards page and its picker; the count in Settings → الصور; **«إضافة الصور بسرعة»** steps through
  students without a photo one at a time and saves each photo immediately.
- **Boards and the daily report shared as pages:** at most N students per image («عدد الطلاب في كل صورة»,
  `settings.studentsPerImage`, 5–40, default 15; in Settings → واتساب and in the new «مشاركة» dialog, carried in
  backups, optional in older files). Pages are 1080 px wide and never taller than 1920 px, names at ≥ 34 px; page 1
  has the full header and the summary, the others a compact header; every page of a series shows «١ من ٣». All pages
  go out at once (a WhatsApp album; «إرسال عبر واتساب» adds the text summary as caption), in batches of at most
  10 files / 50 MB per tap («الدفعة ١ من ٢») when there are more; without file sharing they download, as one ZIP
  beyond 10 files. The dialog previews the pages (small JPEG thumbnails) and cancels rendering when closed.
- **«إرسال كملف PDF»:** the same pages as one A4 PDF (one page per image, JPEG at ≥ 280 dpi) built without libraries
  (`js/core/pdf.js`); WhatsApp sends it as a document, uncompressed.
- **Card back side** («طباعة الوجه الخلفي» on the cards page): up to 4 QR codes with the mosque's contacts — WhatsApp
  group, Telegram, Facebook and a WhatsApp contact number — set in Settings → «الوجه الخلفي للبطاقات»
  (`settings.socialLinks`, `js/core/social.js`, carried in backups, optional in older files; merge fills only links
  that are empty on this device). Each back page follows its front page, for double-sided printing (flip on long edge).

### Changed
- «مشاركة كصورة» on the daily report and the honor boards is now «مشاركة» and opens the share dialog; the single tall
  board image is no longer shared (with many students WhatsApp's compression made it unreadable).
- Landscape cards («٨ بطاقات», «بطاقة بنكية»): the photo is noticeably larger (21 / 16 mm rounded square instead of a
  13 / 9 mm circle); QR sizes unchanged.
- Long mosque names now fit on badges (shrunk and wrapped instead of being cut off).

### Fixed
- A student without a halaqa no longer shows «بدون حلقة» on printed cards or card images.
- Print hardening: every card sheet always starts at the top of a new page (no sheet split across pages or pushed down).

## [1.0.0] — 2026-12-03

First release.

### Added
- **Students:** add/edit/delete with optional photo (camera or gallery, resized to ~20 KB), parent phone, birth
  date and halaqa (suggested from existing names); registration date chosen at creation (default today, past allowed,
  never in the future); short unique ids (e.g. `F7K3M9`); Arabic-aware search (hamza, alef, ta-marbuta and harakat
  folding, Arabic-Indic or Latin digits) by name, id, halaqa or phone; halaqa filter; per-month present count.
- **Scanning:** continuous camera QR scanning (BarcodeDetector, jsQR fallback for iPhone) with colour, sound and
  vibration feedback, one record per student per day, 3-second cooldown for a card held in view, torch button,
  live counter and recent list, manual entry (with a shortcut «تسجيل لتاريخ سابق» to back-dated entry), automatic
  creation of unknown students from their card, iOS audio unlock chip.
- **Attendance rules:** session days, fair absence counting from the registration date, editable registration date
  (with a warning when existing attendance would be excluded), manual attendance and cancellation from the student
  calendar with warnings. One predicate (`countsAsPresent`) drives statistics, honor boards, the daily report and
  the Excel log. A deleted student who scans their card again is registered from the day of the scan.
- **Back-dated attendance entry:** on the daily report, «تعديل حضور هذا اليوم» (today or any past day) opens a
  searchable checklist of every student (halaqa filter, select all / none, live «يُضاف N · يُلغى M»). Saving
  applies only what changed (a delta, so changes made meanwhile in another tab are kept) in one transaction, warns
  when the day becomes a session day, and offers to move back the registration date of students registered after
  that day. Future days are refused. Entries for an earlier day are stored without a time and show «يدوي». Deep link
  `#/today?date=YYYY-MM-DD`.
- **Calendars:** Hijri (Umm al-Qura, ±1 day offset) and Gregorian everywhere; primary calendar setting; Saturday–Friday
  weeks.
- **Student page:** monthly colour calendar with present/absent/rate/longest streak, month navigation, Excel report.
- **Daily report:** «حضر ١٨ من ٢٥», present students with scan times, absent students, halaqa filter, shareable PNG.
- **Honor boards:** participants (alphabetical) and top attendees (top 10, ties share a rank, medals), weekly or
  monthly, halaqa filter, printable PNG with the mosque name and logo.
- **Reports:** month/week/all-time summary, sortable table, real `.xlsx` export (RTL, Latin digits) with summary,
  grid and log sheets and a title row.
- **QR cards:** print-grade A4 sheets in three layouts (8 cards, CR80 bank cards, 20 stickers) with crop marks,
  selection (all, halaqa, no halaqa, hand-picked), single-card sheet, high-resolution PNG per card, bulk ZIP export in
  bounded parts (≤ 50 cards / 50 MB) for phones.
- **Mosque identity:** name and logo (PNG/JPEG/WebP, normalized to a 512 px PNG) on the shell, boards, cards, reports
  and Excel; light logos get a night-blue plate.
- **WhatsApp:** «إرسال عبر واتساب» for the daily report, honor boards, reports (Excel), single cards and student
  reports, through the system share sheet or wa.me links so any chat or group can be chosen; parent messages
  (absence, attendance, monthly report) with editable templates and placeholders; country calling code setting.
- **Data safety:** immediate saving, soft deletes, backup to one JSON file (photos and logo included), restore by
  replace or merge (newest wins, deletions and `resetAt` respected; a merge that would remove local data shows a
  preview and asks first), automatic backup before reset, replace and such a merge, typed confirmation for reset,
  7-day backup reminder, persistent-storage request.
- **PWA:** installable on Android, iPhone and desktop, works fully offline (precached, self-healing service worker),
  update toast with a single reload, install guide page, scoped caches for GitHub Pages sub-paths. Browsers older
  than iOS 15.4 get a page asking to update the system or browser.
- **Design:** «dawn» identity, light and dark themes (scan screen always dark), mobile bottom navigation and desktop
  side rail, IBM Plex Sans Arabic, Arabic-Indic digits in the UI and Latin digits in exports.
- **Accessibility:** WCAG AA text contrast in both themes (enforced by `tests/contrast.test.js`), ≥ 44 px touch
  targets, accessible names, focus management, skip link, reduced motion, separate live regions for status and
  error toasts.
- **Performance:** in-memory attendance cache and lazy-rendered student rows; every main screen renders within
  300 ms on desktop with 1000 students × 365 days (`tests/perf/perf.mjs`).
- **Engineering:** node unit tests, in-browser unit tests, end-to-end UI verification (screens, flows, printed PDFs
  with every QR decoded, ZIP contents, logo, WhatsApp payloads, accessibility, theme × calendar × period matrix,
  back-dated entry), offline and update checks, Firefox print check, GitHub Actions CI, JSDoc types, architecture
  and user documentation. Third-party licence texts ship in `vendor/licenses/` and `fonts/OFL.txt`.

### Fixed
Notable issues found and fixed during pre-release testing:
- Dates are validated as real calendar days (`2026-02-30` is rejected) in the repository and in backup files.
- Restore accepts large backups from years of use (cap 300 MB, `MAX_BACKUP_BYTES` in `core/backup.js`).
- Changing the Hijri offset resets the remembered month on the honor board, reports and student calendar.
- Another tab upgrading the database shows «تم تحديث قاعدة البيانات في نافذة أخرى — أعد تحميل التطبيق» instead of
  failing with obscure errors.
- A failed (not cancelled) WhatsApp share offers «فتح واتساب» in a sticky toast for a fresh tap.
- Merge fills an empty local mosque name from the file.
- Toasts move to the top of the screen while a dialog is open, so they no longer cover its buttons on phones.
- No horizontal scrolling on the reports screen at 360–390 px.

### Security
- Backup validation checks optional student fields: `halaqa` / `parentPhone` / `birthDate` must be strings (or
  absent), and a `photo` must be absent/null or a base64 JPEG/PNG/WebP data URL (no SVG or other types).
- Names read from QR codes are cleaned: whitespace collapsed, control / zero-width / bidi-override characters
  (U+200B–U+202E, U+2066–U+2069) removed, at most 80 characters; a name that is empty after cleaning is rejected.
  File names also drop bidi controls, so a crafted name cannot reorder a file name's extension.
