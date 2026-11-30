# EventHub backend

Node.js 22+, Express 5, PostgreSQL and Sequelize 6 reservation API. Runs on port **5000** under **`/api/v1`**. The Flutter project is untouched. See [ROUTES.md](ROUTES.md) for every endpoint and curl example, and [openapi.json](openapi.json) for the OpenAPI 3.1 contract (import into an API client).

## Install and configure

Prerequisites: Node.js 22 or later, npm, PostgreSQL 15 or later with `psql`, `createuser` and `createdb` on PATH. Tested with Node 22 and PostgreSQL 18. Commands below use PowerShell from this workspace.

```powershell
cd C:\Users\PMLS\Desktop\EventHub\eventhub-backend
npm ci
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

Paste the generated value into `JWT_SECRET` in `.env`. Never commit `.env`. Set `DATABASE_URL`, SMTP settings, reset-page URL and allowed browser origins. Passwords containing reserved URL characters must be percent-encoded in database URLs. Environment validation rejects missing/invalid settings and the example JWT secret. `DB_SSL=true` enables TLS with certificate validation; use a trusted CA rather than disabling verification. Production reset URLs must use HTTPS.

Create a dedicated application role and database (enter the PostgreSQL administrator password when asked):

```powershell
createuser -h 127.0.0.1 -U postgres --pwprompt --no-superuser --no-createdb --no-createrole eventhub
createdb -h 127.0.0.1 -U postgres --owner=eventhub eventhub
```

For the example URL use password `eventhub_dev_password` **only locally**, or change the URL to your chosen password. The application role owns its database so migrations can create tables. Production can separate migration privileges from runtime privileges.

```powershell
npm run db:migrate
npm run db:seed
npm run dev
# Without file watching:
npm start
```

`db:migrate:undo` rolls back the last migration and **deletes its tables/data**. Use it only on a disposable database or with a recovery plan. The application never calls `sequelize.sync()`; apply migrations before startup. Migrations run transactionally. Seeder history is stored in `SequelizeData`; seed once after migration. Development seed is forbidden with `NODE_ENV=production`, and seed rollback is intentionally disabled to preserve history.

### Development fixtures

| Role | Email | Password |
| --- | --- | --- |
| USER | `user@eventhub.local` | `EventHubDev!2026` |
| ORGANIZER | `organizer@eventhub.local` | `EventHubDev!2026` |

Seeds Tech, Music, Business, Arts and Sports; three published Karachi events starting 30, 37 and 44 days after seeding; General/VIP capacities 100/30. Dates stay future regardless of installation date. Replace demo accounts before exposing the service.

### URLs and Flutter connectivity

| Client | API base URL |
| --- | --- |
| Local desktop / iOS simulator | `http://localhost:5000/api/v1` |
| Android emulator | `http://10.0.2.2:5000/api/v1` |
| Physical device on the same Wi-Fi | `http://<COMPUTER_LAN_IP>:5000/api/v1` |

`HOST=0.0.0.0` accepts LAN connections. Find your address with `ipconfig`, and allow inbound TCP 5000 on your private network firewall when needed. Native mobile clients do not use browser CORS; Flutter web origins must be listed in `CORS_ORIGINS`. Android/iOS may require a development-only cleartext HTTP exception, which you will configure in Flutter. Use HTTPS in production. No Flutter files were modified.

```powershell
Invoke-RestMethod http://localhost:5000/api/v1/health
Invoke-RestMethod http://localhost:5000/api/v1/ready
$body = @{ email='user@eventhub.local'; password='EventHubDev!2026'; role='USER' } | ConvertTo-Json
$session = (Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/v1/auth/login -ContentType application/json -Body $body).data
Invoke-RestMethod -Uri http://localhost:5000/api/v1/users/me -Headers @{ Authorization="Bearer $($session.accessToken)" }
```

## Flutter source mapping

Inspected `eventhub/lib/models/eventModel.dart`, controllers and views before implementation. The app uses GetX local state and hardcoded data; there is no existing network contract to preserve.

| Existing UI / field | API mapping |
| --- | --- |
| Role selection, separate logins | `role: USER` or `ORGANIZER` required for register/login |
| Signup name/email/password/confirmation | `fullName`, normalized `email`, `password`; confirmation checked in Flutter |
| Reset-email screen | forgot-password; add a reset form/deep-link handler to submit email token and new password |
| Event model `event`, `category`, `venue`, `description` | `title`, `categoryId` (from categories), `venueName`, `description` |
| Create-event `totalTickets`, `ticketPrice` | `ticketTypes[].capacity`, decimal-string `ticketTypes[].price` |
| Additional publication fields absent in current create screen | `address`, `city`, `startsAt`, `endsAt`, `timezone`; default currency PKR |
| Home, Explore, event details | published events, filters, category and derived `startingPrice`/availability |
| General Pass / VIP Pass selectors | type names `General` / `VIP`, choose corresponding UUIDs |
| Checkout and confirmation | quote, then idempotent booking; display `bookingReference` |
| My Bookings upcoming/past | `GET /bookings?period=upcoming` or `past`; optionally filter status |
| Ticket display / QR placeholder | individual tickets; encode each `qrPayload` using Flutter's QR library |
| Profile / notifications | users/me, password update, notifications and unread endpoints |
| Organizer local event list | owned event listing, draft creation, editing, publication/cancellation, stats |

