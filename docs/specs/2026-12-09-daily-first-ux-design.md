# Daily-first UX — design

Date: 2026-12-09. Releases: 1.7.0 (dawn cleanup + «تجهيز البرنامج») and 1.8.0 (students tools, print what changed, settings tidy).

## Why

The owner: features added to build the database and get the program ready are not used day to day, yet they still take visible space. UX here means what is shown and when, how easy each task is to reach, and how many steps it takes. The owner asked for the best choice to be made without waiting for them.

An audit of main (v1.5.0) found the dawn path itself strong: the app opens on the camera, no tap is needed between kids, manual marking is 3 taps. The problems are around it:

1. The backup reminder banner shows on the scan screen and returns on every launch.
2. There is no first-run path: a new install opens on an empty camera; import disappears once one student exists.
3. Setup tools (photo chips, quick photos, cards icon, a 5-way sort) sit permanently on the students list.
4. Cards are hard to reach on phones and always print everyone; reprinting N changed kids costs ≈ 2N + 7 taps plus memory; "print their cards" after import prints the whole roster.
5. A «ماسح» phone is a supervisor phone with holes (5 tabs, settings opening on «لا يمكن…»); nav order splits the two daily screens.

## Goals

- The dawn screen shows only what dawn needs.
- Setup has one home, «تجهيز البرنامج», with a checklist that ticks itself from the data and then gets out of the way.
- Browse screens lose setup tools into one labeled «أدوات» menu.
- Printing works on "what changed since the last print".
- A scanner phone is a 3-tab app.

## Non-goals

- Changing the scan screen as home, the settings tab ids, the share flow, or the today header.
- Removing any feature or route: everything stays reachable.

## Anti-goals

- An extra tap at dawn.
- A setup screen that nags after setup is done.
- Breaking existing links (`#/cards?id=`, `#/settings?tab=`), or test selectors without need.

## Approaches considered

- **A. Dashboard home** (a hub screen with tiles). Rejected: adds a tap every dawn.
- **B. Move setup out of settings into a wizard only.** Rejected: setup tasks recur (new term, new kids); a one-time wizard loses them.
- **C. (chosen) Scan stays home; a self-ticking setup checklist screen that also serves as the permanent index of setup tools; browse screens get a single «أدوات» menu; cards learn "new since last print".** Additive, incremental, keeps every route.

## Design (decided)

Full inventory, evidence and step counts: the audit of main at v1.5.0 (kept with the plan workspace as ux-audit.md). Decisions:

### 1. Dawn and daily cleanup (1.7.0)
- Backup banner suppressed on `#/scan` and entirely on a «ماسح» device (the group's data lives on the main).
- Nav order: المسح · اليوم · الطلاب · الشرف · التقارير. A «ماسح» gets المسح · اليوم · الطلاب; honor and reports stay reachable from a «المزيد» link row at the bottom of اليوم (shown to everyone).
- Manifest `shortcuts`: «المسح», «تقرير اليوم», «لوحة الشرف».
- Manual picker: «تسجيل لتاريخ سابق» moves below the list.
- Student page: «حذف» becomes a small text button under the tiles.

### 2. «تجهيز البرنامج» `#/setup` (1.7.0)
- Route `/setup`, title «تجهيز البرنامج», back to settings.
- Checklist, each item done from data, each linking to the screen that does the job:
  1. اسم المسجد وشعاره — required — done when `mosqueName` is set.
  2. الطلاب — required — ≥ 1 student — «استيراد من Excel» (primary) · «إضافة طالب».
  3. صور الطلاب — optional — no missing photos — «إضافة الصور بسرعة (n)» · «لن نستخدم الصور» (turns photo display off everywhere so photo nags stop).
  4. طباعة البطاقات — required — device-local `cardsPrintedAt` set (written by 1.8.0; until then a manual «تم»).
  5. أجهزة أخرى — optional — sync on.
  6. تثبيت التطبيق — optional — standalone display mode.
- «ابدأ المسح» and «إخفاء قائمة التجهيز» (device-local `setupDismissed`).
- Under it, always: «أدوات التجهيز» — links to import, quick photos, halaqas, card-back links, card options, posts/WhatsApp, devices, install.
- First run: at boot, no students + not a scanner + not dismissed + hash empty or `#/scan` + no `?seed` → `#/setup`.
- Scan screen with zero students: a slim card «لا يوجد طلاب بعد» with «تجهيز البرنامج» (supervisor); the camera still starts.
- Settings gets a permanent first row «تجهيز البرنامج» with progress «٣ من ٤».

### 3. Students «أدوات» menu (1.8.0)
- One labeled «أدوات» `<details>` replaces the cards icon, quick-photos button and sort row; items: «طباعة البطاقات», «طباعة الجديدة (n)», «إضافة الصور بسرعة (n)», «استيراد من Excel», the sort select. Existing `data-action` / `data-sort` selectors kept.
- Photo chips only while photos are missing and photo display is on.
- A scanner's menu: print cards and sort only.

### 4. Print what changed (1.8.0)
- Device-local `cardsPrintedAt`, written after a non-empty print (`afterprint`) and after a ZIP export.
- Cards chip «الجديدة منذ آخر طباعة (n)»: created or photo changed after `cardsPrintedAt`, excluding stubs; link `#/cards?new=1`.
- `#/cards?ids=a,b,c`; import «طباعة بطاقاتهم» and quick-photos «طباعة البطاقات» use it with exactly those students; add-student toast gains «طباعة بطاقته».
- Set-once print options fold into «خيارات الطباعة» `<details>` with a one-line summary; open until the first print, closed afterwards. Includes the parent-QR back option.

### 5. Settings tidy (1.8.0)
- عام: device prefs (المظهر، الصوت، الاهتزاز) above mosque name/logo.
- «تصفير الحضور» moves to a separate «منطقة الخطر» card at the bottom of البيانات.
- A «ماسح» opens settings on «هذا الجهاز ماسح: يسجّل الحضور فقط» + «المزامنة»; the old notice stays below it.

## Step counts after

Print N new/changed: ≈ 2N + 7 → 4. Print after import: everyone → only those, 2 taps. Add one student and print: +5–7 → +2. First run: discovery → guided. Dawn: unchanged 0 taps, clean viewfinder.

## Testing

Browser tests for each change (banner suppressed on scan and scanner; nav order and scanner nav; setup ticks and redirect guards; «أدوات» items per role; `?ids=`, `?new=1`, `cardsPrintedAt`; options box open/closed). verify-ui screenshots for setup, the «أدوات» menu, the options box. Existing selectors kept; tests that click inside a now-closed `<details>` open it first.

## Docs and release

USER-GUIDE (first-run section rewritten around «تجهيز البرنامج»; «أدوات»; print the new cards), ARCHITECTURE, TESTING, CHANGELOG; 1.7.0 then 1.8.0, each tagged.
