import type { CardPosition } from './domain';

type CatalogBindings = {
  DB: D1Database;
  NFLVERSE_SEASON?: string;
};

export type CatalogPlayer = {
  id: string;
  name: string;
  position: CardPosition;
  team: string;
  gsisId: string | null;
  jerseyNumber: number | null;
  rosterStatus: string;
  headshotUrl: string | null;
};

export type PlayerSeasonStat = {
  label: string;
  value: number;
  format?: 'percent' | 'decimal';
};

export type PlayerSeasonStats = {
  season: number;
  games: number;
  stats: PlayerSeasonStat[];
};

type SyncResult = {
  syncId: string;
  season: number;
  sourceVersion: string;
  rowsSeen: number;
  rowsAccepted: number;
  skipped: boolean;
};

const ELIGIBLE_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K']);
const ELIGIBLE_STATUSES = new Set(['ACT']);
const SOURCE = 'nflverse';
let playerStatsCache: {
  season: number;
  fetchedAt: number;
  rows: Array<Record<string, string>>;
} | null = null;

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      row.push(field);
      if (row.some((value) => value.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function getNflSeason(configured?: string) {
  if (configured && /^\d{4}$/.test(configured)) {
    return Number(configured);
  }

  const now = new Date();
  return now.getMonth() <= 1 ? now.getFullYear() - 1 : now.getFullYear();
}

function numberValue(row: Record<string, string>, column: string) {
  const value = Number(row[column]);
  return Number.isFinite(value) ? value : 0;
}

export async function getPlayerSeasonStats(
  env: CatalogBindings,
  player: { gsisId?: string; position: string; team: string },
): Promise<PlayerSeasonStats> {
  const season = getNflSeason(env.NFLVERSE_SEASON);
  if (!playerStatsCache || playerStatsCache.season !== season || Date.now() - playerStatsCache.fetchedAt > 60 * 60 * 1000) {
    const url = `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${season}.csv`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'football-card-fantasy/player-stats' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`nflverse stats request failed with ${response.status}`);
    }

    const rows = parseCsv(await response.text());
    const headers = rows[0] ?? [];
    const records = rows.slice(1).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ''])));
    playerStatsCache = { season, fetchedAt: Date.now(), rows: records };
  }

  const playerRows = playerStatsCache.rows.filter((row) => (
    row.season_type === 'REG' &&
    (player.position === 'DEF'
      ? row.team === player.team
      : !!player.gsisId && row.player_id === player.gsisId)
  ));
  const sum = (column: string) => playerRows.reduce((total, row) => total + numberValue(row, column), 0);
  const statsByPosition: Record<string, PlayerSeasonStat[]> = {
    QB: [
      { label: 'Passing yards', value: sum('passing_yards') },
      { label: 'Passing TDs', value: sum('passing_tds') },
      { label: 'Interceptions', value: sum('passing_interceptions') },
      { label: 'Completion rate', value: sum('attempts') > 0 ? sum('completions') / sum('attempts') * 100 : 0, format: 'percent' },
      { label: 'Completions', value: sum('completions') },
      { label: 'Attempts', value: sum('attempts') },
      { label: 'Rushing yards', value: sum('rushing_yards') },
      { label: 'Fantasy points', value: sum('fantasy_points_ppr'), format: 'decimal' },
    ],
    RB: [
      { label: 'Rushing yards', value: sum('rushing_yards') },
      { label: 'Rushing TDs', value: sum('rushing_tds') },
      { label: 'Carries', value: sum('carries') },
      { label: 'Receptions', value: sum('receptions') },
      { label: 'Receiving yards', value: sum('receiving_yards') },
      { label: 'Receiving TDs', value: sum('receiving_tds') },
      { label: 'Fantasy points', value: sum('fantasy_points_ppr'), format: 'decimal' },
    ],
    WR: [
      { label: 'Receiving yards', value: sum('receiving_yards') },
      { label: 'Receiving TDs', value: sum('receiving_tds') },
      { label: 'Receptions', value: sum('receptions') },
      { label: 'Targets', value: sum('targets') },
      { label: 'Rushing yards', value: sum('rushing_yards') },
      { label: 'Fantasy points', value: sum('fantasy_points_ppr'), format: 'decimal' },
    ],
    TE: [
      { label: 'Receiving yards', value: sum('receiving_yards') },
      { label: 'Receiving TDs', value: sum('receiving_tds') },
      { label: 'Receptions', value: sum('receptions') },
      { label: 'Targets', value: sum('targets') },
      { label: 'Fantasy points', value: sum('fantasy_points_ppr'), format: 'decimal' },
    ],
    K: [
      { label: 'Field goals made', value: sum('fg_made') },
      { label: 'Field goals attempted', value: sum('fg_att') },
      { label: 'Extra points made', value: sum('pat_made') },
      { label: 'Extra points attempted', value: sum('pat_att') },
      { label: 'Field goal rate', value: sum('fg_att') > 0 ? sum('fg_made') / sum('fg_att') * 100 : 0, format: 'percent' },
      { label: 'Longest field goal', value: Math.max(0, ...playerRows.map((row) => numberValue(row, 'fg_long'))) },
      { label: 'Fantasy points', value: sum('fantasy_points_ppr'), format: 'decimal' },
    ],
    DEF: [
      { label: 'Tackles', value: sum('def_tackles_solo') + sum('def_tackle_assists') },
      { label: 'Sacks', value: sum('def_sacks'), format: 'decimal' },
      { label: 'Interceptions', value: sum('def_interceptions') },
      { label: 'Fumbles forced', value: sum('def_fumbles_forced') },
      { label: 'Defensive TDs', value: sum('def_tds') },
    ],
  };

  return {
    season,
    games: new Set(playerRows.map((row) => row.game_id)).size,
    stats: statsByPosition[player.position] ?? [
      { label: 'Fantasy points', value: sum('fantasy_points_ppr'), format: 'decimal' },
    ],
  };
}