Favorites, marketing messages, automatic reminders, payment gateways, ticket-download PDFs and admission scanning are not part of this backend contract. Notification records currently come from booking confirmation/cancellation. QR payloads contain a ticket UUID and a cryptographically random code; they are not signed offline admission authorizations. A future scanner must validate the code and current status server-side.

## Reservation and money semantics

This version **does not process payments**. Booking confirmation means seats are reserved. `paymentStatus` is always `UNPAID`, `paymentRequired=false`, and statistics return `collectedRevenue: "0.00"`. Do not connect the Flutter mock “Pay” button to a claim that payment succeeded. Reservations do not auto-expire; they occupy inventory until cancellation. No fees, discounts or taxes: total equals subtotal. Currency defaults to PKR; uppercase ISO currency codes supported by the Node runtime are accepted. Each event has one currency; there is no currency conversion. This version stores two decimal places for all supported currencies.

Money is PostgreSQL `NUMERIC(14,2)`, calculated using Decimal.js, and returned as strings such as `"2000.00"`. Client-supplied totals or prices are rejected. Quotes are a snapshot, do not reserve seats and can change before booking. Booking item prices/names, totals and booking references are immutable snapshots. UTC timestamps use PostgreSQL `TIMESTAMPTZ`; event `timezone` is an IANA display zone, normally `Asia/Karachi`.

`POST /bookings` requires `Idempotency-Key`. Persist a random key for each checkout intent and reuse it for network/503 retries. Same user/key/canonical request returns the original reservation (HTTP 200); a new reservation returns 201. Item order does not change the canonical request. Duplicate item types are rejected. Different request with the same key returns 409. Cancelling and retrying the original key returns the cancelled reservation; a new checkout needs a new key. Keys are retained with booking history.

Concurrency uses PostgreSQL READ COMMITTED transactions. Creation locks the user row with `FOR NO KEY UPDATE` before checking the unique `(user_id,idempotency_key)`, then locks the event and ticket types in UUID order. The user lock permits foreign-key key-share locks for notification creation, avoiding a reverse-lock deadlock with cancellation. All inventory writers (booking, ticket updates, user cancellation, organizer cancellation) lock the same event first before inventory work. This serializes inventory changes per event across processes. Cancellation additionally locks bookings. Database constraints enforce capacities, positive quantities, nonnegative prices, line totals, statuses and uniqueness. A booking, all items/tickets, sold counts and its notification commit or roll back together.

User cancellation is allowed strictly before event start and is repeat-safe. Organizer event cancellation atomically cancels confirmed reservations, invalidates tickets, restores each reservation once and notifies affected users; organizer cancellation may also happen after start. Historical types cannot be deleted; deactivate them. Only unbooked drafts can be deleted. Publication needs a valid future schedule, required fields, existing category and at least one active positive-capacity type. Once any booking exists, schedule/timezone/currency cannot change. Event total capacity includes all types; active types determine available quantity and starting price, even if sold out.

## Authentication and SMTP

Access JWTs default to 15 minutes, signed HS256 with issuer/audience verification. Refresh tokens are random 256-bit values, stored only as SHA-256 hashes, and expire after 30 days by default. Rotation renews expiry. Each request also checks the active user and refresh family, so logout/password change/reset/reuse detection invalidates existing access tokens immediately after commit.

Flutter guidance:

1. Store refresh tokens in OS-backed secure storage and keep access tokens in memory when possible.
2. On access expiry/401, run **one shared refresh request**; queue other API calls behind it. Atomically replace both tokens before retrying queued calls. Do not refresh recursively on an auth endpoint error.
3. Refresh token reuse revokes the entire family. Two concurrent refreshes or retrying a consumed token after a lost response require login again; this strict security policy intentionally has no reuse grace window.
4. Send `Authorization: Bearer <accessToken>` for protected requests. Never log tokens or include them in URLs.
5. Logout sends the refresh token in its JSON body, then clears local credentials. Password change/reset revoke every session; return to login.

SMTP settings in `.env`: host, port, secure (normally `true` for 465; `false` for STARTTLS on 587), optional user/password, and sender. Configure a sender authorized by your provider. For local development, use a locally running SMTP catcher on port 1025 with no authentication, or a sandbox mailbox provider. No SMTP server is bundled. Real mail requires working SMTP settings; fake console reset links are never emitted.

