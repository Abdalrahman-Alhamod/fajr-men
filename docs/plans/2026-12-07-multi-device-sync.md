# Multi-device sync — implementation plan

**Goal:** Several supervisors' phones keep one mosque's attendance in sync through a free, open-source, end-to-end
encrypted server. Device control stays with the mosque's main device. Duplicate student names are never allowed
silently.

**Architecture:**

- **Server:** a Cloudflare Worker (`server/`) over D1 is a dumb mailbox. It stores opaque encrypted records per
  group and hands them out by sequence number.
- **Client:** the PWA keeps working offline exactly as today.
  - A new outbox records local changes.
  - A sync engine pushes and pulls encrypted records. Every conflict is resolved on the device by deterministic
    *join* functions.
  - A new settings tab handles setup and device management.
- **Duplicate names** become a local rule: rejected when typed, flagged when they arrive from elsewhere. A main
  device resolves them.

**Tech stack:**

- Plain ES modules, IndexedDB and Web Crypto. No new client dependency.
- Worker: plain `fetch` and `scheduled` handlers.
- Server tests: Node's `node:test` with `node:sqlite` as a D1 stand-in.
- Browser tests: the existing `tests/browser` harness.
- End-to-end: the CDP driver in `tests/e2e`.

**Spec:** [docs/specs/2026-12-07-multi-device-sync-design.md](../specs/2026-12-07-multi-device-sync-design.md).
Read it first: section numbers (§) below point into it.

## Global constraints

- **No build step.** No library loaded from the internet. Every new client file is added to `sw.js` `ASSETS`;
  `tests/sw-assets.test.js` enforces this.
- **Layering stays:** `core` ← `data` ← `ui` ← `views`. New pure logic goes in `js/core`, which has no DOM or
  IndexedDB and is node-tested.
- **Arabic only for user-visible text.** No technical words (server, token, key, encryption) on the normal path,
  per §2's UX rule. Setup is «إنشاء مزامنة للمسجد» on one phone and «انضمام بمسح الرمز» on the others.
- **No assistant or AI mentions** in code, comments, docs or commit messages.
- **Sync is opt-in.** With sync off, behaviour, data and backups are byte-for-byte what they are today, except the
  new unique-name rule (Tasks 1–2).
- **Secrets never leave the device by any other route.** The device token, data key, recovery secret and server
  URL never appear in backups, logs or `console` output.
- **Scanning never awaits the network.** No repo mutation awaits a sync call.
- **Exact values from the spec:**
  - invite: 10 minutes, one use
  - data key: AES-GCM 256, IV 96-bit
  - record key: `HMAC-SHA256(dataKey, kind + ':' + id)`, base64url
  - triggers: start, `online`, visible, 20 s after the last write, every 5 min while visible
  - pre-send staleness: 2 minutes
  - cleanup: a group that never uploaded data, after 7 days; an untouched group, after 18 months
  - at most 20 devices per group
- **Node ≥ 22** (CI runs 22.x, where `node:sqlite` needs no flag from 22.13). Server tests skip themselves with a
  clear message if `node:sqlite` is missing.
- **Version bump** to 1.2.0 in `sw.js` `VERSION`, `js/version.js` and `package.json` in the last task.

## Review focus

The five failure modes most likely to bite a real user. Each has its test in the owning task:

1. **A scan while a sync run is applying a pull.** The scan must survive, and its outbox entry must not be dropped
   by the ack for an older version of the same key (Task 7).
2. **The network drops mid-run** (phone locked, app closed, Wi-Fi gone between batches). Nothing pushed may be lost
   or pushed twice in a harmful way, and `lastSeq` must never pass rows that were not applied (Task 7).
3. **A phone clock hours off.** A phone behind must still win with its later edits once it has seen newer stamps,
   and a phone ahead must not freeze others out for long (Tasks 3 and 6).
4. **The invite QR scanned on the attendance screen.** It must not count as an invalid card, nor create a student.
   It shows «هذا رمز انضمام للمزامنة — افتحه من الإعدادات ← المزامنة» (Task 9).
5. **The server unreachable, this device removed, or the group deleted.** Scanning continues. The status says so
   in Arabic, and a removed device returns to standalone with its data intact (Tasks 7 and 9).

---

### Task 1: Unique names (core rule + repository)

**Files:**
- Create: `js/core/names.js`
- Modify: `js/data/repo.js` (`createIn`, `updateStudent`, `recordScanTx`)
- Test: `tests/names.test.js`, `tests/browser/repo.btest.js`

**Interfaces:**
- Produces:
  - `nameKey(name: string): string`. Calls `normalizeArabic` from `core/search.js`, so it shares its folding.
  - `duplicateGroups(students: Student[]): Student[][]`. Groups of 2 or more **live** students sharing a
    `nameKey`. Each group is sorted by `createdAt`, then `id`. Groups are sorted by the first member's name in
    Arabic order.
  - `DUPLICATE_NAME = 'يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي'`.

