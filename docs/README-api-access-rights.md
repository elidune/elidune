# API Access Rights Matrix

This document lists API endpoints and their required authentication/authorization level.

## Auth levels

- `Public`: no token required
- `JWT (full)`: valid Bearer token, scope must not be `change_password_only` (`AuthenticatedUser`)
- `JWT (password-change scope)`: Bearer token with `scope == "change_password_only"` (`PasswordChangeUser`)
- `Staff`: authenticated user with `account_type` in `{librarian, admin}` (`StaffUser`)
- `Admin (extractor)`: authenticated user with `account_type == admin` (`AdminUser`)
- `JWT + require_*()`: authenticated user plus granular rights check from JWT claims

JWT rights fields in `UserRights` (JSON camelCase, e.g. `holdsRights`): `items_rights`, `users_rights`, `loans_rights`, `holds_rights`, `settings_rights`, `events_rights`, `serials_rights`.

For `items_rights`, `users_rights`, `settings_rights`, `events_rights`, and `serials_rights`, the level is **`none` \| `read` \| `write`** (from DB letters `n` / `r` / `w`). Checks use ordering: none < read < write. `serials_rights` is the serials gate (frequencies, numbering patterns, and later serial subscriptions). It does not authorize cataloging or acquisitions.

**`loans_rights`** (DB column `account_types.loans_rights`) is the circulation gate. Helper checks use **`none` \| `read` \| `write`** (`n` / `r` / `w`): none < read < write. Seeded `reader` / `group` rows store **`o` (own)**; that letter maps to `Rights::Own`, which ranks **below read** and does **not** satisfy `require_read_loans()` / `require_write_loans()`. Self-service renew of the caller’s own loan is a separate borrower-id check, not `Own >= read`.

**`holds_rights`** (DB column `account_types.holds_rights`) uses **`n` \| `o` \| `r` \| `w`**: **none**, **own** (self-service holds only), **read** (staff: queues and global hold lists), **write** (holds management and item transits). It does **not** authorize loan checkout, return, renew, or loan batches. Ordering for checks: none < own < read < write.  
Serialized JWT claims use `holdsRights`; **`borrowsRights`** is still accepted as a **deserialize alias** for backward compatibility.

Helpers on `UserClaims`:

| Method | Condition |
|---|---|
| `require_read_items()` | `items_rights >= read` |
| `require_write_items()` | `items_rights >= write` |
| `require_read_users()` | `users_rights >= read` |
| `require_write_users()` | `users_rights >= write` |
| `require_read_loans()` | `loans_rights >= read` |
| `require_write_loans()` | `loans_rights >= write` (circulation: checkout, return, renew, exceptions, loan batches) |
| `require_write_holds()` | `holds_rights >= write` (holds management and item transits) |
| `require_read_holds_staff()` | `holds_rights >= read` (not satisfied by **`own`** alone) |
| `require_list_holds()` | `holds_rights >= read` **or** `holds_rights == own` |
| `require_create_hold()` | `holds_rights >= write` **or** `holds_rights == own` |
| `require_cancel_hold()` | `holds_rights >= write` **or** `holds_rights == own` |
| `require_read_settings()` | `settings_rights >= read` |
| `require_write_settings()` | `settings_rights >= write` |
| `require_read_events()` | `events_rights >= read` |
| `require_write_events()` | `events_rights >= write` |
| `require_read_serials()` | `serials_rights >= read` |
| `require_write_serials()` | `serials_rights >= write` |
| `require_admin()` | `account_type == admin` |
| `require_self_or_staff(id)` | caller is `id`, or `account_type` is librarian/admin |
| `require_self_or_admin(id)` | caller is `id`, or `account_type` is admin |

---

## Root and infrastructure

| Endpoint | Required auth |
|---|---|
| `GET /version` | Public |
| `GET /health` | Public |
| `GET /ready` | Public |
| `GET /swagger-ui/...` | Public |
| `GET /api-docs/openapi.json` | Public |

## Auth

`POST /auth/login`, `POST /auth/verify-2fa`, `POST /auth/verify-recovery`, `POST /auth/request-password-reset`, `POST /auth/reset-password`, and `POST /first_setup` share a strict per-client-IP quota (`auth_ip_per_minute` / `auth_ip_burst`, default 30 requests/minute and burst 30). Login and password reset are also limited per targeted identifier (default 5 failures in 15 minutes). That block is temporary.

`GET /auth/me`, `PUT /auth/profile`, and the other authenticated auth routes are not on that strict limiter. They use a separate per-user quota (`auth_session_per_minute` / `auth_session_burst`, default 120/minute and burst 60).

