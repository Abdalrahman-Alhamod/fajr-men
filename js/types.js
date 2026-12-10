// Shared JSDoc type definitions (documentation only: this file exports nothing at runtime and is never loaded
// by the app — editors and `tsc --checkJs` read it through `import('../types.js').Student`-style references).
// The data model and its invariants are described in docs/ARCHITECTURE.md.

/**
 * Calendar date in the device's local time zone, 'YYYY-MM-DD' (attendance is stored by Gregorian date only;
 * the Hijri date is computed for display).
 * @typedef {string} Ymd
 */

/**
 * A student (IndexedDB store `students`, keyPath `id`). Never physically deleted: `deleted: true` is a
 * tombstone so an older backup cannot bring the student back on merge.
 * @typedef {object} Student
 * @property {string} id            6 characters from ids.ID_ALPHABET (e.g. 'F7K3M9'); also inside the QR code
 * @property {string} name          required, trimmed
 * @property {Blob|null} photo      256×256 JPEG (ui/image.resizePhoto); a data URL inside backup files
 * @property {string} parentPhone   optional, as typed ('' when absent)
 * @property {string} birthDate     optional 'YYYY-MM-DD' or ''
 * @property {string} halaqa        optional group name ('' = without halaqa)
 * @property {Ymd} registeredOn     absences count from this day on (editable; merge keeps the earlier one)
 * @property {number} createdAt     epoch ms
 * @property {number} updatedAt     epoch ms of the last change (newest wins on merge)
 * @property {boolean} deleted      tombstone flag
 * @property {string|null} deviceId the device that made the last change
 * @property {string[]} [aliases]   ids of students merged into this one (their printed cards record this student)
 * @property {string|null} [mergedInto] on a tombstone: the student this one was merged into (spec §5.5)
 * @property {boolean} [fromCard]   true on a student made by scanning a card this device did not know (id and name
 *   only); cleared by any edit. While synced such a stub never replaces another device's real record (sync-join)
 * @property {number} [photoAt]     epoch ms (hybrid clock while synced) of the last photo change: the version of the
 *   photo, which syncs as its own record (`photo:<id>`); absent on students whose photo never changed since v2
 */

/**
 * One student present on one day (IndexedDB store `attendance`, keyPath `id`, indexes `studentId`, `date`).
 * At most one record per student per day, on every device: `id` is always `${studentId}_${date}`.
 * Cancelling attendance keeps a tombstone (`deleted: true`); "reset" is the only hard delete.
 * @typedef {object} Attendance
 * @property {string} id            `${studentId}_${date}`
 * @property {string} studentId
 * @property {Ymd} date
 * @property {string} time          local 'HH:MM' of the scan / manual entry; '' for a manual entry made on a later day
 * @property {'scan'|'manual'} method
 * @property {string|null} deviceId
 * @property {number} createdAt     epoch ms; records created before settings.resetAt are dropped on merge
 * @property {number} updatedAt     epoch ms
 * @property {boolean} deleted
 */

/**
 * Message templates the user changed (missing keys = the default text, core/whatsapp.DEFAULT_TEMPLATES).
 * @typedef {{groupDaily?: string, parentAbsent?: string, parentPresent?: string, parentReport?: string}} MessageTemplates
 */

/**
 * App settings: one row `{key: 'app', ...}` in the IndexedDB store `settings` (repo.getSettings fills defaults).
 * Device-local keys (deviceId, theme, sound, vibrate, lastBackupAt, cardLayout, cardCutMarks, cardHalaqaLine,
 * cardPunchMark, cardBack, cardBackMosque, shareTime, shareNames, waAllNames, syncServer, studentsSort, setupDismissed, cardsPrintedAt) never go into a backup file and survive a
 * replace-restore.
 * @typedef {object} Settings
 * @property {string} mosqueName                 shown on boards, reports, cards, Excel title
 * @property {Blob|null} mosqueLogo              ≤ 512 px square PNG (ui/image.normalizeLogo)
 * @property {'hijri'|'greg'} primaryCalendar    month boundaries of calendars, boards and reports
 * @property {-1|0|1} hijriOffset                days added to the Umm al-Qura date (local moon sighting)
 * @property {'auto'|'light'|'dark'} theme       local
 * @property {boolean} sound                     scan beeps (local)
 * @property {boolean} vibrate                   scan vibration (local)
 * @property {string|null} deviceId              random UUID created on first launch (local)
 * @property {number|null} lastBackupAt          epoch ms of the last confirmed backup (local)
 * @property {number|null} resetAt               epoch ms of the last "reset attendance" (travels in backups)
 * @property {CardLayoutKey} cardLayout          QR cards print layout (local; legacy values move on read)
 * @property {boolean} cardCutMarks              crop marks on printed cards (local)
 * @property {string} countryCode                '' or 1–4 digits, for parent numbers written with a leading 0
 * @property {MessageTemplates|null} messageTemplates
 * @property {{scan: boolean, cards: boolean, boards: boolean, lists: boolean}} photoDisplay where photos show (shared)
 * @property {number} studentsPerImage           students per shared board/report image, 5–40 (shared; default 15)
 * @property {{whatsapp: string, telegram: string, facebook: string, phone: string}} socialLinks mosque contacts
 *   (shown on the mosque page whose QR the card back prints, cardBackMosque; '' when unset; shared)
 * @property {boolean} cardHalaqaLine                halaqa line on the printed cards (local; default false; replaces `cardHalaqa` since 1.10.5)
 * @property {boolean} cardPunchMark             punch-hole guide on lanyard badges (local; default true)
 * @property {boolean} cardBack                  print the card back pages (local; default false): the mosque brand, the
 *   mosque page QR and, with sync, the portal line
 * @property {boolean} cardBackMosque           the card back prints the QR of the mosque page (mosque/, the name and every
 *   link in its address; local; default true; 1.9's cardBackLink 'none' reads as false)
 * @property {boolean} shareTime                 arrival time on the shared daily report images (local; default true)
 * @property {'full'|'short'|'first'} shareNames names in shared images and messages (local; default 'full')
 * @property {boolean} waAllNames                every name in the WhatsApp message, no «… و٣٠ آخرون» (local; default false)
 * @property {string} syncServer                the sync server entered before creating a group (local; default '')
 * @property {'name'|'added'|'edited'|'most'|'least'} studentsSort order of the students list (local; default 'name'; unknown reads as name)
 * @property {boolean} setupDismissed          «إخفاء قائمة التجهيز» was pressed: no first-run landing on #/setup (local; default false)
 * @property {number|null} cardsPrintedAt       when the cards were last printed (local; default null)
 */