- [ ] **Step 1: Write the failing tests.**
  - `nameKey('أحمد  علي') === nameKey('احمد علي')`
  - `nameKey('فاطمة') === nameKey('فاطمه')`
  - tatweel and harakat are ignored
  - `duplicateGroups` ignores tombstones and returns groups in the stated order
  - browser: `createStudent({name:'أحمد علي'})`, then `createStudent({name:'احمد علي'})` rejects with
    `DUPLICATE_NAME`
  - `updateStudent(b, {name: a.name})` rejects
  - renaming a student to its own name with different harakat succeeds
  - `recordScan('FAJR1|<new id>|<existing name>')` still returns `created`: a duplicate from a card is allowed and
    is flagged later
- [ ] **Step 2: Run the tests.** `npm test` and `bash tests/run-browser.sh`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `createIn` and `updateStudent` reject a name whose `nameKey` matches another live student, inside the same
    transaction.
  - `createIn` takes `{allowDuplicate: true}`, used only by `recordScanTx`.
- [ ] **Step 4: Run the tests.** Expected: PASS, along with the whole existing suite.
- [ ] **Step 5: Commit.** `feat(students): reject duplicate names (Arabic-folded)`

### Task 2: Aliases, merging two students, the duplicates notice

**Files:**
- Modify: `js/data/repo.js`: new `mergeStudents`; `recordScanTx` redirects
- Create: `js/ui/sync-gate.js`
- Modify: `js/views/students.js`: duplicates notice
- Modify: `js/views/student-detail.js`: resolve actions
- Modify: `js/types.js`: `Student.aliases?: string[]`, `Student.mergedInto?: string|null`
- Modify: `js/core/backup.js`: accept the two new optional fields
- Test: `tests/browser/repo.btest.js`, `tests/browser/shell.btest.js` or a new `tests/browser/duplicates.btest.js`
  (added to `runner.html`), `tests/backup.test.js`

**Interfaces:**
- Consumes: `duplicateGroups` and `nameKey` (Task 1).
- Produces:
  - `repo.mergeStudents(aId: string, bId: string): Promise<{survivor: Student, merged: Student}>`.
    - The survivor is the earlier `createdAt`; on a tie, the smaller id.
    - The other student becomes `{deleted: true, mergedInto: survivor.id}`.
    - Its attendance moves to `survivor.id`, joining per date with `joinAttendance` from Task 3. This task
      implements a local equivalent and Task 3 replaces it.
    - Its old records become tombstones.
    - `survivor.aliases` gets the other student's id and aliases, de-duplicated and sorted.
    - The survivor's empty `parentPhone`, `birthDate`, `halaqa` and `photo` are filled from the other student.
    - `registeredOn` is the minimum of both.
    - One transaction; it updates the attendance cache.
  - `repo.resolveStudentId(id): Promise<string|null>`: follows `mergedInto` and aliases to the live student.
  - `canResolveDuplicates(): boolean`: a hook in `js/ui/sync-gate.js`. It returns `true` until Task 9 wires the
    role in.

- [ ] **Step 1: Write the failing tests.**
  - after `mergeStudents`, a scan of either id records the survivor
  - the dates both students attended become one record, keeping the earlier time
  - backup → restore keeps `aliases` and `mergedInto`
  - a merged tombstone is **not** revived by a scan; the scan is redirected
  - the students list shows «طالبان بالاسم نفسه» with a link to resolve when `duplicateGroups` is not empty
  - «مختلفان» opens the rename form, and the rename must pass Task 1's rule
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement** the repo functions, the scan redirect and the UI.
  - The notice is a compact banner at the top of the students list. Copy: «طالبان بالاسم نفسه: هل هما الشخص
    نفسه؟».
  - The resolve dialog shows both students side by side (photo, halaqa, phone, attendance count) with «دمج» and
    «مختلفان». When `canResolveDuplicates()` is false, it shows «بانتظار قرار الجهاز الرئيسي».
- [ ] **Step 4: Run the tests.** Expected: PASS, along with the full suite.
- [ ] **Step 5: Commit.** `feat(students): merge duplicates and keep both cards working`

### Task 3: Deterministic joins and the hybrid clock (pure)

**Files:**
- Create: `js/core/sync-join.js`
- Test: `tests/sync-join.test.js`

