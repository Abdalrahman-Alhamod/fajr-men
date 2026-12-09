<div dir="rtl">

**ملخّص:** هذا خادم المزامنة بين أجهزة المسجد الواحد: صندوق بريد مشفَّر يعمل على حساب Cloudflare مجاني (Worker + قاعدة
D1). لا يرى الخادم أسماء الطلاب ولا أرقام الأهالي، بل بيانات مشفّرة فقط. يُنشر مرة واحدة بالأوامر أدناه، ولا يُرفع أي سرّ
إلى المستودع.

</div>

# Sync server (Cloudflare Worker + D1)

An end-to-end encrypted mailbox for multi-device sync. Devices push encrypted records (`{key, kind, updatedAt,
data}`); the server keeps the newest version of each key and hands out changes by a per-group sequence number. It
never sees plaintext. Design: [`docs/specs/2026-12-07-multi-device-sync-design.md`](../docs/specs/2026-12-07-multi-device-sync-design.md)
§5.4 and §5.8.

| File | What |
|---|---|
| `src/handler.js` | All routes, limits and the daily cleanup |
| `src/index.js` | Worker entry (`fetch` + `scheduled`) |
| `schema.sql` | D1 tables |
| `wrangler.toml` | Worker config (no secrets, no account ids) |

The handler imports `js/core/pow.js` and `js/core/sync-crypto.js` from the app, and `wrangler` bundles them, so
deploy from a full checkout of this repository.

## Deploy

You need a free Cloudflare account and Node 22+. Run from this `server/` folder (`npx wrangler` works the same as a
global install with `npm i -g wrangler`):

```sh
npx wrangler login
npx wrangler d1 create fajr-sync
#   → copy the printed database_id into wrangler.toml (replace REPLACE_WITH_YOUR_D1_ID)
npx wrangler d1 execute fajr-sync --remote --file=schema.sql
npx wrangler secret put SECRET        # paste a long random string, e.g. from: openssl rand -hex 32
npx wrangler deploy
```

`wrangler deploy` prints the Worker URL (`https://fajr-sync.<you>.workers.dev`). Check it with
`curl https://fajr-sync.<you>.workers.dev/v1/challenge`; it answers with a JSON challenge.

The daily cron (`17 3 * * *`, UTC) deletes groups that never uploaded data within 7 days and groups untouched for
about 18 months, plus expired invites and old rate-limit rows.

## Migrations

Fresh installs use `schema.sql` only (it already has every table). An existing database needs each migration it has
not had yet, in order, run once BEFORE deploying the Worker that uses it: `migrations/0002_roles.sql` (app 1.5.0),
then `migrations/0003_parent.sql` (app 1.6.0).
First make sure your **local** `wrangler.toml` has your real `database_id` (the committed file has the placeholder
`REPLACE_WITH_YOUR_D1_ID`; `npx wrangler d1 list` shows the id). The order for the device roles release (app 1.5.0),
from this `server/` folder:

```sh
npx wrangler d1 execute fajr-sync --remote --file=migrations/0002_roles.sql   # 1. the database
npx wrangler deploy                                                           # 2. the Worker
#   3. then publish the app (1.5.0)
```

It adds `invites.role` (the role an invite gives) and `devices.caps` (what each app says it understands; a device is
made a scanner only once its app has sent `caps=roles`, i.e. it runs v1.5 or later). It is not idempotent:
running it twice fails on the duplicate column.

Why this order: the new Worker reads and writes the new columns, so it fails against an unmigrated database. The
1.5.0 app is safe against an old Worker: the old Worker ignores `caps` and syncs as before. It cannot make a scanner,
though: it ignores an invite's `role` (and does not echo it) and refuses `role: 'scanner'` in a PATCH, so the app
refuses a scanner invite or «جعله ماسحاً» with «حدّث خادم المزامنة أولاً» until the Worker is updated. Old apps keep
working with the new Worker (an invite without a role is a member invite; no `caps` means no capabilities).

### 0003: the parent page (app 1.6.0)

Again, your real `database_id` in your **local** `wrangler.toml` first. Then, from this `server/` folder:

```sh
npx wrangler d1 execute fajr-sync --remote --file=migrations/0003_parent.sql   # 1. the database
npx wrangler deploy                                                            # 2. the Worker
#   3. then publish the app (1.6.0)
```