/**
 * Backup file, format version 1 (JSON; core/backup.buildBackup / validateBackup). Photos and the logo are
 * base64 data URLs; settings carry only the shared keys.
 * @typedef {object} BackupV1
 * @property {'fajr-attendance'} app
 * @property {1} version
 * @property {number} exportedAt   epoch ms
 * @property {{mosqueName?: string, mosqueLogo?: string|null, primaryCalendar?: 'hijri'|'greg',
 *   hijriOffset?: -1|0|1, resetAt?: number|null, countryCode?: string,
 *   messageTemplates?: MessageTemplates, photoDisplay?: object, studentsPerImage?: number,
 *   socialLinks?: object}} [settings]
 * @property {Array<Omit<Student, 'photo'> & {photo: string|null}>} students
 * @property {Attendance[]} attendance
 */

/**
 * This device's membership of a sync group (IndexedDB store `meta`, row `{key: 'sync', ...}`; absent = sync off).
 * Never written to backups or logs.
 * @typedef {object} SyncState
 * @property {string} server            server base URL
 * @property {string} group             group id
 * @property {string} deviceId          this device's id in the group
 * @property {string} token             this device's bearer token
 * @property {'main'|'member'|'scanner'} role
 * @property {string} deviceName
 * @property {Uint8Array} dataKey       the group's data key (records are sealed with keys derived from it)
 * @property {number} lastSeq           last server sequence number applied
 * @property {number|null} lastPushAt   epoch ms
 * @property {number|null} lastPullAt   epoch ms
 * @property {string|null} lastError
 * @property {number} sessionPulledAfter
 * @property {number} [tooLarge]        records dropped from the outbox as too large for the server (not dismissed)
 */

/**
 * A synced record changed on this device and not yet pushed (IndexedDB store `outbox`, keyPath `key`).
 * `key` is `student:<id>`, `photo:<id>`, `day:<ymd>`, `setting:<name>` or `reset:`; `stamp` is the hybrid-clock
 * stamp of the last local change of that key (ackOutbox removes the row only while it is unchanged).
 * @typedef {{key: string, stamp: number}} OutboxEntry
 */

/** @typedef {{start: Ymd, end: Ymd}} DateRange  inclusive range of days */

/** @typedef {{cal: 'hijri'|'greg', y: number, m: number}} MonthRef  a month of one calendar (m = 1–12) */

/**
 * @typedef {object} StudentStats
 * @property {Ymd[]} present   session days the student attended
 * @property {Ymd[]} absent    session days (on/after registration, not in the future) without attendance
 * @property {number} presentCount
 * @property {number} absentCount
 * @property {number|null} rate          present / (present + absent); null when there is no session day
 * @property {number} longestStreak      most consecutive session days present
 */

/** @typedef {string} CardLayoutKey  '<preset>-p' | '<preset>-l' | 'custom:<W>x<H>' | 'stickers' (core/card-layouts) */

/**
 * A QR card print layout on A4 (core/card-layouts.layoutOf). Lengths in millimetres.
 * @typedef {object} CardLayout
 * @property {CardLayoutKey} key  the normalized value (legacy and unknown values are resolved)
 * @property {string} preset      preset key, 'custom' or 'stickers'
 * @property {'p'|'l'} orient
 * @property {number} cardW       printed width
 * @property {number} cardH       printed height
 * @property {'badge'|'sticker'} kind
 * @property {string} label       short label
 * @property {string} title       full name shown in the toolbar
 * @property {{one: string, two: string, few: string, many: string}} units  Arabic count words
 * @property {number} qrVersion   smallest QR version (4 = 33 modules)
 * @property {number} minSymbolMm guaranteed printed QR symbol size
 * @property {number} qrMm        interim: QR box of the hand-tuned badge boxes
 * @property {number} safeMm      interim: content inset of the hand-tuned badge boxes
 */

/** @typedef {{x: number, y: number, w: number, h: number, rot: 0|90}} Slot  a card's footprint on the page, mm from top-left; rot 90 = the card is turned */

/** @typedef {{size: number, dark: (row: number, col: number) => boolean}} QrMatrix  modules without quiet zone */

export {};
