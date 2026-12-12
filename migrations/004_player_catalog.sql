CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'nflverse',
  full_name TEXT NOT NULL,
  team_code TEXT,
  position TEXT NOT NULL,
  roster_status TEXT NOT NULL,
  jersey_number INTEGER,
  headshot_url TEXT,
  season INTEGER NOT NULL,
  gsis_id TEXT,
  espn_id TEXT,
  sleeper_id TEXT,
  is_eligible INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  payload_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE(gsis_id)
);

CREATE INDEX IF NOT EXISTS idx_players_eligible
  ON players(season, is_eligible, active, position);

CREATE TABLE IF NOT EXISTS player_sync_runs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_version TEXT NOT NULL,
  season INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  rows_seen INTEGER NOT NULL DEFAULT 0,
  rows_accepted INTEGER NOT NULL DEFAULT 0,
  rows_changed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  UNIQUE(source, source_version)
);

CREATE TABLE IF NOT EXISTS player_sync_stage (
  sync_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  team_code TEXT,
  position TEXT NOT NULL,
  roster_status TEXT NOT NULL,
  jersey_number INTEGER,
  headshot_url TEXT,
  season INTEGER NOT NULL,
  gsis_id TEXT NOT NULL,
  espn_id TEXT,
  sleeper_id TEXT,
  payload_hash TEXT NOT NULL,
  is_eligible INTEGER NOT NULL,
  PRIMARY KEY(sync_id, external_id)
);
