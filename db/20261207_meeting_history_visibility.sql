-- Per-account meeting history visibility. Does not delete or modify meetings.
BEGIN;
CREATE TABLE IF NOT EXISTS meeting_history_hidden (
  meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hidden_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_meeting_history_hidden_user
  ON meeting_history_hidden(user_id, hidden_at DESC);
COMMIT;