A blocked request is `429` with `Retry-After` (seconds) and JSON `{ "code": "rate_limited", "retryAfter": <seconds>, "error", "message" }`.

The client IP is the TCP peer unless `server.trusted_proxies` (`ELIDUNE_SERVER__TRUSTED_PROXIES`, comma-separated CIDRs) contains that peer. Only then are `X-Forwarded-For` (right to left, skipping trusted hops), `X-Real-IP`, and `Forwarded` consulted.

| Endpoint | Required auth |
|---|---|
| `POST /auth/login` | Public |
| `POST /auth/verify-2fa` | Public |
| `POST /auth/verify-recovery` | Public |
| `POST /auth/request-password-reset` | Public |
| `POST /auth/reset-password` | Public |
| `GET /auth/me` | JWT (full) |
| `PUT /auth/profile` | JWT (full) |
| `POST /auth/setup-2fa` | JWT (full) |
| `POST /auth/disable-2fa` | JWT (full) |
| `POST /auth/change-password` | JWT (password-change scope) |
| `DELETE /auth/rate-limit/{login}` | Staff + `require_write_users()` |

## OPAC and public catalog

| Endpoint | Required auth |
|---|---|
| `GET /opac/biblios` | Public |
| `GET /opac/biblios/:id` | Public |
| `GET /opac/biblios/:id/availability` | Public |
| `GET /covers/isbn/:isbn` | Public |
| `GET /library-info` | Public |
| `PUT /library-info` | JWT + `require_write_settings()` |

## Biblios

Staff versus public JSON on catalog reads (`GET /biblios`, `GET /biblios/:id`, `GET /biblios/:id/items`, `GET /items/:id`, `GET /items/barcode/:barcode`, series and collection biblio lists) and on `GET /holds` follows rights, not account type. Internal catalog data uses the staff types when the caller has `items_rights` write, `weeding_rights` read, `loans_rights` read, `holds_rights` read, `users_rights` read, or `items_archive_rights` write. `items_rights` read alone is the public catalog. `holdFor` on a staff copy still requires users or loans read: users read returns the staff patron, loans read without users read returns `{ id, cardNumber, initials }`. Public responses still omit lost, declared missing, weeding-in-progress, and withdrawn copies.

| Endpoint | Required auth |
|---|---|
| `GET /biblios` | JWT + `require_read_items()` |
| `GET /biblios/:id` | JWT + `require_read_items()`. Every caller, including patrons, receives `holdsCount` (pending holds waiting for a copy; no patron) and `onHold` on each copy. Staff copies (`ItemStaffView`) also include `dueDate`. Public copies (`ItemPublicView`, including patrons and the OPAC) omit `dueDate` (the key is absent). `onHold` is true only for a copy in `to_pick` or `ready`, or in transit for a hold. `holdFor` is present on an `onHold` copy only when the caller has `users_rights` or `loans_rights` read or write: users read returns `UserShortStaff`; loans read without users read returns `{ id, cardNumber, initials }`. Patrons and the OPAC omit `holdFor`. `borrower` requires `loans_rights` read or write (`{ id, cardNumber, initials }`); `users_rights` read or write returns `UserShortStaff` instead. Patrons receive neither `borrower` nor `loanId`. |
| `POST /biblios` | JWT + `require_write_items()` |
| `PUT /biblios/:id` | JWT + `require_write_items()` |
| `DELETE /biblios/:id` | JWT + `require_write_items()` |
| `GET /biblios/:id/items` | JWT + `require_read_items()` |
| `GET /items/:id` | JWT + `require_read_items()` (biblio for that copy; `items` array length 1) |
| `POST /biblios/:id/items` | JWT + `require_write_items()` |
| `PUT /items/:id` | JWT + `require_write_items()` |
| `DELETE /items/:id` | JWT + `require_write_items()` |
| `POST /items/:id/missing` | JWT + `require_write_loans()`. Declares the copy missing (no loan close, no bill). |
| `POST /items/:id/lost` | JWT + `require_write_loans()`. Marks the copy lost; closes an open loan when one exists. Replacement amount is optional. Deposit copies bill when rate/price/amount resolve. Own-stock shelf copies never bill. |
| `POST /items/:id/found` | JWT + `require_write_loans()`. Accepts a lost, missing, or to-search copy back. Lost uses lost-found settlement (`circulate` default or `damaged`; `leave` refused). Missing / to-search clear to available. |
| `GET /biblios/export.csv` | JWT + `require_read_items()` |
| `POST /biblios/load-marc` | JWT + `require_read_items()` |
| `POST /biblios/import-marc-batch` | JWT + `require_write_items()` |
| `GET /biblios/list-marc-batches` | JWT + `require_read_items()` |
| `GET /biblios/marc-batch/:batch_id` | JWT + `require_read_items()` |

