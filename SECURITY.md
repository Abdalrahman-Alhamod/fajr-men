# Security and privacy — رجال الفجر

## How data is handled

- **Everything stays on the device unless sync is turned on.** Students (names, photos, parent phone numbers, birth
  dates), attendance and settings are stored in the browser's IndexedDB on the supervisor's device. There is no
  account, no analytics, no third-party script, and with sync off no network request with user data.
- **Optional sync is end-to-end encrypted.** When a mosque turns sync on, records are sealed on the phone (AES-GCM,
  keys derived from a group key that travels only in the invite QR and the recovery code) before they reach the
  sync server, which sees only opaque keys, kinds, sizes and timestamps, plus the device names as typed (not
  encrypted) and the phones' IP addresses. Phones join only through a single-use
  invite shown on a main device; a main device can remove any phone. Device tokens, the group key and the recovery
  secret never go into backups or logs. Threat model: [docs/SYNC-SERVER.md](docs/SYNC-SERVER.md#5-threat-model-summary-of-design-581).
  Accepted limitation: a member device could push the reset's record key declared as a setting before any reset
  exists, so later resets of the group would be ignored (the server cannot tell which record an opaque key stands
  for; members are let in by a main device in person and can be removed).
- **The app is static files.** After the first visit every file comes from the service worker cache; the app never
  loads code from a CDN.
- **Sharing is always explicit.** Images, Excel files and messages leave the device only when the user taps a share
  or WhatsApp button and picks the destination in the system share sheet or WhatsApp itself.
- **Backup files contain personal data** (JSON with names, photos as data URLs, phone numbers). Keep them private.
  Restoring validates the file strictly before writing anything (format, ids, types, optional student fields; logo
  and student photos must be base64 PNG/JPEG/WebP data URLs — never SVG); names from QR codes are stripped of
  control and bidi characters; restored data is rendered as text (no HTML injection), and `h()` refuses
  inline handlers and `javascript:` URLs.
- **Permissions:** the camera (scanning, student photos, sync join codes) and, optionally, persistent storage.
  Nothing else.

## Supported versions

Only the latest published version (shown in Settings → معلومات) receives fixes. Installed apps update themselves
when opened online (see the update flow in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#7-service-worker-offline-and-updates)).

## Reporting a vulnerability

Please **do not open a public issue** for security problems, and never attach real backup files or student data.

- On GitHub: use **Security → Report a vulnerability** (private vulnerability reporting) on the repository, if the
  owner has enabled it; otherwise contact the repository owner privately through their GitHub profile.
- Include: what an attacker could do, the steps or a proof of concept (with made-up data), the device/browser and
  the app version.

You should receive an acknowledgement within 7 days. Fixes are released by bumping the app version so that every
installed app picks them up.

---

## الأمان والخصوصية (ملخص)

- كل البيانات على جهاز المشرف؛ لا حسابات ولا تتبّع، ولا يُرسل التطبيق شيئاً إلا حين تضغط زر المشاركة وتختار الوجهة
  بنفسك — أو حين تفعّل المزامنة: عندها تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها —
  ولا صاحب الخادم. يرى الخادم فقط أسماء الأجهزة كما كُتبت (غير مشفّرة) وعناوين IP وأعداد السجلات وأحجامها وأوقاتها.
- ملف النسخة الاحتياطية يحوي أسماء الطلاب وصورهم وأرقام أولياء الأمور: احفظه في مكان آمن ولا تنشره.
- للإبلاغ عن ثغرة أمنية: **لا تفتح بلاغاً عاماً**؛ استخدم «Report a vulnerability» في تبويب Security في المستودع أو
  راسل صاحب المستودع بشكل خاص، دون إرفاق بيانات حقيقية.