**Interfaces:**
- Produces:
  - `canonical(obj): string`: JSON with sorted keys, used for tie-breaks.
  - `pickNewer(a, b)`: the larger `updatedAt`; on a tie, the larger `canonical()`.
  - The join functions, each `(a|null, b|null) → record|null`:

    | Function | Rule |
    |---|---|
    | `joinAttendance(a, b)` | The winner by `pickNewer`. If both are live, `time` is the earliest non-empty time. |
    | `joinStudent(a, b)` | The winner by `pickNewer`. `registeredOn` is the minimum; `aliases` is the sorted union. A `mergedInto` on the winner is kept. |
    | `joinSetting(a, b)` | `{key, value, updatedAt}`; the winner by `pickNewer`. |
    | `joinPhoto(a, b)` | `{id, photoAt, dataUrl|null}`; the larger `photoAt`, then canonical. |
    | `joinReset(a, b)` | The max. |
    | `joinDay(a, b)` | `{date, entries}`; `joinAttendance` applied per `studentId`. |

  - The write-back rule: when the result differs from **both** inputs, its `updatedAt` is
    `max(a.updatedAt, b.updatedAt) + 1`. For `joinDay`, this applies per entry.
  - `nextStamp(state: {last: number}, now = Date.now()): number`: returns `max(now, state.last + 1)` and stores
    it.
  - `observeStamp(state, ts)`: `state.last = max(state.last, ts)`.

- [ ] **Step 1: Write the failing property-style tests.** Use a seeded generator of record pairs and triples. For
  every join, check:
  - `join(a, b)` deep-equals `join(b, a)`
  - `join(join(a, b), c)` deep-equals `join(a, join(b, c))`
  - `join(x, x)` equals `x`
  - `join(join(a, b), a)` equals `join(a, b)`

  Plus fixed cases:
  - 05:10 at `updatedAt` 100 and 05:12 at `updatedAt` 200 give `time: '05:10'` and `updatedAt: 201`
  - a tombstone newer than a live record wins and keeps the tombstone's fields
  - `nextStamp` with a clock behind the last seen stamp still increases
- [ ] **Step 2: Run** `node --test tests/sync-join.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** Then change `mergeStudents` (Task 2) to use `joinAttendance`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(sync): deterministic record joins and hybrid clock`

### Task 4: Encryption, join codes, proof-of-work (pure, Web Crypto)

**Files:**
- Create: `js/core/sync-crypto.js`, `js/core/sync-code.js`, `js/core/pow.js`
- Modify: `js/core/qr-payload.js`: export `isSyncCodeText(text)`, so the scan screen can recognise it
- Test: `tests/sync-crypto.test.js`, `tests/sync-code.test.js`, `tests/pow.test.js`

**Interfaces:**
- `sync-crypto.js`:
  - `newDataKey(): Uint8Array`: 32 random bytes.
  - `importKeys(raw: Uint8Array): Promise<{aes: CryptoKey, hmac: CryptoKey}>`: both non-extractable.
  - `recordKey(keys, kind: string, id: string): Promise<string>`: base64url.
  - `seal(keys, obj): Promise<string>`: base64 of `iv(12) || ciphertext`.
  - `open(keys, b64): Promise<object>`: throws `Error('decrypt')` on a bad key or tampered data.
  - `sha256Hex(text): Promise<string>`.
  - `randomSecret(bytes = 16): string`: base64url.
- `sync-code.js`. The text forms are `FAJRSYNC1|I|<b64url json>` for an invite and `FAJRSYNC1|R|<b64url json>`
  for a recovery code. The JSON is `{s: serverUrl, g: groupId, x: secret, k: b64url dataKey, e?: expiresAt}`.
  - `encodeInvite({server, group, secret, key, expiresAt}): string`
  - `encodeRecovery({server, group, secret, key}): string`
  - `parseSyncCode(text): {type: 'invite'|'recovery', server, group, secret, key: Uint8Array, expiresAt?}|null`.
    It returns null for anything malformed, a non-https server (except `http://127.0.0.1` and
    `http://localhost`), or a wrong key length.
  - `recoveryGroups(code): string`: the printable text in groups of 4 characters. Parsing ignores spaces and
    dashes.
- `pow.js`:
  - `solvePow(challenge: string, bits: number, {signal}?): Promise<string>`: the nonce.
  - `checkPow(challenge, nonce, bits): Promise<boolean>`: `SHA-256(challenge + ':' + nonce)` has `bits` leading
    zero bits.