## Series and collections

| Endpoint | Required auth |
|---|---|
| `GET /series` | JWT + `require_read_items()` |
| `GET /series/:id` | JWT + `require_read_items()` |
| `GET /series/:id/biblios` | JWT + `require_read_items()` |
| `POST /series` | JWT + `require_write_items()` |
| `PUT /series/:id` | JWT + `require_write_items()` |
| `DELETE /series/:id` | JWT + `require_write_items()` |
| `GET /collections` | JWT + `require_read_items()` |
| `GET /collections/:id` | JWT + `require_read_items()` |
| `GET /collections/:id/biblios` | JWT + `require_read_items()` |
| `POST /collections` | JWT + `require_write_items()` |
| `PUT /collections/:id` | JWT + `require_write_items()` |
| `DELETE /collections/:id` | JWT + `require_write_items()` |

## Sites

| Endpoint | Required auth |
|---|---|
| `GET /sites` | JWT + `require_read_items()` |
| `GET /sites/:id` | JWT + `require_read_items()` |
| `POST /sites` | JWT + `require_write_items()` |
| `PUT /sites/:id` | JWT + `require_write_items()` |
| `POST /sites/:id/archive` | JWT + `require_write_items()` |
| `POST /sites/merge` | JWT + `require_write_items()` |

## Users

| Endpoint | Required auth |
|---|---|
| `GET /users` | JWT + `require_read_users()` |
| `POST /users` | JWT + `require_write_users()`. A non-admin may not create an `admin`, nor an account type granting more than the caller's own rights (403) |
| `GET /users/:id` | JWT + `users_rights` read or write for any id. `users_rights` own returns the caller's record only; any other id is 403 |
| `PUT /users/:id` | JWT + `users_rights` write for a staff update. `users_rights` own may change only the caller's address, email, phone, language, and consents (`eventsConsent`, `receiveReminders`). Account type, rights, card number, status, or fines in the body is 403 and writes nothing. With users write, a non-admin may not change `accountType` (use `PUT /users/:id/account-type`), may not modify an `admin` account or one granting more than the caller's rights, and may not change the password, login or status of another account with users write (403, nothing written) |
| `DELETE /users/:id` | JWT + `require_write_users()` |
| `PUT /users/:id/account-type` | JWT + `require_admin()` |
| `PUT /users/:id/force-password-change` | JWT + `require_admin()` |
| `GET /users/:id/loans` | JWT; the caller may read their own loans. Current loans of another patron require `loans_rights >= read` (`users_rights >= read` still returns the staff row). `archived=true` for another patron still requires `users_rights >= read` and `loans_rights >= read` |
| `GET /users/:id/loans/export` | JWT + `require_self_or_staff(id)` |
| `GET /users/:id/holds` | JWT + `require_read_holds_staff()` + `require_read_users()` |
| `GET /users/:id/fines` | JWT + `require_read_users()` |

## Loans and circulation

Loan checkout, return, renew, exceptions, and batch loan operations require **`loans_rights`** (not `holds_rights`).

| Endpoint | Required auth |
|---|---|
| `GET /loans/settings` | JWT + `require_read_settings()` |
| `PUT /loans/settings` | JWT + `require_write_settings()` |
| `POST /loans` | JWT + `require_write_loans()` |
| `GET /loans/:id/user` | JWT + `require_write_loans()` for another borrower. The borrower may call with `loans_rights >= own` and receives their own `UserShortStaff`. Any other caller receives `UserShortStaff` only when `users_rights >= read`; otherwise `{ id, cardNumber, initials }`. |
| `POST /loans/:id/return` | JWT + `require_write_loans()` |
| `POST /loans/:id/renew` | JWT: caller is the borrower, or `loans_rights >= write`; `force` requires `require_write_loans()` |
| `POST /loans/items/:barcode/return` | JWT + `require_write_loans()` |
| `POST /loans/items/:item_id/renew` | JWT + `require_write_loans()` |
| `GET /loans/overdue` | JWT + `require_read_loans()`. `user` includes `firstname`, `lastname`, `email`, and `phone` only when `users_rights >= read`; otherwise `{ id, cardNumber, initials }`. |
| `POST /loans/send-overdue-reminders` | JWT + `require_admin()` |
| `POST /loans/batch-return` | JWT + `require_write_loans()` |
| `POST /loans/batch-create` | JWT + `require_write_loans()` |
| `GET /loans/claims-returned` | JWT + `require_write_loans()` |
| `POST /loans/:id/lost` | JWT + `require_write_loans()` |
| `POST /loans/:id/damaged` | JWT + `require_write_loans()` |
| `POST /loans/:id/claimed-returned` | JWT + `require_write_loans()` |
| `POST /loans/:id/claims-returned/resolve` | JWT + `require_write_loans()` |
| `POST /loans/items/:item_id/lost-found` | JWT + `require_write_loans()` |
| `GET /users/:id/loans` | JWT; the caller may read their own loans. Current loans of another patron require `loans_rights >= read` (`users_rights >= read` still returns the staff row). `archived=true` for another patron still requires `users_rights >= read` and `loans_rights >= read` |
| `GET /users/:id/loans/export` | JWT + `require_self_or_staff(id)` |