It creates the `parent` table (`pid`, `group_id`, `data`, `updated_at`, `tag`) and its `group_id` index. It uses
`IF NOT EXISTS`, so running it twice is harmless. Why this order: the new Worker deletes a group's `parent` rows
along with the group (on `DELETE /v1/groups/me` and in the daily cleanup), so those fail against a database without
the table. The 1.6.0 app is safe against an older Worker: everything syncs as before, and only its parent uploads fail
(the old Worker's CORS preflight does not allow `PUT`, so the browser reports it unreachable), quietly, retried every
30 minutes; parents see «لم تُنشر بيانات بعد» until the Worker is updated.

## Secrets: read this before you push

- **Never commit** the Cloudflare API token, account credentials or the value of `SECRET`. `SECRET` lives only in
  Cloudflare (`wrangler secret put`). Deploys from GitHub Actions take credentials from repository secrets.
- Your own `database_id` is not a secret, but keep the committed `wrangler.toml` generic
  (`REPLACE_WITH_YOUR_D1_ID`) so forks do not deploy against your database.
- The Worker URL is **not** a secret: it ships in the app's public JavaScript. Security comes from device tokens,
  single-use invites and end-to-end encryption.
- Changing `SECRET` only invalidates challenges issued in the last 10 minutes; nothing else depends on it.

## Free-plan limits

Cloudflare's free limits are per account. Check the current numbers in the Cloudflare docs; at the time of writing:

| Resource | Free limit | What it means here |
|---|---|---|
| Worker requests | 100,000 / day | about 100–200 requests per mosque per day → several hundred mosques |
| Worker CPU time | 10 ms / request | waiting on D1 does not count; parsing JSON does, which is why push bodies are capped at 3 MB and pull pages at about 2 MB of data |
| D1 rows written | 100,000 / day | the binding limit; one row per record, one counter update per push batch; capped per device (5,000 rows / hour) |
| D1 rows read | 5 million / day | pulls read only rows newer than the device's last seq |
| D1 queries | 50 per Worker invocation | a 200-row push uses about 18 (multi-row upserts) |
| D1 database size | 500 MB per database | about 100 mosques with photos, far more without |
| Cron triggers | 5 per account | this Worker uses 1 |

Going over a daily limit pauses sync until 00:00 UTC. It never costs money and never stops scanning. The scale path
(sharding across databases, photos in R2, the paid plan) is in §5.9 of the design.

## Server-side limits

Constants at the top of `src/handler.js`:

| Limit | Value |
|---|---|
| Record `data` | photo 64 KB, day 512 KB, setting 512 KB (the mosque logo), student 4 KB, reset 1 KB |
| Rows per push / per pull page | 200 / 500 |
| Push body / pull page data | 3 MB / about 2 MB (a page always holds at least one row) |
| Records per group | 20,000 |
| Devices per group | 20 |
| Bytes per group | 50 MB |
| Group creation | proof-of-work (`POW_BITS`, default 18) on a single-use challenge + 5 per IP per day |
| Join attempts | 30 per IP per hour; 60 wrong secrets per group per hour (valid secrets are never blocked) |
| Rows written per device | 5,000 per hour, in memory per Worker instance (best effort) |
| Requests per device | 300 per 10 minutes, counted in memory per Worker instance (best effort, no D1 writes) |
| Parent snapshots | 100 per `PUT`, 20,000 base64url chars each; public `GET` 60 per minute per IP (in memory, best effort) |

Per-IP counters use the full IPv4 address and the /64 prefix of an IPv6 address.

## API (`/v1`)

All bodies are JSON. Errors are `{error: code}`. Authenticated routes take `Authorization: Bearer <device token>`.
CORS allows any origin and the headers `Authorization` and `Content-Type` (`Retry-After` is exposed).

Clients say what they understand: the query parameter `caps=roles` on every authenticated request and
`caps: ['roles']` in the join body (v1.5 and later). A query parameter, not a custom header, so a newer app still
passes the CORS preflight of an older Worker. The server stores it per device (`devices.caps`) and never makes a device without
`roles` a scanner: that join or role change answers 409 `update_required` (an invite is not used up by it).

| Route | Body / query | Answer |
|---|---|---|
| `GET /v1/challenge` | | `{challenge, bits}` (valid 10 min, creates one group) |
| `POST /v1/groups` | `{challenge, nonce, deviceName}` | `{group, token, deviceId, recovery}` |
| `POST /v1/join` | `{group, secret, deviceName, caps?}` | `{token, deviceId, role}` with the invite's role (`'member'` or `'scanner'`), or with the recovery secret `{token, deviceId, role: 'main', recovery}` (rotated) |
| `POST /v1/invites` (main) | `{role?: 'member'\|'scanner'}` (default `member`; no body is a member invite) | `{secret, expiresAt, role}` (10 min, one join; `role`: the role it gives) |
| `POST /v1/recovery` (main) | | `{recovery}`; the old one stops working |
| `GET /v1/devices` | | `{devices: [{id, name, role, joinedAt, lastSeen, me}]}` |
| `PATCH /v1/devices/:id` (main) | `{role: 'main'\|'member'\|'scanner'}` | `{ok: true}`; 409 `last_main` when it would leave no main, 409 `update_required` for `scanner` on an app without `roles` |
| `DELETE /v1/devices/:id` (main), `DELETE /v1/devices/me` | | `{ok: true}` |
| `DELETE /v1/groups/me` (main) | | `{ok: true}` |
| `POST /v1/push` | `[{key, kind, updatedAt, data}]` | `{accepted, seq}` |
| `GET /v1/pull?since=<seq>&limit=<n>` | | `{rows: [{key, kind, updatedAt, data, seq}], next, done, role}` (`role`: the caller's current role) |
| `PUT /v1/parent` | `{items: [{pid, data, updatedAt}]}` (≤ 100 items; `pid` 22 base64url chars; `data` ≤ 20,000 base64url chars) | `{accepted, refused}` (`refused`: the pids owned by another group, not written) |
| `GET /v1/parent/:pid` (**no auth**) | | `{data, updatedAt}`, or 404 `not_found`; 60 per minute per IP |

Push stores a row only when its `updatedAt` is strictly greater than the stored one (ties keep the stored row).
Duplicate keys in one batch keep the newest. A key never changes kind: a row whose kind differs from the stored
one is not accepted. `data` must be standard base64, and `updatedAt` at most a year ahead of the server clock.
Clients must split pushes by bytes too (3 MB per body). A pull page ends after about 2 MB of data even when fewer
than `limit` rows are returned; follow `next` until `done`. A batch containing a `reset` row from a device that is not
main is refused whole with 403 `forbidden`. A scanner may push `day` rows only: a batch from a scanner with any other
kind is refused whole with 403 `forbidden_kind`.

Parent snapshots (v1.6): `PUT /v1/parent` takes `{items: [{pid, data, tag}]}`, stamps each write with the server's
own time (a client clock is never trusted), writes nothing for an item whose `tag` (a keyed digest of the content)
equals the stored one, and never writes over another group's `pid` (it is listed in `refused`, and retrying gets the
same answer). A group that never pushed data is refused (409 `no_data`); a group holds at most 5000 snapshots (507
`group_full` past it). Any role may call it; the app publishes from every supervisor's device («رئيسي» and «مشرف»,
never a «ماسح»), at most every 30 minutes, and only the snapshots that changed: the same content from several
devices costs one write. The rows count against the device's hourly write budget. `GET /v1/parent/:pid` needs no token (the parent's
phone has none); the answer is ciphertext only the card's QR can open, sent with `Cache-Control: no-store`. Its
per-IP limit is kept in memory per Worker instance, so a read never costs a D1 write. Deleting a group deletes its
`parent` rows; nothing else does, so a deleted student's page keeps its last snapshot until the group is deleted (no
revocation; accepted).

