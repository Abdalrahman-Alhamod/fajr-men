# Device roles «مشرف» and «ماسح» — design

Date: 2026-12-09. Release: 1.5.0. Builds on docs/specs/2026-12-07-multi-device-sync-design.md (§5.1 roles).

## Why

The owner wants control over what each phone added to the mosque's sync group may do. The owner chose the simplest form: two ready roles, enforced by the server, so a phone cannot get around them.

The typical case is a volunteer at the door. They should only scan attendance. They should not be able to rename students, change photos or change the mosque's settings.

## Roles

| Role (server) | Arabic | May push | Can do in the app |
|---|---|---|---|
| `main` | جهاز رئيسي | everything | everything, plus the main-only powers (unchanged) |
| `member` | مشرف | `student`, `photo`, `day`, `setting` | everything, as today |
| `scanner` | ماسح | `day` only | scan, mark and cancel attendance by hand, view all lists and reports, send reports, print cards |

- `main` is unchanged, and stays a separate power. Promoting and demoting between `main` and `member` work as today.
- `member` is displayed as «مشرف».
- `scanner` is the new role.

## Server (fajr-sync Worker + D1)

**Invites carry a role.**
- `POST /v1/invites` accepts `{role: 'member'|'scanner'}`. It defaults to `member`, so old clients still work.
- `invites` gets a new column: `role TEXT NOT NULL DEFAULT 'member'`. The migration is an `ALTER TABLE` in a new `server/migrations/0002_roles.sql`; `schema.sql` is updated too.
- `POST /v1/join` creates the device with the invite's role. A recovery join stays `main`.

**Changing a role.**
- `PATCH /v1/devices/:id` accepts `role` in `main|member|scanner`. Only a main device may call it.
- The rule "keep at least one main" applies to any change away from `main`.

**Enforcement.**
- `/v1/push` rejects the whole batch with `403 {error:'forbidden_kind'}` when a `scanner` pushes any record whose `kind` is not `day`. `reset` stays main-only.
- A `scanner` may not create invites, read the recovery code or list devices. The server already enforces this for the main-only routes.

**Role discovery.** The device list (`GET /v1/devices`) is main-only. So `GET /v1/pull` responses gain a `role` field holding the caller's current role. Clients read it on every pull. The existing periodic device-list lookup stays for main devices.

**Deployment.**
- Apply the migration with `wrangler d1 execute fajr-sync --remote --file=migrations/0002_roles.sql` to the production D1 (once; the local `wrangler.toml` must hold the real `database_id`).
- Deploy the Worker, then update `docs/SYNC-SERVER.md`.
- The order is server first, then the client.

## Client

**Invite.** The invite dialog on a main device gains one choice before the QR is shown:

```
نوع الجهاز:  ( ) مشرف — كل شيء     ( ) ماسح — تسجيل الحضور فقط
```

- Nothing is preselected: a main device must say which kind of phone it is adding.
- The QR is created only after the choice is made (meanwhile «جارٍ تجهيز الدعوة…», announced politely). A change of choice creates a new invite.

**Device list (main).**
- Each device shows its role badge: «رئيسي», «مشرف» or «ماسح».
- A main device gets a role action per device: «جعله ماسحاً» or «جعله مشرفاً», next to the existing «جعله رئيسياً» and «إزالة».

**Device role awareness.**
- The client stores its role (already done in `setSyncRole`) and uses `scanner` to hide or disable write actions.
- No hidden action leaves a dead end. Where a screen exists only for editing (the student form, import, quick photos, synced settings tabs), opening it as a scanner shows the notice «هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل».

What a scanner can't use:
- Add student; edit or delete a student; the duplicates resolve and merge action; import; quick photos; and the photo buttons on the student page.
- Settings that sync (mosque, messages, cards' contact back, and so on). Device-local settings stay editable: theme, sound, vibration and card print options.
- Reset attendance (already main-only) and restoring a backup. A restore would overwrite synced data, so it is hidden for scanners.
- Scanning an unknown card. A scanner must not create a card stub (stubs are `student` records). Instead it shows «بطاقة غير معروفة على هذا الجهاز — زامن أو اطلب من المشرف إضافته» and records nothing.

**Pending local edits after a demotion.**
- When a push is refused with `forbidden_kind`, the client drops the refused outbox keys that aren't `day:`.
- It then marks those keys for re-pull: their remote versions win at the next pull. A full pull from seq 0 is acceptable if simpler.
- It retries the push with the `day:` keys, and shows the toast «تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته غير المرسلة».

**Not synced, not in a group.** The role concept doesn't exist outside sync; everything works as today.

## Non-goals

- Per-permission toggles. The owner chose two presets.
- Hiding reports or student lists from scanners.
- Limiting what a removed phone keeps locally (unchanged from sync v1).

## Testing

- **Server tests** (`tests/server/*`):
  - an invite with a role;
  - a join gets that role;
  - a scanner push of `day` is accepted;
  - a scanner push of `student`, `photo` or `setting` gives 403 `forbidden_kind`, and a scanner push of `reset` gives 403;
  - PATCH changes the role, with the last-main guard;
  - pull returns `role`;
  - an old client's invite without a role gives `member`.
- **Browser tests:**
  - scanner UI hiding (the student page, students list FAB, settings tabs, import entry);
  - the notice on the edit routes;
  - an unknown card as a scanner records nothing;
  - the demotion path drops non-`day` outbox keys and keeps `day` keys;
  - the invite role choice;
  - the device list role actions.
- **e2e:** extend `tests/e2e/sync-e2e.mjs` with a third, scanner phone. Its scans reach the others, and its student edit is not possible.

## Docs and release

- USER-GUIDE (the sync section: the two roles).
- SYNC-SERVER (the migration and the API changes).
- ARCHITECTURE.
- CHANGELOG 1.5.0, the version bump and tag `v1.5.0`.