## Holds

| Endpoint | Required auth | Notes |
|---|---|---|
| `GET /holds` | JWT + `require_list_holds()` | `read` / `write`: paginated **all** holds. **`own`**: same query, paginated **only the caller's** holds. |
| `POST /holds` | JWT + `require_create_hold()` | `write`: any `userId`. **`own`**: `userId` must be the caller. **`read`** alone: not allowed. Body is copy-level (`itemId`) or title-level (`biblioId`). |
| `GET /items/:id/holds` | JWT + `require_read_holds_staff()` | Hold queue for the item; not allowed for **`own`**. |
| `GET /biblios/:id/holds` | JWT + `require_read_holds_staff()` | Notice-level FIFO; not allowed for **`own`**. |
| `GET /users/:id/holds` | JWT + `require_read_holds_staff()` + `require_read_users()` | Not allowed for **`own`**. |
| `DELETE /holds/:id` | JWT + `require_cancel_hold()` | `write`: may cancel any user's hold. **`own`**: only own holds. **`read`** alone: not allowed. |

## Fines

| Endpoint | Required auth |
|---|---|
| `GET /users/:id/fines` | JWT + `require_read_users()` |
| `GET /fines/rules` | JWT + `require_read_settings()` |
| `PUT /fines/rules` | Staff |
| `GET /fines/policy` | JWT + `require_read_settings()` |
| `PUT /fines/policy` | Staff |
| `POST /loans/:id/fines/accrue` | Staff |
| `POST /users/:id/fines/accrue` | Staff |
| `POST /fines/accrue` | Staff |
| `POST /fines/:id/pay` | Staff |
| `POST /fines/:id/waive` | Staff |

## Inventory

| Endpoint | Required auth |
|---|---|
| All `/inventory` routes | Staff |

## History (GDPR)

| Endpoint | Required auth |
|---|---|
| `GET /users/:id/history` | JWT + `require_self_or_staff(id)` |
| `GET /users/:id/history/preference` | JWT + `require_self_or_staff(id)` |
| `PUT /users/:id/history/preference` | JWT + `require_self_or_admin(id)` |

## SSE and Z39.50

| Endpoint | Required auth |
|---|---|
| `GET /events/stream` | JWT (full). Loan events: every event with `loans_rights` read, otherwise only the caller's own. Hold and transit events: every event with `holds_rights` read, otherwise only the caller's own holds (no transits) |
| `GET /z3950/search` | JWT + `require_read_items()` |
| `POST /z3950/import` | JWT + `require_write_items()` |

## Stats

| Endpoint | Required auth | Notes |
|---|---|---|
| `GET /stats` | JWT + `require_read_items()` | |
| `GET /stats/loans` | JWT + `require_read_loans()` | non-admin: scoped to own data; admin: global or `user_id` filter |
| `GET /stats/users` | JWT + `require_read_loans()` | Aggregates only. No named borrower list. |
| `GET /stats/catalog` | JWT + `require_read_items()` | |

## Incoming deposits

`/lenders` and `/deposit-batches` use `items_rights`: read for GET, write for create, update, archive, return, scan-out, and close.

`deposit_item_lost` is written for both lost and damaged deposit copies. `kind` is `"lost"` or `"damaged"`.

| Endpoint | Required auth |
|---|---|
| `GET /deposit-losses` | JWT + `require_read_items()`. `notified` defaults to false. |
| `POST /items/:id/deposit-loss-notified` | JWT + `require_write_items()`. Optional body `{ notifiedOn }`. Writes audit `deposit_loss_notified` with `lenderId` and `itemId` in the same transaction. A second call is **409** `deposit_loss_already_notified` and does not write another audit row. A copy that is not a deposit copy declared lost or damaged is **422** `deposit_loss_not_declared`. Unknown item is **404** `not_found`. |
| `POST /deposit-batches/:id/scan-out` | JWT + `require_write_items()`. A copy that still has an open loan is **422** `deposit_item_on_loan` with `{ code, error, message, itemId, barcode }`. `itemId` is a string. `barcode` is null when the copy has none. Check the copy in at the desk first (`returnToLender`). |

