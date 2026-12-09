# Student sorting and Excel import — design

Date: 2026-12-09. Release: 1.4.0.

## Why

The owner asked for two things.

1. **Sorting the students list.** The orders are: newest added, last edited, most attendance and least attendance. The real need behind "last edited": after photos change, find those students and reprint their cards. The owner turned down any dedicated "changed photos" tool as needless clutter.
2. **Importing students from an Excel file.** This is for building the database at the start: a mosque usually already has its list in a spreadsheet.

The owner's standing concern is that setup tools must not crowd daily use. After setup, the app is used every day for scanning, seeing who is absent and sending the report. Anything added here must stay out of the way. A whole-app UX rethink comes later and may move things again.

## Goals

- One compact sort control on the students list. It is remembered on the device.
- A fix: saving the student form without changing anything must not count as an edit, and must not mark the photo as changed.
- Import a list of students (name, plus optional halaqa, parent phone and birth date) from .xlsx, .xls or .csv. Before anything is saved, a clear preview shows exactly what will be added and what will be skipped, and why.

## Non-goals

- No change log, no history of old values and no "changed photos" filter. The owner rejected these.
- Import never updates students that already exist. It never imports photos, attendance or ids.
- No export-to-import round trip. The reports Excel export stays as it is.

## Anti-goals

- A sort row of five chips, or any extra always-visible bar. Use one small select.
- An import that saves anything before the user confirms, or that saves half a file. It is all or nothing.
- An import that bypasses the unique-name rule.
- Import entry points that sit on the daily screens once students exist.

## Part 1: Sorting

**Control.** One `<select>` labelled «ترتيب» on the students page, next to the existing filters. Options, in this order:

| value | label | order |
|---|---|---|
| `name` (default) | الاسم | Arabic alphabetical (today's order) |
| `added` | الأحدث إضافة | `createdAt` descending |
| `edited` | آخر تعديل | `updatedAt` descending |
| `most` | الأكثر حضوراً | this month's present count descending, then rate descending |
| `least` | الأقل حضوراً | this month's present count ascending, then rate ascending (null rate last) |

- Every order breaks remaining ties by name.
- "This month" is the month already shown in the list's header and counts («الحضور في …»), so the order matches the visible numbers.
- Sorting works together with the search, the halaqa filter and the photo filter.

**Remembered.** A new device-local setting, `studentsSort`. It goes in `LOCAL_KEYS`, so it is never synced or backed up. Unknown values read as `name`.

**Row detail for «آخر تعديل».** Only in this order, each row's sub-line gets one more short item:
- «تغيّرت الصورة» plus a relative time, when the last edit was a photo change (`photoAt === updatedAt`);
- otherwise «عُدّل» plus a relative time.

Relative times reuse the app's existing «قبل …» helper in `js/core/format.js`. Card stubs (`fromCard`, `updatedAt` = STUB_STAMP) show nothing and sort last.

**No-op save fix.**
- `updateStudent` compares each patched field with the stored value, using the same cleaning it applies on save. If nothing differs, it returns the stored student unchanged: no new `updatedAt`, no `photoAt`, nothing queued for sync.
- The student form sends `photo` only when the user picked, retook or removed the photo.

## Part 2: Import from Excel

**Where it lives.**
- The students page empty state («لا يوجد طلاب بعد») gets a third action: «استيراد من Excel».
- Settings → the data tab gets a row: «استيراد طلاب من Excel».
- Nothing is added to the students page once students exist.
- Route: `#/students/import` («استيراد الطلاب», back to `#/students`).

**Step 1: choose a file.**
- A short explanation: one student per row; a name column is required; halaqa, parent phone and birth date are optional; a header row is welcome but not needed.
- A button: «اختيار ملف». Accepted files: .xlsx, .xls and .csv.
- A secondary link: «تنزيل نموذج». It downloads `نموذج-الطلاب.xlsx`, a right-to-left sheet with the four headers and one example row.
- Reading uses the vendored SheetJS (`vendor/xlsx.mini.min.js`), with the first sheet only.
- Limits: files over 5 MB, or with more than 2000 data rows, are refused with a clear message. An unreadable file shows «تعذّرت قراءة الملف — احفظه بصيغة xlsx وجرّب مرة أخرى».

**Column detection.**
- **Header row:** the first non-empty row among the first 5 whose cells match known headers after Arabic normalization. Known headers:
  - name: الاسم، اسم الطالب، الطالب، name
  - halaqa: الحلقة، حلقة، المجموعة
  - phone: هاتف، جوال، رقم ولي الأمر، هاتف ولي الأمر، الجوال، phone
  - birth: تاريخ الميلاد، الميلاد، birth
- **No header:** the name is the first column holding mostly text in the first 20 rows. Other columns stay unassigned.
- **Mapping line.** The detected mapping shows as one line above the preview, e.g. «الاسم: العمود أ · الحلقة: العمود ج». Its «تغيير» link opens four selects (one per field, listing columns by letter plus the first value; «—» means none). Changing them re-runs the preview.

**Cell cleaning.**
- Text is trimmed and spaces collapsed. Arabic-Indic digits become Latin for phone and date.
- **Phone:**
  - It is read from the cell's displayed text, so leading zeros and «+» survive when the sheet stored them as text.
  - A numeric cell that lost its leading 0 is kept as is; the app's existing country-code handling deals with it at send time.
  - Anything that is not 6–15 digits after cleaning becomes empty, with a row warning «رقم الهاتف غير صالح — أُهمل».
- **Birth date:**
  - Accepted: an Excel date cell, `YYYY-MM-DD`, `D/M/YYYY` and `D-M-YYYY`.
  - Anything else, or a date in the future, becomes empty, with a warning «تاريخ الميلاد غير مفهوم — أُهمل».
- **Halaqa:** free text. It becomes a new halaqa automatically if it doesn't exist.

**Row status** (the preview):

| status | meaning | imported? |
|---|---|---|
| جديد | valid new student | yes |
| موجود مسبقاً | name key equals a live student's | no |
| مكرر في الملف | name key equals an earlier row in the file | no (the first one is kept) |
| بلا اسم | empty name cell (completely empty rows are ignored silently) | no |

- Warnings (bad phone, bad date) don't block a row.
- Names use the app's own `nameKey`. The duplicate message reminds the user of the rule: «اكتب الاسم الثلاثي لتمييزه».

**Step 2: preview.**
- A summary at the top, e.g. «سيُضاف ٤٢ طالباً · يُتخطّى ٣». Every number is a chip that filters the list below.
- The list shows every non-empty row: row number, name, halaqa, and its status and warnings.
- Buttons: «إضافة ٤٢ طالباً» (primary; disabled at 0) and «اختيار ملف آخر».
- The preview never edits cells. To fix rows, the user fixes the file and chooses it again. This keeps the screen simple.

**Step 3: save.**
- One IndexedDB transaction creates every «جديد» row through the existing create path. That gives the same validation, ids, `registeredOn = today`, `deviceId` and sync outbox queueing. The unique-name check runs again inside the transaction.
- Any failure rolls everything back and shows the reason. Nothing is half-imported.
- On success: the toast «أُضيف ٤٢ طالباً». The app opens `#/students`, and a second action in the toast, «طباعة بطاقاتهم», opens the cards page.
- Imported students sync like any added student.

## Testing

- **Unit tests:**
  - sort orders and tie breaks;
    - the `updateStudent` no-op (no stamp, no queue);
  - header detection, including the no-header case;
  - cell cleaning: phones with leading zero, numeric phone, Arabic digits, Excel date serial, `D/M/YYYY`, future date;
  - statuses (existing, in-file duplicate, empty name, spelling variants folded);
  - the 2000-row limit.
- **Browser tests:**
  - the sort select is remembered across a re-render;
  - the «آخر تعديل» sub-line;
  - the form save without changes keeps `updatedAt`;
  - import of a generated xlsx: the preview counts, the mapping change, a confirmed save creating students in sync outbox, and a refused oversize file;
  - the empty-state and settings entries.
- **verify-ui:** screenshots of the sort select, the import preview (light/dark, 390 and 1280) and the a11y checks for the new page.

## Docs and release

- USER-GUIDE: the sort control, and an import section that includes the template.
- ARCHITECTURE: the import module.
- CHANGELOG 1.4.0.
- Version 1.4.0 in `sw.js`, `js/version.js` and `package.json`; new files added to the service worker precache list.
- Git tag `v1.4.0`.
