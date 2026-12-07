# Multi-device sync — design

Status: approved · 2026-12-07

## 1. Intent

Each mosque has 3 or more supervisors. They stand at the **same door** at Fajr, each scanning cards on their own
phone. After the session, every phone must hold **the same data**, so any supervisor can send the daily report. The
data must also be **kept online**, so losing a phone loses nothing.

**Cost: zero.** Many independent mosques must be able to use the project:

- **No central authority.** The project owner does not approve or manage mosques and cannot read their data.
- **No open door.** A person at a mosque cannot create a supervisor account and add phones on their own initiative.
  Only the mosque's main device lets a phone in.

**Unique names (a new rule, also outside sync).** No two live students may have the same name.

- When two students share a name, the supervisor writes the three-part name.
- An identical three-part name is, per the owner, practically impossible, and the app must reject it anyway.
- Today the app does **not** enforce this (`createIn` in `js/data/repo.js` accepts any name).

## 2. Goals, non-goals and anti-goals

**The overriding UX rule (owner).** Sync must feel simple, smooth and fast, with no technical detail in the way. A
supervisor never sees words like server, token, key or encryption in the normal flow. Setting up is at most «إنشاء»
on one phone and «مسح رمز الانضمام» on the others. After that, sync is invisible except for a small status
indicator and the pre-send check. Advanced items (server URL, recovery code, device roles) stay out of the main
path.

**Goals**

- **Opt-in sync per mosque.** Without it, the app behaves exactly as today: offline-only, no account.
- **Automatic and manual sync.**
  - Automatic triggers: app start, coming back online, returning to the app, a debounce after each local change,
    and a periodic timer while the app is visible.
  - Manual: a «مزامنة الآن» button.
- **Not real-time.** Eventual sync is enough, measured in minutes. What matters is that after the session all
  devices converge.
- **Scanning never waits for the network.** Scanning, marking and editing stay fully offline and instant. Sync
  runs in the background.
- **Deterministic convergence.** Any two devices that have pulled the same changes hold identical data,
  whatever the order of arrival.
- **Device control is in-person only.**
  - A phone joins only by scanning a short-lived, single-use invite QR shown on a main device.
  - A main device lists the joined devices and can remove any of them.
- **End-to-end encryption.** The server stores only ciphertext. The key travels only inside the invite QR and the
  recovery code.
- **Server-independent.** The server is open source and its URL is configurable, so a mosque can self-host and
  move.
- **A pre-send check.** Before sending the daily report, warn if this device has unpushed changes or has not
  pulled since the session ended.

**Non-goals (v1)**

- Real-time presence, such as "who is scanning now".
- Per-supervisor permissions beyond *main* and *member*.
- Accounts, emails, passwords or login.
- Key rotation after a device is removed. Removal stops server access. The removed phone keeps what it already
  had locally.
- Sharing data between mosques, and any web dashboard.
- Background sync while the app is closed. iOS has no Background Sync; sync runs whenever the app is open.

**Anti-goals** (the feature fails if any of these happens, even if it otherwise works)

- An attendance record is lost or reverted because two devices touched it.
- A phone gets in without the main device being physically present.
- The project owner, or the host of the server, can read student names or parent phone numbers.
- Scanning slows down, or the app stops working without internet.
- Anything ever costs money. The free plan needs no card, so the worst case is a temporary refusal, never a bill.
- Duplicate students appear after sync.

## 3. Constraints

- **Existing app.**
  - Static PWA on GitHub Pages, no build step, plain ES modules, everything precached by `sw.js`.
  - No third-party libraries are loaded from the internet. The client must use Web Crypto and `fetch` only, with no
    SDK.
- **Minimum targets.** iOS 15.4 Safari (a PWA added to the home screen) and current browsers. Web Crypto (AES-GCM,
  HMAC, SHA-256) is available on all of them.
- **Cloudflare free plan.** Verified 2026-12 on developers.cloudflare.com:

  | Limit | Value |
  |---|---|
  | Workers requests | 100,000 per day per account, reset at 00:00 UTC; above it, Error 1027 |
  | D1 rows read | 5M per day |
  | D1 rows written | 100k per day |
  | D1 storage | 500 MB per database, 5 GB and 10 databases per account |
  | D1 Time Travel | 7 days |

  No card is needed. Over-limit requests fail and are never billed.