## Settings domains

| Endpoint group | Read | Write |
|---|---|---|
| `/settings` | `require_read_settings()` | `require_write_settings()` |
| `/public-types` | `require_read_settings()` | `require_write_settings()` |
| `/equipment` | `require_read_settings()` | `require_write_settings()` |
| `/events` (cultural events) | `require_read_settings()` | `require_write_settings()` |
| `/schedules` | Public | `require_write_settings()` |
| `/visitor-counts` | `require_read_settings()` | `require_write_settings()` |

## Admin

| Endpoint | Required auth |
|---|---|
| `GET /admin/config` | JWT + `require_admin()` |
| `PUT /admin/config/:section` | JWT + `require_admin()` |
| `DELETE /admin/config/:section` | JWT + `require_admin()` |
| `POST /admin/config/email/test` | JWT + `require_admin()` |
| `POST /admin/reindex-search` | JWT + `require_admin()` |
| `GET /audit` | JWT + `require_admin()` |
| `GET /audit/export` | JWT + `require_admin()` |
| `POST /maintenance` | Admin (extractor — `AdminUser`) |

## Serials

`serials_rights` (`n` / `r` / `w`, `NOT NULL DEFAULT 'n'`, same shape as `weeding_rights`) gates `/serials`. Read lists frequencies, numbering patterns, and serial subscriptions, lists stored issues, and runs the prediction preview. Write creates, updates, and deletes those rows and generates the next issue horizon. The preview does not store issues. Generating a horizon does.

Seeded `librarian` and `admin` are `w`. Seeded `guest`, `reader`, and `group` are `n`.

| Endpoint | Required auth |
|---|---|
| `GET /serials/frequencies` | JWT + `require_read_serials()` |
| `GET /serials/frequencies/:id` | JWT + `require_read_serials()` |
| `POST /serials/frequencies` | JWT + `require_write_serials()` |
| `PUT /serials/frequencies/:id` | JWT + `require_write_serials()` |
| `DELETE /serials/frequencies/:id` | JWT + `require_write_serials()` |
| `GET /serials/numbering-patterns` | JWT + `require_read_serials()` |
| `GET /serials/numbering-patterns/:id` | JWT + `require_read_serials()` |
| `POST /serials/numbering-patterns` | JWT + `require_write_serials()` |
| `PUT /serials/numbering-patterns/:id` | JWT + `require_write_serials()` |
| `DELETE /serials/numbering-patterns/:id` | JWT + `require_write_serials()` |
| `POST /serials/predictions` | JWT + `require_read_serials()` |
| `GET /serials/subscriptions` | JWT + `require_read_serials()` |
| `GET /serials/subscriptions/:id` | JWT + `require_read_serials()` |
| `GET /serials/subscriptions/:id/issues` | JWT + `require_read_serials()` |
| `POST /serials/subscriptions` | JWT + `require_write_serials()` |
| `PUT /serials/subscriptions/:id` | JWT + `require_write_serials()` |
| `DELETE /serials/subscriptions/:id` | JWT + `require_write_serials()` |
| `POST /serials/subscriptions/:id/generate` | JWT + `require_write_serials()` |

## Account types

Custom types are rows in `account_types` (`isSystem: false`). Built-in codes `guest`, `reader`, `librarian`, `admin`, and `group` are system types and cannot be deleted (`409`, `account_type_system`). Deleting a type that is still assigned returns `409` `account_type_in_use` (Postgres `23503` on `users.account_type` is mapped to the same code).

An active admin is an active, non-archived account whose type has `settings_rights` write (`require_write_settings()`). Rights edits, user type changes, deactivation, and deletion that would leave zero active admins return `409` `last_active_admin`.

Removing a right from a type bumps `token_version` for accounts of that type. Adding a right does not.

| Endpoint | Required auth |
|---|---|
| `GET /account-types` | JWT + `require_write_settings()` |
| `GET /account-types/:code` | JWT + `require_write_settings()` |
| `POST /account-types` | JWT + `require_write_settings()` |
| `PUT /account-types/:code` | JWT + `require_write_settings()` |
| `DELETE /account-types/:code` | JWT + `require_write_settings()` |