export async function ensurePlayerCatalog(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY, source TEXT NOT NULL DEFAULT 'nflverse', full_name TEXT NOT NULL,
      team_code TEXT, position TEXT NOT NULL, roster_status TEXT NOT NULL, jersey_number INTEGER,
      headshot_url TEXT, season INTEGER NOT NULL, gsis_id TEXT, espn_id TEXT, sleeper_id TEXT,
      is_eligible INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
      payload_hash TEXT NOT NULL, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
      UNIQUE(gsis_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS player_sync_runs (
      id TEXT PRIMARY KEY, source TEXT NOT NULL, source_version TEXT NOT NULL, season INTEGER NOT NULL,
      started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
      rows_seen INTEGER NOT NULL DEFAULT 0, rows_accepted INTEGER NOT NULL DEFAULT 0,
      rows_changed INTEGER NOT NULL DEFAULT 0, error TEXT, UNIQUE(source, source_version)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS player_sync_stage (
      sync_id TEXT NOT NULL, external_id TEXT NOT NULL, full_name TEXT NOT NULL,
      team_code TEXT, position TEXT NOT NULL, roster_status TEXT NOT NULL, jersey_number INTEGER,
      headshot_url TEXT, season INTEGER NOT NULL, gsis_id TEXT NOT NULL, espn_id TEXT,
      sleeper_id TEXT, payload_hash TEXT NOT NULL, is_eligible INTEGER NOT NULL,
      PRIMARY KEY(sync_id, external_id)
    )`),
  ]);
}

export async function syncNflversePlayers(env: CatalogBindings): Promise<SyncResult> {
  await ensurePlayerCatalog(env.DB);
  const season = getNflSeason(env.NFLVERSE_SEASON);
  const url = `https://github.com/nflverse/nflverse-data/releases/download/rosters/roster_${season}.csv`;
  const response = await fetch(url, {
    headers: { 'User-Agent': 'football-card-fantasy/player-sync' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`nflverse roster request failed with ${response.status}`);
  }

  const csv = await response.text();
  const sourceVersion = await sha256(csv);
  const existing = await env.DB.prepare(
    'SELECT id, rows_seen, rows_accepted FROM player_sync_runs WHERE source = ? AND source_version = ? AND status = ?',
  ).bind(SOURCE, sourceVersion, 'succeeded').first<{ id: string; rows_seen: number; rows_accepted: number }>();
  if (existing) {
    await backfillLegacyCards(env.DB);
    return {
      syncId: existing.id,
      season,
      sourceVersion,
      rowsSeen: existing.rows_seen,
      rowsAccepted: existing.rows_accepted,
      skipped: true,
    };
  }

  const syncId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO player_sync_runs (id, source, source_version, season, started_at, status)
     VALUES (?, ?, ?, ?, ?, 'running')`,
  ).bind(syncId, SOURCE, sourceVersion, season, startedAt).run();

  try {
    const rows = parseCsv(csv);
    const headers = rows[0] ?? [];
    const required = ['season', 'team', 'position', 'status', 'full_name', 'gsis_id'];
    if (required.some((column) => !headers.includes(column))) {
      throw new Error(`nflverse CSV is missing required columns: ${required.filter((column) => !headers.includes(column)).join(', ')}`);
    }

    const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
    const accepted = rows.slice(1)
      .map((row) => ({
        season: Number(row[indexes.season]),
        team: row[indexes.team]?.trim() ?? '',
        position: row[indexes.position]?.trim().toUpperCase() ?? '',
        status: row[indexes.status]?.trim().toUpperCase() ?? '',
        name: row[indexes.full_name]?.trim() ?? '',
        gsisId: row[indexes.gsis_id]?.trim() ?? '',
        espnId: row[indexes.espn_id]?.trim() || null,
        sleeperId: row[indexes.sleeper_id]?.trim() || null,
        jersey: Number(row[indexes.jersey_number]) || null,
        headshot: row[indexes.headshot_url]?.trim() || null,
      }))
      .filter((row) => row.season === season && row.gsisId && row.name && row.team);

    const teamCount = new Set(accepted.map((row) => row.team)).size;
    if (accepted.length < 500 || teamCount < 28) {
      throw new Error(`nflverse CSV failed quality checks (${accepted.length} rows across ${teamCount} teams)`);
    }

    await env.DB.prepare('DELETE FROM player_sync_stage WHERE sync_id = ?').bind(syncId).run();
    for (let offset = 0; offset < accepted.length; offset += 100) {
      const statements = await Promise.all(accepted.slice(offset, offset + 100).map(async (row) => {
        const payload = JSON.stringify(row);
        return env.DB.prepare(
          `INSERT INTO player_sync_stage
           (sync_id, external_id, full_name, team_code, position, roster_status, jersey_number,
            headshot_url, season, gsis_id, espn_id, sleeper_id, payload_hash, is_eligible)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sync_id, external_id) DO UPDATE SET payload_hash = excluded.payload_hash`,
        ).bind(
          syncId, row.gsisId, row.name, row.team, row.position, row.status, row.jersey,
          row.headshot, row.season, row.gsisId, row.espnId, row.sleeperId,
          await sha256(payload), ELIGIBLE_POSITIONS.has(row.position) && ELIGIBLE_STATUSES.has(row.status) ? 1 : 0,
        );
      }));
      await env.DB.batch(statements);
    }

    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE players SET active = 0, last_seen_at = last_seen_at
         WHERE source = ? AND season = ?`,
      ).bind(SOURCE, season),
      env.DB.prepare(
        `INSERT INTO players
         (id, source, full_name, team_code, position, roster_status, jersey_number, headshot_url,
          season, gsis_id, espn_id, sleeper_id, is_eligible, active, payload_hash, first_seen_at, last_seen_at)
         SELECT 'nflverse:' || external_id, 'nflverse', full_name, team_code, position, roster_status,
          jersey_number, headshot_url, season, gsis_id, espn_id, sleeper_id, is_eligible, 1,
          payload_hash, ?, ?
         FROM player_sync_stage WHERE sync_id = ?
         ON CONFLICT(gsis_id) DO UPDATE SET
          full_name = excluded.full_name, team_code = excluded.team_code, position = excluded.position,
          roster_status = excluded.roster_status, jersey_number = excluded.jersey_number,
          headshot_url = excluded.headshot_url, season = excluded.season, espn_id = excluded.espn_id,
          sleeper_id = excluded.sleeper_id, is_eligible = excluded.is_eligible, active = 1,
          payload_hash = excluded.payload_hash, last_seen_at = excluded.last_seen_at`,
      ).bind(now, now, syncId),
      env.DB.prepare(
        `INSERT INTO players
         (id, source, full_name, team_code, position, roster_status, jersey_number, headshot_url,
          season, is_eligible, active, payload_hash, first_seen_at, last_seen_at)
         SELECT 'nflverse:def:' || team_code, 'nflverse', team_code || ' Defense', team_code, 'DEF',
          'ACT', NULL, NULL, season, 1, 1,
          'team-defense:' || season || ':' || team_code, ?, ?
         FROM player_sync_stage
         WHERE sync_id = ? AND team_code IS NOT NULL
         GROUP BY team_code, season
         ON CONFLICT(id) DO UPDATE SET active = 1, last_seen_at = excluded.last_seen_at`,
      ).bind(now, now, syncId),
      env.DB.prepare('DELETE FROM player_sync_stage WHERE sync_id = ?').bind(syncId),
    ]);

    await env.DB.prepare(
      `UPDATE player_sync_runs
       SET status = 'succeeded', finished_at = ?, rows_seen = ?, rows_accepted = ?, rows_changed = ?
       WHERE id = ?`,
    ).bind(now, rows.length - 1, accepted.length, accepted.length, syncId).run();
    await backfillLegacyCards(env.DB);

    return { syncId, season, sourceVersion, rowsSeen: rows.length - 1, rowsAccepted: accepted.length, skipped: false };
  } catch (error) {
    await env.DB.prepare(
      `UPDATE player_sync_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`,
    ).bind(new Date().toISOString(), error instanceof Error ? error.message : 'Unknown sync error', syncId).run();
    throw error;
  }
}