- **The data model is already merge-friendly.** It is described in `docs/ARCHITECTURE.md`.
  - Attendance ids are deterministic (`studentId_date`).
  - Every record carries `updatedAt` and `deviceId`.
  - Deletes are tombstones.
  - `core/merge.js` merges by newest `updatedAt`, earliest `registeredOn` and `resetAt`.
  - The exception is `resetAttendance`: it clears the store (a hard delete) and stamps `settings.resetAt`.
- **Repo hygiene.** No assistant or AI mentions in code, docs or commits. Every user-visible string is in Arabic.

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. A small open-source Cloudflare Worker + D1**, deployed once by the project owner, with end-to-end encryption, in-person QR invites and a configurable URL | One hosted piece, but it is a dumb mailbox: no authority, cannot read the data, and is replaceable by self-hosting. Free limits are enough for hundreds of mosques. | **Chosen** |
| B. Each mosque stores in the main supervisor's Google Drive | No server, but every supervisor needs a Google account. Tokens expire about every hour, so automatic sync is unreliable, especially on iPhone. Setup is hard for supervisors, and the OAuth client is registered centrally anyway. | Rejected |
| C. Peer-to-peer between phones (WebRTC, local) | Data is not kept online, phones must be connected together, and a signalling server is needed anyway. | Rejected |
| D. Firebase or Supabase | One shared project is A with a heavy SDK. A project per mosque is too technical. Supabase free pauses after a week without use. | Rejected |

## 5. Decided design

### 5.1 Roles and trust: the "sync group" of one mosque

- **Creating the group.** «إنشاء مزامنة للمسجد», on any device, creates a group, and that device becomes **main**.
  - No approval from anyone.
  - Creation is rate-limited per IP to stop abuse.
- **Joining.**
  1. A main device shows an **invite QR**. It is valid for **10 minutes** and **one join**, and carries:
     - the server URL
     - the group id
     - a 128-bit invite secret
     - the group's 256-bit data key
  2. The new phone scans it with the app's camera, then sends the invite secret and a device name, e.g. «جوال أبي
     محمد».
  3. The server returns a device token, and the device is now a **member**.
  4. The invite is burned.
- **Main device powers.**
  - List the devices (name, role, joined, last sync).
  - Remove a device: the server rejects its token from then on.
  - Promote a member to main.
  - Create invites.
  - Reset attendance while synced.
  - Leave or delete the group.
  - A group must keep at least one main device.
- **Members** can do everything the app does today (scan, edit students, edit settings that sync). They cannot do
  the main-only actions above.
- **Recovery code.**
  - Shown once at creation, as a printable page and as text. No device stores the recovery secret. «عرض رمز
    الاسترداد» on a main device **issues a new code**, and the old one stops working; the UI says so.
  - It holds the group id, a recovery secret and the data key.
  - Entering it on any phone joins that phone as **main**. This covers a lost main phone.
  - Using it rotates the recovery secret: the server swaps the stored hash and the new code is shown.
  - The UI says plainly that whoever holds the code controls the group.
- **Device token.**
  - 256-bit random, sent as `Authorization: Bearer`.
  - The server stores only `SHA-256(token)`.
  - Kept in device-local settings. It **never** goes into backups. The data key and the server URL are also never
    in backups.

### 5.2 Encryption

- The data key is 32 random bytes, generated on the creating device.
- Every synced record is serialised as JSON, then encrypted with a random 96-bit IV. The server stores `iv ||
  ciphertext`.
- The AES and HMAC keys are derived from the data key with HKDF-SHA256, an empty salt and info `'fajr-sync aes'`
  / `'fajr-sync hmac'`. These labels are part of the format and must never change.
- The record key the server sees is `HMAC-SHA256(hmacKey, kind + ':' + id)`, base64url. This hides student ids and
  dates.
- **Plaintext metadata the server sees:** group id, the opaque record key, `kind`, `updatedAt` (epoch ms) and the
  byte size. This is accepted. `updatedAt` lets the server keep only the newest version of a record. `kind` lets it
  defer photos, cap sizes per kind and refuse a reset from a member; it reveals only rough counts.

### 5.3 What syncs

