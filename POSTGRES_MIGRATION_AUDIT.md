# SkillSpace PostgreSQL Runtime Audit — Current Source Status

**Current source status:** The active backend uses the PostgreSQL `pg` driver through `db/postgres.js`. This document supersedes the earlier interim SQLite audit below, which described an older project snapshot and is retained here only as historical context.

## Current implementation confirmed in this source package

- `server.js` imports `./db/postgres`; active database operations use parameterized PostgreSQL queries and asynchronous helpers.
- `better-sqlite3` is not a runtime dependency and SQLite runtime calls are not present in `server.js`.
- Startup performs read-only checks for 28 required tables and generated-ID defaults/sequence positions. It does not create, alter, truncate, reset, or import Supabase data.
- `schema.sqlite.reference.sql` is a legacy SQLite reference artifact; it is not executed by the production server. Use `npm run db:export` to create a schema-only snapshot from the real Supabase catalog.
- Authentication rate limiting now uses a shared PostgreSQL table (`api_rate_limits`) and requires `db/20261207_shared_rate_limits.sql` to be applied before deployment. PostgreSQL TLS certificate verification is enabled by default; an optional `PGSSLROOTCERT` can provide a custom CA.
- The JWT secret must be configured in the runtime environment and contain at least 32 characters.
- HTTP and Socket.IO origin checks use the configured frontend origin allowlist.

## What this ZIP cannot prove

- Whether the live Supabase project currently has every required table, column, constraint, index, identity default or sequence position.
- Whether the production Render environment has the correct `DATABASE_URL`, `JWT_SECRET`, `CLIENT_URL`, Cloudinary and integration credentials.
- Whether the deployed application passes real browser, payment, Zoom, chat, notification and Smart Project Assurance workflows.
- Whether historical Git commit authorship and maintenance cadence have improved.

## Safe verification before deployment

1. In Render, verify `DATABASE_URL`, `JWT_SECRET` (32+ characters), `CLIENT_URL`, and required Cloudinary credentials. Never paste secrets into source control or chat.
2. Run `npm ci` and `npm run check:all` in CI or a local environment.
3. Run `npm run db:check` only against the intended Supabase database. It performs read-only checks and does not migrate or modify data.
4. Test all user-facing workflows against a staging deployment and safe test accounts.
5. Check Render logs and `/healthz` and `/readyz` after deployment.

## Historical note

An earlier audit described a SQLite-backed snapshot with synchronous `better-sqlite3` calls. That description is not applicable to the current source package. It must not be used as a guide to re-run SQLite migrations or to reset/recreate the current Supabase database.
