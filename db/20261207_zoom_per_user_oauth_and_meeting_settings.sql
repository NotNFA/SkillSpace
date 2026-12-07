-- Per-account Zoom OAuth credentials and host-selected meeting admission settings.
-- Additive only: existing SkillSpace users and meeting records are preserved.
BEGIN;

CREATE TABLE IF NOT EXISTS zoom_user_connections (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  zoom_user_id TEXT NOT NULL,
  zoom_email TEXT NOT NULL DEFAULT '',
  access_token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT NOT NULL,
  token_expires_at TIMESTAMPTZ NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE meetings
  ADD COLUMN IF NOT EXISTS join_before_host BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS waiting_room BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS meeting_settings_applied BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_zoom_user_connections_zoom_user_id
  ON zoom_user_connections(zoom_user_id);

COMMIT;
