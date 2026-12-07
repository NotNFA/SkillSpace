# PostgreSQL schema and migrations

The application runtime uses Supabase PostgreSQL. `db/postgres.js` is the authoritative list of tables checked by startup. The previous root `schema.sql` was SQLite-era reference material; it has been retained as `schema.sqlite.reference.sql` and must **not** be executed against Supabase.

## Safe schema export

To capture the actual schema from the intended Supabase database, set `DATABASE_URL` privately in your local shell and run:

```bash
npm run db:export
```

This invokes PostgreSQL's `pg_dump` in schema-only mode and writes `db/schema.snapshot.sql`. It does not export application rows or change the database. It refuses to overwrite an existing snapshot unless `--force` is passed as an extra script argument. Install PostgreSQL client tools so `pg_dump` is available on PATH.

Do not create a replacement schema snapshot by guessing column definitions from route code. The actual Supabase catalog is the source of truth for data types, constraints, indexes, identity defaults and sequence state.

## Additive migrations in this package

Apply migrations manually, one at a time, to the intended database after reviewing them and taking a backup:

- `20261108_admin_moderation.sql` — account bans and user reports.
- `20261108_meeting_host_start_link.sql` — private Zoom host-start URL.
- `20261207_shared_rate_limits.sql` — shared rate-limit bucket table required by the updated authentication limiter.
- `20261207_meeting_history_visibility.sql` — per-user meeting-history hiding; clearing one user's history does not delete shared meeting rows.
- `20261207_zoom_per_user_oauth_and_meeting_settings.sql` — per-user Zoom OAuth connection storage and optional host-selected admission settings.

The application never runs migrations automatically. `npm run db:check` is read-only. Apply each migration required by the features you deploy, then run `npm run db:check` and confirm all required tables and generated ID defaults pass before deploying the code that uses them.

Never reset, truncate, recreate, or bulk-import over the existing Supabase project as part of this workflow.