| Kind | Record | Conflict rule |
|---|---|---|
| `student` | Student without `photo`, plus `photoRev` | Newest `updatedAt` wins. The earliest `registeredOn` is kept (as in the existing merge). The name rule is §5.5. |
| `photo` | `{id, rev, dataUrl}`, one per student, synced separately (large) | Newest wins. Pulled lazily; a missing photo shows the avatar. |
| `day` | **One bundle per date**: every attendance record of that day, `{date, entries: {studentId: Attendance}}` (entries sent without the `id`, `date` and `studentId` they imply) | Joined **per entry**: newest `updatedAt` wins. **New:** if both versions of an entry are live, keep the **earliest non-empty `time`**, so a student scanned at the door by two phones keeps the real arrival time. |
| `setting` | One record per synced settings key: the existing `FILE_KEYS` plus `mosqueLogo`, with per-key `updatedAt` | Newest wins per key. Needs per-key timestamps (`settingsStamps`) stored locally. |
| `reset` | The `resetAt` value | Max wins. A device receiving a newer `resetAt` drops attendance with `createdAt < resetAt`, as the existing merge rule does. |

`LOCAL_KEYS` (theme, sound, card layout, share options and the rest) never sync.

**As built (v1.2.0).**

- `photoRev` became **`photoAt`**: a local field on the student, the epoch-ms (hybrid-clock) stamp of the last photo
  change. It is not part of the `student` record; the `photo` record carries it as `{id, photoAt, dataUrl}` with
  `updatedAt = photoAt`. A photo stored before v1.2.0 (no `photoAt`) takes the student's `updatedAt`. Backups export
  it with the student.
- The `day` payload is **compact**: `{date, entries: {studentId: Attendance}}` with each entry sent without `id`,
  `date` and `studentId` (rebuilt from the key and the day on apply), so a day of 300 students stays far below the
  server's 512 KB cap.
- **`registeredOn` follows the winning version** (newest `updatedAt`), instead of the earliest of both: a user who
  moves a registration date later is not undone by an older copy. (A backup merge still keeps the earlier one.)
- **Card stubs never win.** A card scanned on a phone that does not have the student yet creates a student from the
  card's id and name with `fromCard: true` (cleared by any edit but a photo, by delete and by «دمج»; an optional
  boolean in backups, which 1.1.x ignores). In the student join a stub never wins over a real version, whatever the
  stamps: a live real version is kept as is (the stub's empty phone, halaqa and birth date never reach the other
  phones), a deleted one comes back to life registered on the stub's day (as a card scan revives it locally), a
  merged one stays merged and the scan moves to its survivor. The result is stamped `max + 1`. The join stays
  commutative and idempotent. A stub that beat a real version on stamps would be harmful: pushed with a fresh stamp
  it would replace the server's newest real row, and a lagging phone still holding an older real version would
  write that one back above another phone's newer edit. So a stub is stamped **`STUB_STAMP` (1)**, below every real
  version: the server (newer strictly wins) refuses it whenever the group has the student, and the stub's phone
  then pulls the real record and the join repairs it. Its `createdAt` stays the real time; any edit stamps normally
  and clears the mark.
- **Reset rule while synced:** a reset drops attendance created before `resetAt` **and dated on or before the
  reset's local day**, so a later day's scan from a phone whose clock is behind survives. A merge restore on a synced
  phone uses the same rule (`mergeData` with `resetRule: resetDrops`). On the reset day itself
  only `createdAt` decides: the guide says to reset outside a session.
- **Pulled rows are validated** with the backup record rules (`isStudentRecord`, `isAttendanceRecord`); malformed
  students or day entries are skipped.
- **Setting cap 512 KB** (not 8 KB): the `mosqueLogo` setting is a ≤ 512 px PNG as a data URL, sealed about 1.8 × the
  PNG. The too-large notice is generic: «بعض البيانات كبيرة جداً ولم تُرفع».
- **Invite expiry** is checked by the server only; the joining phone's clock does not decide.
- **Role learning:** the device list is asked for on the first run after start, on manual runs, every 6th run and
  right after a push refused as `forbidden` (not on every run).
- **Fresh reports:** open views (today, honor, reports, students) redraw when a pull changes data, and with sync on
  every share or export reloads students and attendance before it builds, whether or not «لم تكتمل المزامنة» was
  asked (a background pull can land between drawing the view and sending).
- **Endings:** a deleted group (404 `no_group`) shows «حُذفت مزامنة هذا المسجد» rather than the removal notice. A
  leave or delete with this phone offline says «اتصل بالإنترنت ثم حاول» (no local-leave offer); the local-leave offer
  warns a main that knows of no other main that the group stays without one (recovery code needed). The device list
  shows «آخر ظهور» (the server notes `last_seen` hourly).
