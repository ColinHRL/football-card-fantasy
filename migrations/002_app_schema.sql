ALTER TABLE leagues ADD COLUMN invites_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE leagues ADD COLUMN schedule_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE leagues ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE leagues ADD COLUMN updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE teams ADD COLUMN lineup_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS league_members (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL,
  UNIQUE(league_id, user_id),
  FOREIGN KEY(league_id) REFERENCES leagues(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_invites_league_email
  ON invites(league_id, email);

CREATE INDEX IF NOT EXISTS idx_teams_league
  ON teams(league_id);

CREATE INDEX IF NOT EXISTS idx_members_league
  ON league_members(league_id);

CREATE INDEX IF NOT EXISTS idx_trades_league
  ON trades(league_id, created_at DESC);
