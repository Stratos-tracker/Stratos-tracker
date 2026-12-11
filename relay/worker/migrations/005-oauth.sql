-- Sign in with Google, Apple or Discord: one row per linked provider account,
-- and the short-lived state of a sign-in that is in progress.
CREATE TABLE IF NOT EXISTS identities (
  provider   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email      TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  nonce      TEXT NOT NULL,
  intent     TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER NOT NULL
);