`PASSWORD_RESET_URL` must point to your own reset page/deep-link handoff (HTTP(S) URL), not the API JSON endpoint. The email adds `?token=...` (preserving existing query parameters). The page sends `{token,password}` to `/auth/reset-password`. Tokens expire in 30 minutes, are single-use and stored hashed. Latest reset request invalidates previous tokens. Forgot-password always returns the same generic response; delivery failures log only `SMTP_DELIVERY_FAILED` and can be retried by requesting another reset. Delivery is synchronous best-effort, not a durable background mail queue. Account existence is hidden in response content, not guaranteed constant timing.

Helmet, an origin allowlist, JSON size limits, strict field validation, role/ownership guards, and IP auth/reset rate limits are enabled. Logging includes request ID, method, registered route template, status and duration; it excludes request bodies, query strings, headers, SQL and raw errors. Set `TRUST_PROXY_HOPS` only to your actual reverse-proxy hop count. Rate limits are process-local; use a shared limiter store before running multiple public API instances. Protect traffic with TLS and configure database backups/monitoring for deployment. SIGINT/SIGTERM stop accepting requests, allow in-flight requests to finish and close database/mail connections with a 10-second deadline.

## Tests and checks

Tests use real PostgreSQL, not SQLite or an in-memory substitute. They **reset the ten application tables at the start**. Never point them at a development or production database. They require a database name ending `_test`, `ALLOW_TEST_DB_RESET=true`, and refuse a target matching `DATABASE_URL`. They never fall back to the development URL. Test rows are left for inspection until the next run.

Create an isolated role/database:

```powershell
createuser -h 127.0.0.1 -U postgres --pwprompt --no-superuser --no-createdb --no-createrole eventhub_test
createdb -h 127.0.0.1 -U postgres --owner=eventhub_test eventhub_test
$env:TEST_DATABASE_URL='postgres://eventhub_test:YOUR_TEST_PASSWORD@127.0.0.1:5432/eventhub_test'
$env:ALLOW_TEST_DB_RESET='true'
npm test
npm run docs
npm run check
```

On Bash, use `export TEST_DATABASE_URL='...'` and `export ALLOW_TEST_DB_RESET=true`. Tests supply their own test JWT/SMTP configuration and bcrypt work factor. Reset emails are captured at the mail transport boundary; external SMTP delivery is not tested. Tests cover normalization and roles, refresh reuse/races, reset/password/logout revocation, ownership, event publication/filtering, exact totals, per-ticket QR data, concurrent last-seat requests, concurrent idempotent retries, failure rollback, cancellation races and single restoration, history, notifications, and DB constraints.

For a separate local cluster with PostgreSQL binaries installed (PowerShell):

```powershell
initdb -D .test-pg/data -U eventhub_test --auth=trust --encoding=UTF8 --locale=C
pg_ctl -D .test-pg/data -l .test-pg/postgres.log -o "-h 127.0.0.1 -p 55432" -w start
createdb -h 127.0.0.1 -p 55432 -U eventhub_test eventhub_test
$env:TEST_DATABASE_URL='postgres://eventhub_test@127.0.0.1:55432/eventhub_test'
$env:ALLOW_TEST_DB_RESET='true'
npm test
pg_ctl -D .test-pg/data -m fast -w stop
```

This optional cluster uses trust auth on loopback **only for disposable local testing**. Do not reuse it for development/production or expose it to a network. If `.test-pg/data` already exists, skip `initdb` and `createdb`; start the existing cluster. No Docker required.

`npm run docs` generates ROUTES.md and openapi.json from route definitions, validation schemas and representative examples. `npm run check` checks JavaScript syntax and route documentation coverage. Custom Zod refinements (date ordering, IANA timezone, quantity totals) are explained in route notes because JSON Schema alone cannot express them.

## Layout

`src/app.js` is the testable Express app; `server.js` handles lifecycle. `routes.js` owns registration metadata. `auth.js`, `events.js`, `bookings.js` contain business logic. `db.js` defines Sequelize models. `migrations/schema.sql` is the versioned initial schema used by the transactional migration (never edit it after deployment; add a new migration). `seeders/` holds development fixtures. `test/` contains guarded integration tests. Dependency versions are locked in `package-lock.json`. The Sequelize UUID dependency is overridden to compatible CommonJS version 11 to address an advisory in its default version 8; Sequelize's v1/v4 call sites and the integration suite have been checked with the override. Sequelize CLI and its development-only formatter are pinned to avoid advisories in the newer formatter's dependency chain. Some upstream development dependencies still emit deprecation warnings; review pins and rerun tests/audits during upgrades.