- [ ] **Step 1: Write the failing tests.**
  - seal/open round trip
  - `open` with another key throws
  - flipping one ciphertext byte throws
  - `recordKey` is stable for the same input and differs between kinds
  - encode/parse round trip for both code types
  - `parseSyncCode('FAJR1|ABCDEF|x') === null`
  - an `http://evil` server is rejected
  - `solvePow` with 8 bits verifies, and `checkPow` rejects a wrong nonce
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** with `globalThis.crypto.subtle` only, so the same code runs in Node, the browser and the
  Worker.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(sync): record encryption, join codes and proof-of-work`

### Task 5: The server (Worker + D1)

**Files:**
- Create: `server/src/handler.js` (all logic), `server/src/index.js` (`export default {fetch, scheduled}`),
  `server/schema.sql`, `server/wrangler.toml`, `server/README.md`
- Create: `tests/server/d1-shim.js`: `prepare().bind().first()/all()/run()` and `batch()` over `node:sqlite`
- Create: `tests/server/dev-server.mjs`: the handler behind `node:http` with the shim. Used by Tasks 7–11 and the
  end-to-end tests. Usage: `node tests/server/dev-server.mjs <port>`.
- Test: `tests/server/handler.test.js`

**Interfaces:**
- `server/src/handler.js` exports `handle(request: Request, env: {DB, SECRET, POW_BITS?, NOW?}): Promise<Response>`
  and `cleanup(env): Promise<{groups: number}>`. `server/src/pow.js` is a copy of `js/core/pow.js`'s `checkPow`
  (or an import from a shared file that `wrangler` bundles; the builder's choice).
- **Schema:** exactly the tables in spec §5.4, plus:
  - `rate(k TEXT PRIMARY KEY, n INTEGER, until INTEGER)`, used for create and join only
  - `groups.bytes`, `groups.updated_at` and `groups.has_data` columns
- **Routes:** as in spec §5.4, plus `GET /v1/challenge` → `{challenge, bits}`. The challenge is
  `<ts>.<rand>.<hmac(SECRET)>` and is valid for 10 minutes.
- **Body of `POST /v1/groups`:** `{challenge, nonce, deviceName}`. It returns
  `{group, token, deviceId, recovery}`.
- **Body of `POST /v1/join`:** `{group, secret, deviceName}`.
  - With an invite secret, it returns `{token, deviceId, role: 'member'}`.
  - With the recovery secret, it returns `{token, deviceId, role: 'main', recovery: <new secret>}`, because the
    recovery secret rotates.
- **`POST /v1/recovery` (main):** issues a new recovery secret and returns it.
- **Errors:** JSON `{error: code}` with these codes:

  | Status | Code |
  |---|---|
  | 401 | `unauthorized` |
  | 403 | `removed` |
  | 403 | `forbidden` (not main) |
  | 404 | `no_group` |
  | 410 | `invite_used` / `invite_expired` |
  | 409 | `last_main` |
  | 413 | `too_large` |
  | 422 | `bad_request` |
  | 429 | `rate_limited` (with `Retry-After`) |
  | 507 | `group_full` |

- **CORS:** `Access-Control-Allow-Origin: *`, with the `Authorization` and `Content-Type` headers allowed.
  `OPTIONS` returns 204.
- **Limits** (constants at the top of `handler.js`):
  - record `data`: at most 64 KB for `photo`, 8 KB for `setting`, 4 KB for `student`, and 128 KB for `day` (a day
    with 1000 students)
  - at most 200 rows per push and 500 rows per pull page
  - at most 20 devices per group
  - at most 50 MB per group
  - 5 group creations per IP per day
  - 30 join attempts per IP per hour
- **Writes:** `devices.last_seen` is written at most once an hour.

- [ ] **Step 1: Write the failing tests.** `tests/server/handler.test.js`, against a fresh in-memory database for
  each test, with a fixed `NOW` and `POW_BITS: 4`. Every row of the error table is hit at least once, and the
  scheduled `cleanup` is called directly. Cases:
  - create with a valid proof-of-work → 200; with a bad nonce → 422
  - an invite by a member → 403 `forbidden`
  - a push of a `reset` row by a member → 403 `forbidden`; the server refuses member resets (spec §5.2)
  - an invite used twice → 410 `invite_used`
  - an invite after 10 min → 410 `invite_expired`
  - join with recovery → role `main`, and the old recovery secret stops working
  - push and pull:
    - newer `updatedAt` replaces older
    - an older or equal one is ignored, and its `accepted` count excludes it
    - pull pages are ordered by `seq` and resume from `next`
  - removing a device → its next call returns 403 `removed`
  - demoting or removing the last main → 409 `last_main`
  - the 21st join → 507 `group_full`
  - create rate limit → 429
  - `cleanup` deletes a group without data older than 7 days and an untouched group older than 18 months, and
    keeps the others
  - `DELETE /v1/groups/me` removes all of the group's rows
- [ ] **Step 2: Run** `node --test tests/server/`. Expected: FAIL.
- [ ] **Step 3: Implement** `handler.js`, `schema.sql`, `wrangler.toml` and `index.js`.
  - `wrangler.toml`: the D1 binding `DB`, a daily cron for `cleanup`, `SECRET` as a `wrangler secret`. No ids
    that would only work for one account are committed; the README says to fill in `database_id`.
  - Write `server/README.md`: deploy in 5 commands, the secrets warning and the free-plan limits.
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Also start `node tests/server/dev-server.mjs 8787` and run
  `curl -s localhost:8787/v1/challenge`; expected: a JSON challenge.
- [ ] **Step 5: Commit.** `feat(server): encrypted sync mailbox for Cloudflare Workers`

### Task 6: Local schema v2, outbox, stamps, repository hooks

**Files:**
- Modify: `js/data/db.js`: `DB_VERSION = 2`, new stores `outbox` (keyPath `key`) and `meta` (keyPath `key`)
- Modify: `js/data/repo.js`: every mutation uses `nextStamp` and queues keys; settings stamps; guards
- Modify: `js/types.js`: `SyncState`, `OutboxEntry`
- Test: `tests/browser/repo.btest.js`, a new `tests/browser/outbox.btest.js`

**Interfaces:**
- **Local keys:** `student:<id>`, `photo:<id>`, `day:<ymd>`, `setting:<name>`, `reset:`.
  - The synced setting names are the existing `FILE_KEYS` without `resetAt`, plus `mosqueLogo`.
  - `resetAt` travels as `reset:`.
- **`OutboxEntry`:** `{key, stamp}`. `stamp` is the `nextStamp` value of the last local change of that key.
- **Meta rows:**
  - `{key: 'sync', ...SyncState}`
  - `{key: 'clock', last}`
  - `{key: 'stamps', settings: {[name]: updatedAt}}`
- **`SyncState`:** `{server, group, deviceId, token, role: 'main'|'member', deviceName, dataKey: Uint8Array,
  lastSeq: number, lastPushAt, lastPullAt, lastError: string|null, sessionPulledAfter: number}`.
- **Produced by repo:**
  - `repo.getSyncState(): Promise<SyncState|null>`
  - `repo.setSyncState(patch|null)`: null removes the state and clears the outbox
  - `repo.syncEnabled(): boolean` (a cached flag)
  - `repo.listOutbox(): Promise<OutboxEntry[]>`
  - `repo.ackOutbox(entries: OutboxEntry[])`: deletes each key **only if its stored `stamp` is unchanged**
  - `repo.queueAll(): Promise<number>`: enqueues every record, for the first upload and after a merge restore
  - `repo.readForPush(key): Promise<{kind, id, updatedAt, payload}|null>`: builds the plaintext record per spec
    §5.3. A `day` is built from the attendance `date` index. A `photo` is a data URL with `photoAt`. A `setting`
    carries its stamp.
  - `repo.applyRemote(items: {kind, id, payload}[]): Promise<{changedKeys: string[]}>`.
    - One transaction over all stores.
    - Each item is joined with the local version using Task 3's joins.
    - The result is written.
    - Keys whose result differs from the incoming payload are queued.
    - A newer `reset` drops attendance created before it.
    - Settings are applied with their stamps.
    - Every incoming `updatedAt` is observed into the clock.
    - The attendance cache is updated, and `fajr:data` and `fajr:settings` are dispatched.
- **Guards:**
  - `importBackup(obj, 'replace')` throws «أوقف المزامنة أولاً» while sync is on.
  - `resetAttendance()` throws «إعادة ضبط الحضور من الجهاز الرئيسي فقط» while sync is on and the role is
    member.
  - A merge restore while synced calls `queueAll()`.
- **Photos:** students get a local `photoAt`, set by `updateStudent` when `photo` is in the patch, and by
  `createIn` when a photo is given.

- [ ] **Step 1: Write the failing tests.**
  - upgrading a v1 database with data to v2 keeps every record
  - with sync off, no mutation writes to `outbox`
  - with sync on:
    - a scan queues `day:<today>`
    - creating a student with a photo queues `student:` and `photo:`
    - `saveSettings({mosqueName})` queues `setting:mosqueName` and stamps it
    - `deleteStudent` queues the student and every `day:` it had
  - `ackOutbox` with an old stamp leaves a newer entry in place (review focus 1)
  - `applyRemote` with a day bundle carrying 05:10 joins with a local 05:12 to 05:10 and queues the key
  - `applyRemote` with a newer `reset` removes older attendance
  - the replace-restore and member-reset guards throw the exact Arabic messages
  - `exportBackup()` never contains `token`, `dataKey`, `server` or outbox data
- [ ] **Step 2: Run** `bash tests/run-browser.sh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Replace the `Date.now()` stamps in mutations with `nextStamp`.
  - Add `'outbox'` and `'meta'` to the transactions that queue.
  - Keep `endWrite` and the cache behaviour unchanged.
