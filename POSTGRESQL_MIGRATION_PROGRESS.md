# SkillSpace SQLite → Supabase PostgreSQL conversion progress

## Runtime conversion completed in the working copy

The active Express API has been converted to asynchronous PostgreSQL access through `db/postgres.js`:

- Authentication: register, login, current user.
- Creator/client profiles and creator discovery.
- Community posts, responses and discovery.
- Hiring requests and hirer profile access.
- Global chat, direct messages, invitations and conversations.
- Testimonials and notifications, including assurance notifications and read state.
- Meeting contacts, requests, acceptance, rejection, rescheduling, cancellation and Zoom meeting metadata.
- Smart Project Assurance blueprints: create, list, read, draft edit, creator agreement and immutable revision snapshots.
- ZIP submissions: upload metadata, submission status, download authorization, retry reservation and background validation persistence.
- Milestone approval, payment-row creation, revision requests, scope checks and creator reputation.
- Creator payment details, payment history, proof submission, creator receipt confirmation, disputes, payment documents and project feedback.

## PostgreSQL behavior

- All active application database operations use `pg` and parameterized `$1`, `$2`, ... placeholders.
- Inserts needing generated IDs use `RETURNING id`.
- Multi-query operations use dedicated-client transactions with rollback and guaranteed release.
- `better-sqlite3` has been removed from `package.json` and `package-lock.json`.
- SQLite startup schema execution, `PRAGMA`, `ALTER TABLE`, and data backfills have been removed from `server.js`.
- The original `creatrhub.db` and `schema.sqlite.reference.sql` is retained as offline reference/backup artifacts only; the server does not open them.
- Startup performs read-only checks for the 28 required PostgreSQL tables and generated ID defaults/sequence positions. It refuses to start if required schema or ID generation is unsafe. It does not create, alter, truncate, reset, or import any Supabase data.

## Verification completed

- `node --check server.js` — passed.
- `node --check db/postgres.js` — passed.
- `npm run check` — passed.
- `npm run check:pg-routes` — passed; verifies all required async route declarations, no SQLite runtime operations in `server.js`, no `better-sqlite3` dependency, and read-only startup preflight.
- Source scan — no `db.prepare`, `db.exec`, `db.transaction`, `db.pragma`, `new Database`, or `better-sqlite3` runtime reference remains in `server.js`.

## Remaining release gates — do not deploy yet

1. Verify the existing Supabase `DATABASE_URL` is configured privately in the runtime environment and run live read-only connection/schema/identity-sequence checks.
2. Run route-level integration tests against a safe test account and existing database, covering auth, profiles, community, chat, meetings, Assurance, ZIP submissions, payments and notifications.
3. Confirm the actual PostgreSQL data types/constraints for `project_requirements.mandatory`, JSON fields, timestamps, and every generated ID using the live catalog. The schema metadata export did not include identity/sequence flags.
4. ZIP files are currently written to local `uploads/project-submissions`; configure Cloudinary or another durable object store before relying on uploads on Render Free.
5. Verify all environment variables, Zoom and AI integrations, and Socket.IO behavior in the target hosting environment.

No live Supabase connection or write test was performed in this work session because no private `DATABASE_URL` was configured. No production data was changed and no deployment was performed.


## Audit remediation update (2026-12-07)

- JWT fallback removed; startup now requires a 32+ character `JWT_SECRET`.
- HTTP API and Socket.IO share an explicit frontend-origin allowlist.
- Security response headers and an in-memory login/registration rate limit were added at the earlier checkpoint; the 2026-12-07 follow-up replaces it with shared PostgreSQL-backed rate limiting.
- `/healthz` and `/readyz` endpoints were added for liveness/readiness checks.
- Node's built-in test runner, repository-wide JavaScript syntax checks, route-contract checks, GitHub Actions CI and Dependabot configuration were added.
- This repository's required-table contract was 27 tables at that checkpoint; the 2026-12-07 shared rate-limit migration expands it to 28. The earlier migration snapshot's 22 data-count entries are a historical record, not a declaration of the current schema contract.
- Live Supabase catalog checks, real Render requests, full browser/API regression, and GitHub history cannot be established from a source ZIP alone.


## 2026-12-07 architecture/security follow-up

- All 76 API routes now live in 11 feature modules under `routes/`; `server.js` is the composition root and shared service/helper layer.
- Authentication rate limiting uses the shared PostgreSQL `api_rate_limits` table. Apply `db/20261207_shared_rate_limits.sql` before deploying this source.
- Remote PostgreSQL TLS certificate verification is enabled by default; custom CA can be provided with `PGSSLROOTCERT`.
- `/readyz` checks database connectivity and the required-table contract. Startup also checks generated ID defaults/sequence positions.
- The legacy SQLite schema is named `schema.sqlite.reference.sql`; `npm run db:export` captures the real Supabase schema without application rows.
- Offline checks: 26 JS files + 4 inline frontend scripts pass syntax; 76/76 routes found; 16/16 automated tests pass. No live database/service tests were run.