- **Accepted limitation:** a member holds the group key, so it can compute the reset's record key and push it
  declared as kind `setting` (the server checks only the declared kind), with a stamp up to a year ahead, before any
  reset exists; later resets of the group are then ignored. Members are let in in person by a main and can be
  removed.

**Why day bundles.** The free limit that binds first is D1's 100k *rows written* per day, shared by the whole
account. One row per attendance record would cost hundreds of writes per mosque per day, and the first upload of a
year of history (about 100k records) would exceed the whole account's daily budget. With one row per date, a day
costs a few dozen writes per mosque and a year of history is about 365 rows. The conflict unit inside a bundle is
still the single attendance entry.

**How joined results converge.** Every rule above is a deterministic *join*: commutative, associative and
idempotent. The server keeps only the newest version of a key, so a join result must be written back:

- After a pull, a device joins the incoming version with its local one. If the result differs from the incoming
  version, the key goes into the outbox and is pushed with `updatedAt = max(local, incoming) + 1`.
- `join(x, x) = x`, and joining the result with either input returns the result, so the write-back stops after one
  round.
- Ties on `updatedAt` are broken on the client, deterministically, on the plaintext (canonical JSON). The server
  cannot see plaintext and keeps the stored row on a tie; the clients converge through the join anyway.
- **Clocks.** `updatedAt = max(Date.now(), largest updatedAt seen + 1)`, a hybrid clock, so a phone with a slow
  clock cannot lose its edits forever.

### 5.4 Protocol (HTTPS JSON, versioned `/v1`)

| Endpoint | Use |
|---|---|
| `POST /v1/groups` | Create a group. Returns the group id, a main device token and a recovery secret. |
| `POST /v1/invites` (main) | Create an invite. Returns the invite secret and its expiry. |
| `POST /v1/join` | Join with the invite secret or the recovery secret, plus a device name. Returns a device token and the role. |
| `GET /v1/devices` | List devices. Main sees all with actions; members see the list read-only. |
| `PATCH` / `DELETE /v1/devices/:id` (main) | Promote or remove a device. |
| `DELETE /v1/devices/me` | Leave the group. |
| `DELETE /v1/groups/me` (main) | Delete the group and all its records. |
| `POST /v1/push` | Body `[{key, kind, updatedAt, data}]`, at most N per batch. The server upserts a record only if the incoming `updatedAt` is greater than the stored one (ties keep the stored row; see §5.3). Every accepted row gets a new per-group monotonic `seq`. Returns the accepted count and the current `seq`. |
| `GET /v1/pull?since=<seq>&limit=` | Rows with `seq > since`, ordered, paginated. Returns `{rows, next, done}`. Photos are pulled the same way but can be deferred by kind. |

- **Server storage (D1).**
  - `groups(id, recovery_hash, created_at, seq)`
  - `devices(id, group_id, token_hash, name, role, joined_at, last_seen, removed)`
  - `invites(hash, group_id, expires_at, used)`
  - `records(group_id, key, kind, updated_at, seq, data)` with primary key `(group_id, key)` and an index on
    `(group_id, seq)`
- **Server-side limits.**
  - Maximum record size, e.g. 64 KB for photos and 8 KB for the rest. (As built: photo 64 KB, day 512 KB, setting
    512 KB for the logo, student 4 KB, reset 1 KB.)
  - Maximum records per group.
  - Rate limits on creating groups and on joining.
  - Every request requires a non-removed device token, except create and join.
- **CORS.** Any origin is allowed. Tokens are bearer tokens and no cookies are used, so this is safe and lets
  self-hosted copies of the app work.

### 5.5 Unique names

- **Normalised name.** Trim, collapse whitespace, remove tatweel and harakat, `أإآ→ا`, `ة→ه`, `ى→ي`. Reuse the
  folding in `core/search.js`.
- **Locally, always, whether or not sync is on.** Creating or renaming a student to a normalised name already used
  by another live student is rejected with «يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي».