export async function getEligiblePlayers(db: D1Database, positions: CardPosition[]): Promise<CatalogPlayer[]> {
  if (positions.length === 0) {
    return [];
  }
  const placeholders = positions.map(() => '?').join(', ');
  const rows = await db.prepare(
    `SELECT id, full_name, position, team_code, gsis_id, jersey_number, roster_status, headshot_url
     FROM players
     WHERE active = 1 AND is_eligible = 1 AND position IN (${placeholders})`,
  ).bind(...positions).all<CatalogPlayer & {
    full_name: string;
    team_code: string;
    gsis_id: string | null;
    jersey_number: number | null;
    roster_status: string;
    headshot_url: string | null;
  }>();

  return (rows.results ?? []).map((row) => ({
    id: row.id,
    name: row.full_name,
    position: row.position as CardPosition,
    team: row.team_code,
    gsisId: row.gsis_id,
    jerseyNumber: row.jersey_number,
    rosterStatus: row.roster_status,
    headshotUrl: row.headshot_url,
  }));
}

export async function getPlayerSyncStatus(db: D1Database) {
  await ensurePlayerCatalog(db);
  const latest = await db.prepare(
    `SELECT id, season, status, started_at, finished_at, rows_seen, rows_accepted, rows_changed, error
     FROM player_sync_runs WHERE source = ? ORDER BY started_at DESC LIMIT 1`,
  ).bind(SOURCE).first();
  const catalog = await db.prepare(
    'SELECT COUNT(*) AS count, MAX(last_seen_at) AS last_seen_at FROM players WHERE active = 1 AND is_eligible = 1',
  ).first();
  return { latest, catalog };
}