- [ ] **Step 4: Run** `npm test && bash tests/run-browser.sh`. Expected: PASS. Run
  `node tests/update-check.mjs <url>` too, since an update across a DB version bump must keep the data.
- [ ] **Step 5: Commit.** `feat(sync): local outbox, stamps and remote apply`

### Task 7: The sync engine

**Files:**
- Create: `js/data/sync-api.js`: thin `fetch` wrappers, one per route, which throw `SyncError {code, status}`
- Create: `js/data/sync.js`: the engine
- Create: `tests/browser/fake-sync.js`: an in-memory implementation of the Task 5 routes for browser tests. A
  `fetch` stub can fail on a chosen call.
- Test: `tests/browser/sync.btest.js`

**Interfaces:**
- Consumes: Task 6's repo sync functions, and Task 4's `importKeys`, `recordKey`, `seal` and `open`.
- Produces:
  - `startSync({fetch?, now?, visibility?}?): void`. Called once from `app.js`; it installs the triggers listed in
    the Global constraints.
  - `stopSync()`
  - `syncNow({reason}): Promise<SyncResult>`. `SyncResult` is
    `{ok, pushed, pulled, error?: 'offline'|'removed'|'no_group'|'unreachable'|'rate_limited'|'unknown'}`.
  - `syncStatus(): {state: 'off'|'idle'|'running'|'error', lastSyncAt, pending, error}`
  - `onSyncStatus(fn): () => void`
  - `needsSyncBeforeSend(): Promise<boolean>`: true if there are pending pushes or `lastPullAt` is older than 2 min.
