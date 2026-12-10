<div dir="rtl">

> **ملخص بالعربية.** المزامنة بين جوالات المسجد اختيارية، وتحتاج خادماً صغيراً: «صندوق بريد» مشفَّر يعمل مجاناً على
> حساب Cloudflare (Worker + قاعدة D1)، ومصدره في مجلد `server/`. صاحب المشروع ينشر خادماً واحداً لكل المساجد، ويستطيع أي
> مسجد أن ينشر خادمه الخاص بالخطوات نفسها ثم يكتب عنوانه في «خيارات متقدمة» ← «عنوان خادم المزامنة» قبل إنشاء
> المزامنة. **تُشفَّر بيانات المسجد على الجهاز قبل رفعها**، فلا يقرأ الخادم ولا صاحبه أسماء الطلاب ولا أرقام أولياء
> الأمور. الخطة المجانية لا تحتاج بطاقة دفع: تجاوز الحد يوقف المزامنة حتى منتصف الليل (UTC) ولا يكلّف شيئاً، والمسح يعمل
> دائماً. **لا تضع أي سرّ في المستودع**: مفتاح Cloudflare وقيمة `SECRET` تبقى في Cloudflare أو في أسرار مستودع GitHub.
> هذه الوثيقة للمطوّرين ومن يدير الخادم (بالإنجليزية).

</div>

# Sync server: deploy, self-host, limits, threat model

Multi-device sync is optional. When a mosque turns it on, its phones exchange **end-to-end encrypted** records
through a small server: a Cloudflare Worker with a D1 database, on the free plan. The server is a mailbox. It keeps
the newest version of each opaque record and hands out changes by sequence number. It never sees plaintext.

- Server source, deploy commands and the API: [`server/README.md`](../server/README.md)
- Design: [`docs/specs/2026-12-07-multi-device-sync-design.md`](specs/2026-12-07-multi-device-sync-design.md)
- Client side: [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) §13
- For supervisors (Arabic): [`docs/USER-GUIDE.md`](USER-GUIDE.md) §10

## 1. Deploy (the project's public server)

