ALTER TABLE teams ADD COLUMN owner_user_id TEXT;
ALTER TABLE teams ADD COLUMN is_computer INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX idx_teams_one_per_user
  ON teams(league_id, owner_user_id)
  WHERE owner_user_id IS NOT NULL;