- **Order of a run:**
  1. Push the outbox in batches of up to 200.
  2. `ackOutbox` only after the server's 200.
  3. Pull pages from `lastSeq`.
  4. `applyRemote` each page.
  5. Advance `lastSeq` **in the same transaction** as the apply, or after it commits. It never advances before.
  6. If the apply queued keys, push once more, so a run ends converged.
- **One run per origin:** use `navigator.locks.request('fajr-sync', …)` when available, else an in-tab flag plus
  `BroadcastChannel` "running" messages.
- **Backoff:** 30 s, 2 min, then 10 min (the cap). It resets on success and on a manual «مزامنة الآن».
- **Error handling:**
  - `removed` or `no_group`: `setSyncState(null)`, keep the data, report the status with `error: 'removed'`.
  - `offline`: no backoff; wait for `online`.
- **Photos:** pulled in the same pages. This is a simplification of the spec's "lazy" pull: photos are small, and pages keep runs short. The engine skips a `photo` row it cannot apply without failing the run.

- [ ] **Step 1: Write the failing tests** against `fake-sync.js` with two simulated devices: two repos in two
  IndexedDB names, run in turn.
  - Device A scans X at 05:10 and device B scans X at 05:12, offline. After both sync twice, both repos hold one
    record with time 05:10, deep-equal.
  - The same student is edited on both sides and converges to the newer edit.
  - B deletes a student while A marks them present the same day; both converge.
  - **Review focus 1:** a scan made during `applyRemote` survives, stays queued, and reaches the other device.
  - **Review focus 2:** `fetch` fails on the second push batch, then the run is retried. Nothing is lost, and the
    server holds each record once. Then the pull fails after one page: `lastSeq` equals that page's last seq.
  - **Review focus 3:** device B's clock is 3 h behind. B edits after seeing A's newer edit, and B's edit wins.
  - **Review focus 5:**
    - 403 `removed` → state off, data intact, status error `removed`
    - fetch throws `TypeError` → error `unreachable`; scanning still works
  - `needsSyncBeforeSend` is true with pending entries and false right after a successful run.
- [ ] **Step 2: Run** `bash tests/run-browser.sh`. Expected: FAIL.
- [ ] **Step 3: Implement** `sync-api.js` and `sync.js`.
- [ ] **Step 4: Run** the browser tests. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(sync): push/pull engine with triggers, lock and backoff`

### Task 8: Group lifecycle (create, join, invite, devices, recovery, leave)

**Files:**
- Modify: `js/data/sync.js`
- Test: `tests/browser/sync.btest.js`

**Interfaces:**
- Produces:
  - `createGroup({server, deviceName, onProgress}): Promise<{recoveryCode: string}>`.
    - It first refuses when local `duplicateGroups(...)` is not empty, with
      `Error('يوجد طلاب بأسماء مكررة — عالجها أولاً من قائمة الطلاب')`.
    - Then: challenge → `solvePow` → create → save the state with a new data key → `queueAll()` →
      `syncNow()`.
    - `onProgress({phase: 'prepare'|'upload', done, total})` drives the first-upload progress bar.
  - `joinWithCode(text, {deviceName}): Promise<{role}>`.
    - It parses with `parseSyncCode`; an invalid code throws «رمز غير صالح».
    - It refuses local duplicates as above.
    - Then: join → save the state → pull everything → `queueAll()`, so this phone's own data merges in →
      `syncNow()`.
    - A recovery join shows the new recovery code.
  - `createInvite(): Promise<{code: string, expiresAt: number}>` (main only)
  - `listDevices(): Promise<{id, name, role, lastSeen, me}[]>`
  - `removeDevice(id)`, `promoteDevice(id)`, `demoteDevice(id)` (main only)
  - `reissueRecovery(): Promise<string>` (main only)
  - `leaveGroup(): Promise<void>`: keeps local data
  - `deleteGroup(): Promise<void>` (main only): keeps local data
  - The server URL defaults to the constant `DEFAULT_SYNC_SERVER` in `js/data/sync.js`. Until Task 11 deploys, it
    is `''`, and the UI then asks for a URL in the advanced section.

- [ ] **Step 1: Write the failing tests** with `fake-sync.js`:
  - create → invite → join on a second repo → both converge on the first repo's data
  - joining a phone that has its own students merges both sets, and two equal names become a flagged pair
  - an expired invite → «انتهت صلاحية رمز الانضمام — اطلب رمزاً جديداً»
  - an used invite → «استُخدم هذا الرمز من قبل — اطلب رمزاً جديداً»
  - create with local duplicates throws the duplicates message
  - recovery on a third repo becomes main, and the old recovery code fails
  - removing the last main → «يجب أن يبقى جهاز رئيسي واحد على الأقل»
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(sync): create, join, invite, devices and recovery`

