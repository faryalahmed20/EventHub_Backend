# Verification record — 25 November 2026

All implementation and generated artifacts are inside `eventhub-backend`. No Flutter files were edited and no Git commands were run.

## Environment and isolation

- Node.js 22.14.0; PostgreSQL 18.6; Sequelize 6.37.8; final Sequelize CLI 6.6.2.
- Disposable cluster: `eventhub-backend/.test-pg/data`, bound to `127.0.0.1:55432`.
- Integration target: `eventhub_test`. Migration/seed targets: `eventhub_migrations_test` and `eventhub_cli_test`.
- No development database was used. Tests require an explicit test URL, a distinct database name ending `_test`, and `ALLOW_TEST_DB_RESET=true`.
- Initial sandbox attempts blocked npm registry access, Node workspace resolution and PostgreSQL process creation. Checks succeeded after approved execution outside the sandbox.

## Commands and results

| Command/check | Result |
| --- | --- |
| `npm install --no-audit --no-fund` | Dependencies installed; lockfile created and updated for patched versions |
| `npm test` with isolated TEST_DATABASE_URL and ALLOW_TEST_DB_RESET | **15 passed, 0 failed, 0 skipped** on final application code |
| `npm run docs` | Generated all **39** registered routes in ROUTES.md and OpenAPI 3.1 JSON |
| `npm run check` | **17** JavaScript files syntax checked; **39** OpenAPI/ROUTES entries aligned |
| `npm run db:migrate` → `db:migrate:undo` → `db:migrate` | Passed on disposable databases, including final CLI version |
| `npm run db:seed` | Passed: five categories, both roles, three future Karachi events, General/VIP types |
| `node scripts/smoke-test.js` against seeded eventhub_cli_test | Passed on port **5000**: actual server startup, health, readiness, both development logins, three future events |
| `npm audit --audit-level=moderate` after final dependency pins | **0 vulnerabilities** reported across production and development dependency tree |

The first integration run found a real cancellation/booking deadlock. Changing the same-user idempotency lock to `FOR NO KEY UPDATE` preserved serialization while allowing notification foreign-key checks; the race now passes. Review also fixed time-zone-aware date-range ordering, uppercase UUID normalization, and PATCH defaults that could otherwise overwrite omitted fields. Regression assertions cover these behaviors.

Coverage includes auth role selection, normalized email, refresh rotation/reuse/concurrency, reset and password-change revocation, logout, profile fields, ownership, publication/filtering, authoritative decimal totals, individual tickets/QR payloads, concurrent last-seat bookings, concurrent idempotent retries, idempotency conflicts, rollback after injected late failure, repeat/user/organizer cancellation races, single inventory restoration, immutable prices/references, notification privacy/unread state, and SQL inventory constraints.

## Limits of verification

- Password-reset messages were captured at the mail transport boundary. Real external SMTP delivery was **not tested**; configure a working provider and reset-page URL before use.
- Flutter integration and physical-device networking were **not tested**; Flutter remains read-only as requested.
- OpenAPI was JSON-parsed and checked against route coverage/request examples; no independent OpenAPI validator was run.
- The smoke server was terminated after its checks. No persistent API server is left running. Disposable PostgreSQL data remains for inspection/reuse; the test cluster is stopped after verification.
- Upstream development dependencies emit deprecation warnings despite the clean advisory audit. Recheck dependencies when deploying/upgrading.