export async function backfillLegacyCards(db: D1Database) {
  const teamRows = await db.prepare('SELECT id, roster_json, lineup_json, pending_booster_json FROM teams').all<any>();
  const playerRows = await db.prepare(
    'SELECT id, full_name, position, team_code, gsis_id, jersey_number, roster_status, headshot_url FROM players WHERE active = 1',
  ).all<{
    id: string;
    full_name: string;
    position: string;
    team_code: string | null;
    gsis_id: string | null;
    jersey_number: number | null;
    roster_status: string;
    headshot_url: string | null;
  }>();
  const players = playerRows.results ?? [];
  let cardsUpdated = 0;

  const backfillCards = (cards: Array<Record<string, unknown>>) => cards.map((card) => {
    const matches = players.filter(
      (player) => player.full_name === card.name && player.position === card.position,
    );
    if (matches.length !== 1) {
      return card;
    }

    const enriched = {
      ...card,
      playerId: matches[0].id,
      gsisId: matches[0].gsis_id ?? undefined,
      team: matches[0].team_code ?? card.team,
      jerseyNumber: matches[0].jersey_number ?? undefined,
      rosterStatus: matches[0].roster_status,
      headshotUrl: matches[0].headshot_url ?? undefined,
    };
    if (JSON.stringify(enriched) !== JSON.stringify(card)) {
      cardsUpdated += 1;
    }
    return enriched;
  });

  const statements: D1PreparedStatement[] = [];
  for (const row of teamRows.results ?? []) {
    const roster = backfillCards(JSON.parse(row.roster_json ?? '[]'));
    const lineup = backfillCards(JSON.parse(row.lineup_json ?? '[]'));
    const booster = backfillCards(JSON.parse(row.pending_booster_json ?? '[]'));
    if (cardsUpdated > 0) {
      statements.push(
        db.prepare(
          'UPDATE teams SET roster_json = ?, lineup_json = ?, pending_booster_json = ? WHERE id = ?',
        ).bind(JSON.stringify(roster), JSON.stringify(lineup), JSON.stringify(booster), row.id),
      );
    }
    cardsUpdated = 0;
  }

  for (let offset = 0; offset < statements.length; offset += 100) {
    await db.batch(statements.slice(offset, offset + 100));
  }

  return { teamsUpdated: statements.length };
}