### Task 9: UI — the «المزامنة» tab, the status dot, invite codes on the scan screen

**Files:**
- Create: `js/views/settings-sync.js`: the tab panel, so `settings.js` (1009 lines) does not grow
- Modify: `js/ui/sync-gate.js` (from Task 2): `canResolveDuplicates()` becomes role-aware
- Create: `js/ui/sync-status.js`: the header indicator
- Modify: `js/views/settings.js`: `SETTINGS_TABS` gets `{id: 'sync', label: 'المزامنة', icon: 'sync'}`; the
  panel is mounted from `settings-sync.js`
- Modify: `js/ui/dom.js` icons (a `sync` icon), `js/app.js` (`startSync()` and the status in `#topbar-end`),
  `js/views/scan.js` (invite text)
- Modify: `css/app.css`
- Test: a new `tests/browser/sync-ui.btest.js`; the e2e `sweep` and `a11y` phases cover the new tab automatically

**Copy** (exact; the builder may adjust the layout, never the wording on the main path):

| State | Content |
|---|---|
| **Off** | Title «مزامنة أجهزة المسجد». Text «سجّلوا الحضور من أكثر من جوال، وتصبح البيانات واحدة على كل الأجهزة. تعمل دون إنترنت وتتزامن عند توفره.» Buttons «إنشاء مزامنة للمسجد» (primary) and «انضمام بمسح الرمز». Link «إدخال الرمز يدوياً». |
| **Creating** | A device-name field («اسم هذا الجهاز», placeholder «جوال أبي محمد»), then a progress bar «جارٍ رفع البيانات… ٣٠٪». Then the recovery code sheet: title «احفظ رمز الاسترداد», text «إن ضاع هذا الجوال، هذا الرمز يعيد لك التحكم في مزامنة المسجد. من يملكه يتحكم فيها — احفظه في مكان آمن.», buttons «طباعة» and «نسخ», and «تم الحفظ» to close. |
| **On** | Status line «آخر مزامنة: قبل دقيقتين» or «لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً», plus «٣ تغييرات بانتظار الرفع» when pending. Button «مزامنة الآن». |
| **On, main only** | Button «إضافة جهاز»: a dialog with a large QR, text «امسح هذا الرمز من الجوال الجديد: الإعدادات ← المزامنة ← انضمام بمسح الرمز» and a countdown «ينتهي بعد ٩:٣٢». A «الأجهزة» list (name, «رئيسي»/«مشرف», last sync) with «إزالة» (confirm: «سيتوقف هذا الجهاز عن المزامنة فوراً. بياناته على الجهاز تبقى.») and «جعله رئيسياً». |
| **Collapsed «خيارات متقدمة»** | «رمز استرداد جديد» (confirm: «سيتوقف الرمز القديم عن العمل»), «حذف مزامنة المسجد» (main), «الخروج من المزامنة», and «عنوان خادم المزامنة» (a text field, used only before create or join). |
| **Privacy note** (small text, always visible in the tab) | «تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها — ولا صاحب الخادم.» |

- **Header indicator** (`#topbar-end`, before the settings button):
  - a small dot, hidden when sync is off
  - green when synced in the last 10 min, amber when changes are pending or it is offline, red after an error
  - its accessible name is the status text
  - tapping it opens `#/settings?tab=sync`
- **Join scanner:** a modal using `startScanner(video, onText)`. A non-sync text shows «هذا ليس رمز انضمام».
- **Invite text scanned on the attendance screen** (`views/scan.js`): when `isSyncCodeText(text)`, show the banner
  «هذا رمز انضمام للمزامنة — افتحه من الإعدادات ← المزامنة». No `recordScan`, no error sound. This is review
  focus 4.
- **`sync-gate.js`:** `canResolveDuplicates()` returns true when sync is off or the role is `main`.

- [ ] **Step 1: Write the failing tests.**
  - the tab renders all four states with the exact copy above, using a stubbed sync module
  - the invite dialog shows a QR that `parseSyncCode` accepts once decoded with `vendor/jsQR`, as the e2e qr phase
    already does
  - the countdown reaches «انتهت الصلاحية» and offers «رمز جديد»
  - the status dot's colour and name follow `onSyncStatus`
  - scanning `FAJRSYNC1|I|…` on the scan view creates no student and shows the banner
  - a member sees no device actions and no reset button
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the browser tests and `ONLY=sweep,a11y node tests/e2e/verify-ui.mjs <url> <out>`. Expected:
  PASS. Check the 390 px and dark-theme screenshots of the new tab by eye.