Roles: `main` (everything, plus invites, recovery, the device list and role changes), `member` («مشرف»: pushes
`student`, `photo`, `day`, `setting`) and `scanner` («ماسح»: pushes `day` only).

| Status | Code |
|---|---|
| 401 | `unauthorized` (missing/unknown token, wrong join secret) |
| 403 | `removed`, `forbidden` (not main), `forbidden_kind` (a scanner pushed a kind other than `day`) |
| 404 | `no_group` (unknown group, or the group was deleted), `not_found` (unknown route, or no snapshot for that `pid`) |
| 409 | `last_main`, `update_required` (the device's app must be updated before it can be a scanner) |
| 410 | `invite_used`, `invite_expired` |
| 413 | `too_large` |
| 422 | `bad_request` |
| 429 | `rate_limited` (with `Retry-After`) |
| 507 | `group_full` (20 devices, 50 MB or 20,000 records; recovery joins ignore the device cap) |

## Local development

`node tests/server/dev-server.mjs 8787` runs the same handler behind `node:http` with an in-memory SQLite database
(Node 22.13+, `node:sqlite` without a flag). `POW_BITS` defaults to 12 there; `SECRET`, `RATE_CREATE_PER_DAY` and
`RATE_JOIN_PER_HOUR` can be set in the environment. Tests: `node --test tests/server/handler.test.js`.
