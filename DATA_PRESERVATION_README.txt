SkillSpace DATA PRESERVATION

This package's active server uses the existing Supabase PostgreSQL database through db/postgres.js. It does not open or use a local SQLite database. Any creatrhub.db file or SQLite schema retained in older project archives is an offline historical backup/reference only.

Do not reset, truncate, recreate, or re-import the existing Supabase database as part of deploying this ZIP. The application startup checks are read-only and refuse to start if required tables or generated-ID defaults are missing/unsafe.

Project submission ZIP storage uses Cloudinary in production. Local-disk uploads are for local development only and should not be treated as durable storage on ephemeral hosting.

Before replacing a local project folder, back up any local-only uploads or configuration you need. Keep .env private and never commit it. For local setup, install dependencies with npm ci, configure .env using .env.example as a template, then run npm run check:all and npm start.