- [ ] **Step 5: Commit.** `feat(sync): settings tab, status indicator and join scanning`

### Task 10: The pre-send check and the restore and reset guards in the UI

**Files:**
- Modify: `js/ui/share-pages.js` (`openSharePages`), `js/views/today.js`, `js/views/honor.js` and
  `js/views/reports.js` where a share starts, and `js/views/settings.js` (data tab)
- Test: `tests/browser/sync-ui.btest.js`

**Interfaces:**
- Consumes: `needsSyncBeforeSend` and `syncNow` (Task 7), and the repo guards (Task 6).
- Produces: `ensureSyncedBeforeSend(): Promise<boolean>` in `js/ui/sync-status.js`.
  - It resolves true immediately when sync is off or nothing is needed.
  - Otherwise it shows a dialog: title «لم تكتمل المزامنة», text «قد لا يتضمّن التقرير ما سجّله المشرفون
    الآخرون.», buttons «مزامنة الآن ثم الإرسال» (primary: runs `syncNow`, then continues; on failure the toast
    «تعذّرت المزامنة — يمكنك الإرسال على أي حال») and «إرسال على أي حال».
  - The pre-rendered images for the share sheet are prepared **after** this dialog, so the user's tap still counts
    as the gesture for `navigator.share`. Check this against `ui/share.js`'s pre-render flow.
- **Data tab:**
  - While synced, «استعادة — استبدال» is disabled with the hint «أوقف المزامنة أولاً».
  - The reset button is hidden for members.

- [ ] **Step 1: Write the failing tests.**
  - with pending entries, a share from the today view shows the dialog
  - «إرسال على أي حال» proceeds to the share-pages dialog
  - with sync off, there is no dialog
  - the replace button is disabled while synced
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** all suites. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(sync): check sync before sending reports`

### Task 11: End-to-end, docs, deploy kit, release

**Files:**
- Create: `tests/e2e/sync-e2e.mjs`. It starts `tests/server/dev-server.mjs` and two Chromium profiles (CDP, as
  in `verify-ui.mjs`) against the static app.
- Modify: `.github/workflows/test.yml`: a «Sync end-to-end» step
- Create: `docs/SYNC-SERVER.md`. It covers deploy and self-hosting, the free limits, the secrets warning (never
  commit tokens; use GitHub repository secrets for a CI deploy), and the threat model of spec §5.8.1 in short.
- Modify:
  - `docs/USER-GUIDE.md` (Arabic): the topics in spec §6
  - `README.md`: a short sync section and the privacy note
  - `docs/ARCHITECTURE.md`: the constraint table (optional sync server), the module map, the data model (aliases,
    `mergedInto`, `photoAt`, schema v2)
  - `docs/TESTING.md`: the new suites
  - `CHANGELOG.md`: 1.2.0
- Modify: `sw.js` (`ASSETS`, `VERSION`), `js/version.js`, `package.json` → 1.2.0

**The end-to-end scenario** (each step is a check):

1. Phone A creates the group (and sees the recovery code).
2. A adds a device. Phone B reads the invite text through the «إدخال الرمز يدوياً» path, since the camera is
   unavailable headless.
3. Both phones go offline (CDP `Network.emulateNetworkConditions`). Both scan the same student; B also scans
   another student. Both add «عمر خالد» as a new student.
4. Both go online and press «مزامنة الآن».
5. **Expected:**
   - both today views list the same names, and the arrival time is A's earlier one
   - both students lists show «طالبان بالاسم نفسه»
   - B shows «بانتظار قرار الجهاز الرئيسي»
   - A presses «دمج», and after a sync both lists show one «عمر خالد»
   - A removes B, and B's next sync shows the removed status while B's data is still present
   - the share flow on A with a pending change shows «لم تكتمل المزامنة»

- [ ] **Step 1: Write** `tests/e2e/sync-e2e.mjs`. It prints `SYNC-E2E:PASS` or `SYNC-E2E:FAIL`.
- [ ] **Step 2: Run** `node tests/e2e/sync-e2e.mjs`. Expected: PASS. Fix whatever it finds in the owning task's
  files, with a regression test there.
- [ ] **Step 3: Write the docs and bump the version.** Run `npm test` (sw-assets, version consistency).
- [ ] **Step 4: Run the full gate.** Run every suite listed in `docs/TESTING.md`: `npm test`, the browser tests,
  offline, update, `verify-ui` (all phases), firefox-print, perf, sync-e2e. Expected: all pass.
- [ ] **Step 5: Commit.** `feat(sync): end-to-end test, docs and v1.2.0`.

  Deploying the server to Cloudflare needs the owner's account (`npx wrangler login` on their machine). Then
  `DEFAULT_SYNC_SERVER` gets the deployed URL in a follow-up commit. Push only with the owner's go-ahead.