- **Where duplicates can still appear.** The local rule cannot catch two cases:
  - two phones, offline, each registering a student with the same name;
  - a card printed on another device, for a student unknown here, whose name equals a local student's name.

  In both cases the app **never merges on its own** (the owner's decision). Both students stay live and their
  attendance is counted separately, so nothing is lost. The pair is flagged as **«طالبان بالاسم نفسه»**.
- **Who resolves a flagged pair.** A main device shows the flag as a notice, and in the students list:
  «طالبان بالاسم نفسه: هل هما الشخص نفسه؟». It offers two actions:
  - **«دمج»** (the same person).
    - **Survivor:** the earlier `createdAt`; on a tie, the smaller id.
    - **The other student** becomes a tombstone with `mergedInto: survivorId`.
    - **Its attendance** moves to the survivor: the union per date, keeping the earliest time.
    - **Its id** goes into the survivor's `aliases`, so both printed cards keep working. A scan of an alias id
      records the survivor.
    - **Fields:** the survivor keeps its fields; its empty fields are filled from the other student (phone, birth
      date, halaqa, photo). The earliest `registeredOn` is kept.
  - **«مختلفان»** (two different students). The supervisor must enter a new name for one of them, normally the
    three-part name. The new name must pass the uniqueness rule.

  Either action is an ordinary edit, so it syncs like any other change. Members see the flag as a non-blocking
  note: «بانتظار قرار الجهاز الرئيسي». The flag itself is derived, not stored: any device computes it from the
  live students, so it disappears everywhere once the pair is resolved.
- **Existing duplicates before enabling sync.** Creating or joining a group first lists live duplicate names on the
  device and requires resolving them, by renaming or merging, before sync starts.

### 5.6 Client sync engine (`js/data/sync.js`, with pure parts in `js/core/sync-*.js`)

- **Outbox.** A new local store records the key of every record changed by *this* device, hooked into the existing
  `endWrite(written)` path in `repo.js`. A record arriving from a pull is queued only when the local join changed
  it (§5.3).
- **First upload.** Turning sync on (creating a group) uploads the whole history as student, photo, day and
  setting records.
- **Order of a run:**
  1. Push the outbox in batches.
  2. Pull since `lastSeq`.
  3. Decrypt.
  4. Merge into IndexedDB using the existing merge rules plus §5.3 and §5.5.
  5. Refresh the open view.
- **One run at a time.** Use a Web Lock where available, otherwise a `BroadcastChannel` or localStorage flag across
  tabs.
- **Failures.** Exponential backoff. An offline device just waits for `online`.
- **Triggers:**
  - app start
  - `online`
  - `visibilitychange` to visible
  - 20 s after the last local write
  - every 5 min while visible
  - «مزامنة الآن»
- **Status shown to the user.**
  - Last successful sync time, in Arabic relative time.
  - Pending changes count.
  - Errors in plain Arabic, such as «لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً» and «أُزيل هذا الجهاز من
    مزامنة المسجد».
  - A small status dot in the header.
- **Removed device.** When the server returns 401 or 403 with `removed`, sync stops and the device returns to
  standalone mode. Its local data is kept.

### 5.7 Interaction with existing features

- **Pre-send check.** Before sharing the daily report (`views/today.js`) or a report, warn if there are pending
  pushes or if the last pull is older than about 2 minutes. The dialog offers «مزامنة الآن ثم الإرسال» and
  «إرسال على أي حال».
- **Backup restore while synced.**
  - *Merge* restore is allowed. Its result is queued for push.
  - *Replace* restore is disabled while synced, because it would push mass tombstones. Its message is «أوقف
    المزامنة أولاً».
- **Reset attendance while synced.** Main only. It propagates through `resetAt`.
- **New settings tab «المزامنة»,** next to the four existing tabs (built as the fifth tab):
  - **Not set up:** create a group; join by scanning or by entering a code.
  - **Set up:** the status, «مزامنة الآن», this device's name and role.
  - **Main only:** «إضافة جهاز» (shows the invite QR with a countdown), the device list with remove and promote,
    show recovery code (built as «رمز استرداد جديد», which issues a new code as §5.1 describes), delete group.
  - **Everyone:** leave group.
  - Advanced, collapsed: the server URL.

### 5.8 Server project

- Lives in `server/` in this repo: Worker source, schema SQL, `wrangler.toml` template and `README` with deploy
  steps.
- The project owner deploys it once with a free Cloudflare account and `npx wrangler deploy`.
- Its URL becomes the default in the app, in one constant.
- `docs/SYNC-SERVER.md` explains self-hosting for a mosque that wants independence.

### 5.8.1 A public server: threat model and abuse limits

The owner will run one server and publish its URL in the public GitHub repo. This is fine as long as the following
hold:

- **The URL is not a secret.** It sits in the app's public JavaScript anyway. Security comes from device tokens,
  single-use invites and end-to-end encryption, never from hiding the URL.
- **Nothing secret is committed.** The Cloudflare API token and account credentials are never committed. A deploy
  through GitHub Actions takes them from repository secrets. `wrangler.toml` holds only non-secret ids.
- **Quota exhaustion is the real risk.** Anyone can call the server, and the free limits are per account, so a
  spammer could use up the day's quota and pause sync for every mosque until 00:00 UTC. This never costs money and
  never stops scanning, but it must be made hard:
  - **Group creation** needs a small proof-of-work: the client solves a hash puzzle, a few seconds on a phone.
    There is no third-party captcha, so the app keeps loading nothing from the internet. Creation is also
    rate-limited per IP, e.g. a few groups per day.
  - **Join attempts** are rate-limited per IP and per group. Invite secrets are 128-bit, so guessing is hopeless.
  - **Every authenticated route is rate-limited per device.** A device token over its budget gets 429 and backs off.
  - **Quotas per group:** a maximum number of devices (e.g. 20), records and total bytes.
  - **Cleanup:** a group that never uploaded data is deleted after 7 days. A group untouched for 18 months is
    deleted, which covers long holidays.
  - **Cloudflare's free DDoS protection** sits in front of the Worker by default.
- **If the server is breached, or its operator is curious,** student names and parent phones stay unreadable.
  Visible: group ids, record counts and kinds, timestamps, sizes, and the IP addresses in the platform's logs.
- **The single point of failure is the operator's account.** If it is suspended or abandoned, sync stops but no
  mosque loses data: every phone holds a full copy, and a mosque can point the app at another server. The app
  shows «تعذّر الوصول إلى خادم المزامنة» and keeps working.
- **A short privacy note** in the repo and in the sync tab says what the server stores (encrypted data only) and
  who runs it.

### 5.9 Scale path (documented, not built)

- **One D1 database (500 MB):** about 100 mosques with photos (200 students × about 25 KB), far more without
  photos.
- **Next steps, in order:**
  1. Shard groups across up to 10 free databases, by group id.
  2. Move photos to R2 (needs a card on file, still free in its tier).
  3. The $5/month Workers plan.
- **Write budget, the binding limit.** About 3 devices × about 30 runs a day, most pushing one or two rows.
  `devices.last_seen` is written at most once an hour per device. Target: about 100–300 row writes per mosque per
  day, so several hundred mosques per account. The first upload is about 365 day rows per year of history.
- **Request budget.** About 3 devices × (12 periodic + about 20 change-driven) runs a day ≈ 100–200 requests per
  mosque per day. That gives about 500 mosques within 100k per day; the periodic interval can be lengthened.

## 6. Left to the builder

- Exact batch sizes, record size caps, rate-limit numbers and backoff curve.
- The local outbox and sync-state store design. This includes a DB schema bump (`DB_VERSION` 2) and its migration.
- Worker framework details: plain `fetch` handler versus a tiny router. Handler tests run under Node with
  `node:sqlite` as a D1 stand-in, or Miniflare.
- The exact invite QR payload format. It must be versioned, e.g. `FAJRSYNC1|…`, and must never be parsed as a
  student card.
- How the device list and the invite countdown look, within the existing settings design language.
- The test plan:
  - unit tests for the joins (in both orders), name folding, alias redirect, a crypto round trip, duplicate-name
    flagging and the «دمج» / «مختلفان» actions
  - Worker handler tests
  - an end-to-end test with two browser contexts against a local Worker
- Docs:
  - **USER-GUIDE (Arabic), written for supervisors:** how to start sync and add a phone, what «الجهاز الرئيسي»
    means, keeping the recovery code safe, what happens without internet, the pre-send warning, resolving
    «طالبان بالاسم نفسه», removing a lost phone, and the privacy note (the server stores encrypted data only and
    cannot read names or phone numbers).
  - **README:** a short section on sync and the privacy note.
  - **ARCHITECTURE:** the constraint table changes from "no server" to "optional sync server".
  - **CHANGELOG.**
  - **`server/README.md` and `docs/SYNC-SERVER.md`:** deploying and self-hosting, with the secrets warning.

## 7. Follow-up (separate project, after sync ships)

The owner asked for a review of the whole app's UX once sync is available. Many options were added recently
(settings tabs, card back, share options), so the redesign should simplify and re-order the existing flows around
the daily path: scan, then send. It gets its own brainstorm and design; it is out of scope here.
