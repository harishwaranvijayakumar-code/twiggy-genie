CREATE TABLE IF NOT EXISTS user_preferences (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pref_key    TEXT NOT NULL,
  pref_value  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, pref_key)
);
CREATE INDEX IF NOT EXISTS idx_user_preferences_user ON user_preferences(user_id);