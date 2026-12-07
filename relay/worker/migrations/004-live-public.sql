-- Stratos pilots who chose to appear on the public traffic map (prefs.publicLive = 1).
-- One row per pilot, refreshed from their live feed at most every 10 s.
CREATE TABLE IF NOT EXISTS live_public (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  callsign   TEXT NOT NULL DEFAULT '',
  type       TEXT NOT NULL DEFAULT '',
  dep        TEXT NOT NULL DEFAULT '',
  dest       TEXT NOT NULL DEFAULT '',
  lat        REAL NOT NULL,
  lon        REAL NOT NULL,
  alt        REAL,
  gs         REAL,
  hdg        REAL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_public_updated ON live_public(updated_at);