The project owner deploys one server for every mosque that uses the published app. It takes a free Cloudflare
account (no card) and Node 22+, from a full checkout of this repository: `wrangler` bundles two modules of the app
(`js/core/pow.js`, `js/core/sync-crypto.js`) into the Worker. The commands, run from `server/`, are in
[`server/README.md` → Deploy](../server/README.md#deploy):

1. `npx wrangler login`
2. `npx wrangler d1 create fajr-sync`, then put the printed `database_id` into your **local** `wrangler.toml`
3. `npx wrangler d1 execute fajr-sync --remote --file=schema.sql`
4. `npx wrangler secret put SECRET` (a long random string)
5. `npx wrangler deploy`, which prints `https://fajr-sync.<account>.workers.dev`

Check it with `curl https://fajr-sync.<account>.workers.dev/v1/challenge`; the answer is a JSON challenge.

The app's default is the project's own server, `https://fajr-sync.fajr-men.workers.dev` (`DEFAULT_SYNC_SERVER` in
`js/core/sync-code.js`). A fork that runs its own server changes that constant to its Worker URL, bumps the version
(`sw.js` `VERSION`, `js/version.js`, `package.json`) and publishes the app. A single mosque can instead enter its own
address in «خيارات متقدمة» ← «عنوان خادم المزامنة» before «إنشاء». Other phones never need it: the invite QR carries
the server URL.

**Updating the server.** Run `npx wrangler deploy` again from `server/`. A change to `schema.sql` comes with an
`ALTER` script in `server/migrations/`, run once on the existing database **before** the Worker that needs it is
deployed ([`server/README.md` → Migrations](../server/README.md#migrations)).

**Device roles (app 1.5.0).** The order matters. First put your real `database_id` in your **local**
`wrangler.toml` (the committed file has the placeholder `REPLACE_WITH_YOUR_D1_ID`; `npx wrangler d1 list` shows the
id). Then, from `server/`:

1. `npx wrangler d1 execute fajr-sync --remote --file=migrations/0002_roles.sql` (adds `invites.role` and
   `devices.caps`; run it once: a second run fails on the duplicate column);
2. `npx wrangler deploy`;
3. then publish the app 1.5.0.

The new Worker reads the new columns on every request, so it must not run before the migration. The 1.5.0 app does
not break against an older Worker (its capabilities travel in a query parameter the old Worker ignores), but no
scanner can be made until the Worker is updated: the app refuses a scanner invite or «جعله ماسحاً» with «حدّث خادم
المزامنة أولاً». Older apps keep working with the new Worker. A self-hosted server follows the same three steps
before its mosque uses the scanner role.

**The parent page (app 1.6.0; the portal of 1.9.0 uses the same routes).** Same order, same reminder: your real `database_id` in your **local**
`wrangler.toml` first. Then, from `server/`:

1. `npx wrangler d1 execute fajr-sync --remote --file=migrations/0003_parent.sql` (creates the `parent` table and its
   index; `IF NOT EXISTS`, so a second run is harmless);
2. `npx wrangler deploy`;
3. then publish the app 1.6.0.

The new Worker deletes a group's `parent` rows with the group, so it fails on group deletion and on the daily cleanup
against a database without the table. A 1.6.0 app against an older Worker syncs as before: its uploads to
`PUT /v1/parent` fail (the old Worker's CORS preflight does not allow `PUT`, so the browser reports the server as
unreachable), quietly; the publisher tries again 30 minutes later, and parents see «لم تُنشر بيانات بعد» until the
Worker is updated. Older apps never call the new routes.

## 1.1 What the server enforces: device roles

Each device of a group has a role, stored on the server and enforced there, so a phone cannot get around it:

| Role | In the app | May push | Main-only routes |
|---|---|---|---|
| `main` | «رئيسي» | every kind, and `reset` | yes |
| `member` | «مشرف» | `student`, `photo`, `day`, `setting` | no |
| `scanner` | «ماسح» | `day` only | no |

API changes in 1.5.0 (the full table is in [`server/README.md` → API](../server/README.md#api-v1)):

- `POST /v1/invites` takes `{role: 'member'|'scanner'}` (default `member`; old apps send no body) and answers the
  role it gave (`role`); an answer without it comes from an older Worker. `POST /v1/join`
  gives the device the invite's role; a recovery join is `main`.
- `PATCH /v1/devices/:id` (main) takes `role` in `main|member|scanner`. Any change away from `main` keeps at least one
  main (409 `last_main`).
- `POST /v1/push` from a scanner with any kind other than `day` is refused whole: 403 `forbidden_kind`. The app then
  drops its queued non-`day` edits, pulls again from the start and says «تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته
  غير المرسلة».
- `GET /v1/pull` answers with `role`, the caller's current role, so every phone learns a change at its next sync (the
  device list stays main-only).
- **Capability handshake.** Apps from 1.5.0 send the query parameter `caps=roles` on every authenticated request and
  `caps: ['roles']` in the join body; the server keeps it per device (`devices.caps`). A scanner invite joined by an
  older app, or «جعله ماسحاً» on a device whose app has not sent `roles` yet, answers 409 `update_required` (the
  invite is not used up). The main shows «حدّث التطبيق على ذلك الجهاز ثم افتحه مرة، وبعدها اجعله ماسحاً». An older
  app made a scanner would keep pushing edits the server refuses, and would stop syncing.

## 1.2 The parent portal: routes

Parents open the portal «بوابة الأهل» (`parent/`, plus `#s=<server>` when the group is not on the default server)
and scan their child's own card in it: a read-only page with one child's attendance and the honor board. The design
is [`docs/specs/2026-12-10-parent-portal-design.md`](specs/2026-12-10-parent-portal-design.md) (1.9.0; before it,
[`docs/specs/2026-12-09-parent-page-design.md`](specs/2026-12-09-parent-page-design.md): a per-student QR on the
card back).

- `pid` and `pkey` (the snapshot's AES key) are derived on the phone from the card's text alone (HKDF over the
  student's id and name), by the publishing app and by the portal alike; the key never reaches any server. The
  server cannot link a `pid` to a student, but anyone who scans the card can derive both.
- `PUT /v1/parent` (a device token; any role may call it; the app publishes from every supervisor's device, «رئيسي»
  and «مشرف», never from a «ماسح»): `{items: [{pid, data, tag}]}`, at most 100 items, `data` ≤ 20,000 base64url
  characters, `tag` 22 base64url characters (the first 16 bytes of `HMAC-SHA256(pkey, snapshotHash)`: equal content
  gives an equal tag on every device, and it reveals nothing). The server stamps `updated_at` with its own time (a
  client clock is never trusted) and writes nothing for an item whose tag equals the stored one. A `pid` that belongs
  to another group is not written and is listed in the answer: `{accepted, refused: [pid…]}` (`accepted`: rows
  written). The rows count against the device's write budget like a push. A group that never pushed data is refused
  (409 `no_data`), and a group holds at most 5000 snapshots: a call that would add past it gets 507 `group_full`.
- `GET /v1/parent/:pid`: **no auth**. `{data, updatedAt}` or 404 `not_found`; `Cache-Control: no-store`, CORS, and
  60 requests per minute per IP (in memory per Worker instance, best effort: no D1 write per read).
- Deleting a group (and the daily cleanup of dead groups) deletes its `parent` rows. Nothing else does: a deleted
  student's page keeps its last snapshot until the group is deleted (there is no revocation; accepted).

**Write budget.** Each supervisor's device publishes, after a successful sync, at most once every 30 minutes, and
uploads only the snapshots whose content changed since its own last upload. A scan on a new day changes every
student's snapshot (the honor board is in each), so a busy morning costs about one or two writes per student: 300
students ≈ 300–600 writes per mosque per day. The same content from several supervisors costs one write (the tag),
so the writes do not grow with the number of phones; the requests do (a few per phone per half hour).

## 2. Self-hosting (a mosque that wants its own server)

A mosque does not depend on the project owner. Anyone can run the same server on their own free Cloudflare account:

1. Deploy as in §1 with your own account. Give the Worker another `name` in `wrangler.toml` if you like.
2. On the first phone, before «إنشاء مزامنة للمسجد», open «خيارات متقدمة» and enter your Worker URL in «عنوان خادم
   المزامنة». The app accepts `https://` addresses (and `http://localhost` / `http://127.0.0.1` for development).
3. Add the other phones as usual («إضافة جهاز»). The invite QR carries your URL.

**Moving a mosque to another server.** A group lives on one server. To move: on the main device, «حذف مزامنة
المسجد» (every phone keeps its data), then create a new group with the new address and add the phones again. The
first upload of each phone carries its full history, and the joins merge it, so nothing is lost.

**If a server disappears** (account suspended, abandoned), sync stops but no mosque loses data. Every phone holds a
full copy and keeps working; the status says «تعذّرت المزامنة — ستُعاد المحاولة تلقائياً». Each phone then leaves the group
(«الخروج من المزامنة»). When the server cannot be reached, the app offers «الخروج على هذا الجهاز»: sync turns off on
that phone only, without asking the server, and the data stays. Then create a new group on another server and add
the phones again.

You can also host the handler elsewhere. `server/src/handler.js` is a plain `fetch(request, env)` handler over a D1
binding; `tests/server/dev-server.mjs` runs it under `node:http` with SQLite, which shows the interface any host must
provide. Use HTTPS.

## 3. Free limits

Cloudflare's free limits are **per account**, shared by every mosque on that server. At the time of writing
(verified 2026-12; check the Cloudflare docs for current numbers):

| Resource | Free limit | Use here |
|---|---|---|
| Worker requests | 100,000 / day (resets 00:00 UTC) | about 100–200 per mosque per day → several hundred mosques |
| D1 rows written | 100,000 / day | the binding limit: attendance travels as **one record per day**, so a session costs a few dozen writes per mosque; a year of history is about 365 day rows on the first upload. The parent page adds about one or two writes per student per session day (§1.2) |
| D1 rows read | 5 million / day | pulls read only rows newer than the device's last sequence number |
| D1 storage | 500 MB per database | about 100 mosques with photos (≈ 25 KB each), far more without; a parent snapshot adds ≤ 20 KB per student |
| Worker CPU | 10 ms per request | push bodies ≤ 3 MB and pull pages ≈ 2 MB keep JSON parsing inside it |

No card is needed. **Over a limit, requests fail until 00:00 UTC; nothing is ever billed.** Scanning never depends
on the server. The scale path (several D1 databases, photos in R2, the paid plan) is §5.9 of the design. The
server's own caps (record sizes, devices and bytes per group, rate limits) are listed in
[`server/README.md` → Server-side limits](../server/README.md#server-side-limits).

## 4. Secrets: never commit them

- **Never commit** a Cloudflare API token, account credentials, or the value of `SECRET`. `SECRET` is set with
  `npx wrangler secret put SECRET` and lives only in Cloudflare.
- **Deploying from GitHub Actions:** store the API token (scoped to Workers and D1 of that account) and the account
  id as **repository secrets** (Settings → Secrets and variables → Actions), e.g. `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID`, and pass them to `wrangler` as environment variables. Never echo them in a step.
- Keep the committed `wrangler.toml` generic (`database_id = "REPLACE_WITH_YOUR_D1_ID"`) so forks do not deploy
  against your database. Your own `database_id` is not a secret, but it belongs in your local copy.
- The server URL is **not** a secret: it ships in the app's public JavaScript. Security never relies on hiding it.
- The app never writes its own secrets (device token, data key, recovery secret, server URL) to backups, logs or
  the console.

## 5. Threat model (summary of design §5.8.1)

What protects a mosque's data:

- **End-to-end encryption.** Each group has a 256-bit data key, created on the first phone. Records are sealed with
  AES-GCM (keys derived with HKDF) before they leave the phone. Record keys are HMACs of `kind:id`, so the server
  sees neither student ids nor dates. The data key travels only inside the invite QR and the recovery code.
- **In-person joining.** A phone joins only with an invite shown on a main device: 128-bit secret, valid 10 minutes,
  one use. The recovery code joins as main; using it rotates it.
- **Device tokens.** 256-bit random bearer tokens; the server stores only their SHA-256. A removed device's token is
  refused from then on.

- **Parent snapshots.** Each is encrypted with that student's own key, which exists only in the QR on the card's
  back. The server stores ciphertext under an opaque `pid`. Whoever holds the card (or a photo of its back) can read
  that one child's page: the app says «من يحمل البطاقة يرى حضور الطالب». The page holds the child's name, halaqa,
  two months of attendance and the month's honor board (names and day counts), no phone numbers or photos.

- **Roles on the server.** What a device may push is decided by its role on the server (§1.1), not by the app: a
  modified app on a «ماسح» phone still cannot change students, photos or the mosque's settings for the others.

What the server (or a curious operator, or an attacker who breaches it) can see: group ids, the number, kinds,
sizes and timestamps of records, device names (as typed, not encrypted) and roles, and the IP addresses of the
phones (request headers and the platform's logs). **Not**
student names, parent phone numbers, photos or attendance.

The real risk of a public server is **quota exhaustion**: anyone can call it, and the free limits are per account,
so a spammer could pause sync for every mosque until 00:00 UTC (never a bill, never a stop to scanning). Defences:

- group creation needs a proof-of-work on a single-use challenge (a few seconds on a phone, no third-party captcha)
  and is limited per IP per day;
- join attempts are limited per IP and per group (guessing a 128-bit secret is hopeless anyway);
- every authenticated route is rate-limited per device (429 with `Retry-After`; the app backs off);
- quotas per group: devices, records and bytes;
- a daily cleanup deletes groups that never uploaded within 7 days and groups untouched for about 18 months;
- Cloudflare's free DDoS protection sits in front of the Worker.

**The single point of failure is the operator's account.** If it is suspended or abandoned, sync stops, data stays
on every phone, and mosques can move to another server (§2).

Out of scope by design: key rotation after a device is removed (a removed phone keeps what it already had, but gets
nothing new), and anyone who holds the recovery code (it controls the group; the app says so).

## 6. Known limitations

- **Merge restore and photos.** After «دمج» from a backup file, the app decides which photos changed by comparing
  their **byte size** (a photo cannot be read inside the database transaction). A replaced photo of exactly the same
  size is not re-sent to the other phones; editing the photo again sends it.
- **A refused batch is re-sent whole.** When the server refuses a push batch for its content (403, 413, 422, 507),
  the good rows that shared the batch stay queued with it and are sent again on the next run. Harmless (the server
  keeps the newest version), but it costs a few extra writes. The pull still runs, so the phone keeps receiving.
- **Members follow the group's reset.** Only a main device can reset attendance while synced. A member never pushes
  a reset; it adopts the group's `resetAt` and drops the older attendance like every other phone.
- **Same-name pairs need the main device.** Two phones offline can each add a student with the same name. The app
  never merges on its own: both stay live and count separately until a main device chooses «دمج» or «مختلفان».
  Members see «بانتظار قرار الجهاز الرئيسي».
- **Sync runs only while the app is open** (no background sync on iOS). Opening the app for a minute after the
  session, online, is enough.
- **A local leave is not seen by the server.** After «الخروج على هذا الجهاز» (offered when the server cannot be
  reached) the server still lists the phone until a main device removes it or the group is cleaned up. It holds no
  secret anymore on that phone, and it pushes nothing.
- **Records over the server's size caps** (a very large day, a photo over 64 KB, a mosque logo whose PNG is over
  about 290 KB: a setting may be 512 KB sealed) are not sent; the app says «بعض البيانات كبيرة جداً ولم تُرفع» until
  dismissed. They stay on the phone and in its backups.
- **A member can block later resets.** The server checks only a row's declared `kind`, not which record its opaque
  key stands for. A member device (it holds the group key) could push the reset's key declared as a `setting`, with
  a stamp up to a year ahead, before any reset exists; the group's later resets would then be ignored. Accepted:
  members are supervisors the main device let in, in person, and can be removed. A scanner cannot: it may push
  `day` rows only.
- **A scanner's `day` rows are trusted like anyone's.** The server sees only the declared kind. A modified app on a
  scanner phone holds the group key, so it could push a `day` row for any date. That is attendance only, which a
  scanner may record anyway; remove the phone if it misbehaves.
