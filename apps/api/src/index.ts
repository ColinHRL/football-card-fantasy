import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  calculateLineupScore,
  computeStandings,
  generateBoosterPack,
  getDropRestriction,
  generatePlayoffRound,
  generateSchedule,
  generateStarterDeck,
  isTradeValid,
  isValidRoster,
  type League,
  type Team,
  type TradeOffer,
} from './lib/domain';
import {
  ensurePlayerCatalog,
  getEligiblePlayers,
  getPlayerSeasonStats,
  getPlayerSyncStatus,
  syncNflversePlayers,
} from './lib/playerCatalog';

type Bindings = {
  DB: D1Database;
  AUTH_SECRET?: string;
  NFLVERSE_SEASON?: string;
};

type User = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
};

const app = new Hono<{ Bindings: Bindings }>();
app.use('*', cors());

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

app.onError((error, c) => {
  if (error instanceof HttpError) {
    return c.json({ error: error.message }, error.status as 401 | 403 | 404 | 409 | 500);
  }

  return c.json({ error: error instanceof Error ? error.message : 'Request failed.' }, 500);
});

const DEFAULT_AUTH_SECRET = 'football-card-fantasy-dev-secret';
const PASSWORD_ITERATIONS = 100_000;
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

async function sha256Hex(value: string) {
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

async function createPasswordHash(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PASSWORD_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  );
  return `pbkdf2$v1$${PASSWORD_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, storedHash: string) {
  if (!storedHash.startsWith('pbkdf2$')) {
    return storedHash === await sha256Hex(password);
  }

  const [, version, iterationText, saltText, expectedText] = storedHash.split('$');
  const iterations = Number(iterationText);
  if (version !== 'v1' || !Number.isSafeInteger(iterations) || iterations <= 0 || !saltText || !expectedText) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const actual = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: base64UrlToBytes(saltText), iterations, hash: 'SHA-256' },
    key,
    256,
  ));
  const expected = base64UrlToBytes(expectedText);

  return actual.length === expected.length && actual.every((byte, index) => byte === expected[index]);
}

function getAuthSecret(env: Bindings, requestUrl: string) {
  if (env.AUTH_SECRET) {
    return env.AUTH_SECRET;
  }

  const hostname = new URL(requestUrl).hostname;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return DEFAULT_AUTH_SECRET;
  }

  throw new Error('AUTH_SECRET must be configured for deployed environments');
}

async function signSession(encodedPayload: string, secret: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload));
  return bytesToBase64Url(new Uint8Array(signature));
}

async function buildToken(user: User, secret: string) {
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
    userId: user.id,
    email: user.email,
    expiresAt: Date.now() + SESSION_DURATION_MS,
  })));
  return `${payload}.${await signSession(payload, secret)}`;
}

async function parseToken(token: string, secret: string) {
  try {
    const [payloadText, signature] = token.split('.');
    if (!payloadText || !signature || signature !== await signSession(payloadText, secret)) {
      return null;
    }

    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadText)));
    if (typeof payload.expiresAt !== 'number' || payload.expiresAt <= Date.now()) {
      return null;
    }

    return {
      userId: payload.userId,
      email: payload.email,
    };
  } catch {
    return null;
  }
}

async function ensureDatabase(db: D1Database | undefined) {
  if (!db) {
    throw new Error('D1 database is not configured');
  }

  const statements = [
    `CREATE TABLE IF NOT EXISTS leagues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      commissioner_name TEXT NOT NULL,
      invites_json TEXT NOT NULL DEFAULT '[]',
      schedule_json TEXT NOT NULL DEFAULT '[]',
      settings_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL,
      name TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      owner_user_id TEXT,
      is_computer INTEGER NOT NULL DEFAULT 0,
      roster_json TEXT NOT NULL,
      lineup_json TEXT NOT NULL DEFAULT '[]',
      pending_booster_json TEXT,
      UNIQUE(league_id, name)
    )`,
    `CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL,
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL,
      from_team_id TEXT NOT NULL,
      to_team_id TEXT NOT NULL,
      offered_cards_json TEXT NOT NULL,
      requested_cards_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS league_members (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      joined_at TEXT NOT NULL,
      UNIQUE(league_id, user_id)
    )`,
  ];

  for (const statement of statements) {
    await db.prepare(statement).run();
  }

  const teamInfo = await db.prepare('PRAGMA table_info(teams)').all<any>();
  const hasLineupColumn = (teamInfo.results ?? []).some((column) => column.name === 'lineup_json');
  if (!hasLineupColumn) {
    await db.prepare('ALTER TABLE teams ADD COLUMN lineup_json TEXT NOT NULL DEFAULT "[]"').run();
  }
  const hasOwnerColumn = (teamInfo.results ?? []).some((column) => column.name === 'owner_user_id');
  if (!hasOwnerColumn) {
    await db.prepare('ALTER TABLE teams ADD COLUMN owner_user_id TEXT').run();
  }
  const hasComputerColumn = (teamInfo.results ?? []).some((column) => column.name === 'is_computer');
  if (!hasComputerColumn) {
    await db.prepare('ALTER TABLE teams ADD COLUMN is_computer INTEGER NOT NULL DEFAULT 0').run();
  }
  await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_one_per_user ON teams(league_id, owner_user_id) WHERE owner_user_id IS NOT NULL').run();

  const leagueInfo = await db.prepare('PRAGMA table_info(leagues)').all<any>();
  const hasSettingsColumn = (leagueInfo.results ?? []).some((column) => column.name === 'settings_json');
  if (!hasSettingsColumn) {
    await db.prepare('ALTER TABLE leagues ADD COLUMN settings_json TEXT NOT NULL DEFAULT "{}"').run();
  }
}

async function getUserByEmail(db: D1Database, email: string): Promise<User | null> {
  const row = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email.toLowerCase()).first<any>();
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
  };
}

async function getUserById(db: D1Database, userId: string): Promise<User | null> {
  const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<any>();
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
  };
}

async function serializeLeagueRow(db: D1Database, row: any): Promise<League> {
  const teamRows = await db.prepare('SELECT * FROM teams WHERE league_id = ? ORDER BY name').bind(row.id).all<any>();
  const inviteRows = await db.prepare('SELECT email FROM invites WHERE league_id = ? ORDER BY created_at DESC').bind(row.id).all<any>();
  const settings = JSON.parse(row.settings_json ?? '{}');
  const teams = (teamRows.results ?? []).map((teamRow) => ({
    id: teamRow.id,
    leagueId: teamRow.league_id,
    name: teamRow.name,
    ownerName: teamRow.owner_name,
    ownerUserId: teamRow.owner_user_id ?? undefined,
    isComputer: teamRow.is_computer === 1,
    cards: JSON.parse(teamRow.roster_json ?? '[]'),
    lineup: JSON.parse(teamRow.lineup_json ?? '[]'),
    pendingBooster: JSON.parse(teamRow.pending_booster_json ?? '[]'),
  } as Team));

  const schedule = JSON.parse(row.schedule_json ?? '[]');

  return {
    id: row.id,
    name: row.name,
    commissionerName: row.commissioner_name,
    invites: (inviteRows.results ?? []).map((entry) => entry.email),
    teams,
    schedule,
    currentWeek: Number(settings.currentWeek ?? 1),
    seasonStatus: settings.seasonStatus === 'complete'
      ? 'complete'
      : settings.seasonStatus === 'playoffs'
        ? 'playoffs'
        : settings.seasonStatus === 'active'
          ? 'active'
          : 'setup',
    updatedAt: row.updated_at,
  };
}

async function ensureLeague(db: D1Database, leagueId: string): Promise<League> {
  const leagueRow = await db.prepare('SELECT * FROM leagues WHERE id = ?').bind(leagueId).first<any>();

  if (!leagueRow) {
    throw new Error('League not found');
  }

  return serializeLeagueRow(db, leagueRow);
}

async function saveLeague(db: D1Database, league: League) {
  const existing = await db.prepare('SELECT settings_json FROM leagues WHERE id = ?').bind(league.id).first<{ settings_json: string }>();
  const existingSettings = JSON.parse(existing?.settings_json ?? '{}');
  await db.prepare(
    'UPDATE leagues SET name = ?, commissioner_name = ?, invites_json = ?, schedule_json = ?, settings_json = ?, updated_at = ? WHERE id = ?',
  )
    .bind(
      league.name,
      league.commissionerName,
      JSON.stringify(league.invites),
      JSON.stringify(league.schedule),
      JSON.stringify({ ...existingSettings, currentWeek: league.currentWeek ?? 1, seasonStatus: league.seasonStatus ?? 'setup' }),
      league.updatedAt,
      league.id,
    )
    .run();
}

function createInviteToken() {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', '');
}

async function ensureInviteToken(db: D1Database, leagueId: string) {
  const row = await db.prepare('SELECT settings_json FROM leagues WHERE id = ?').bind(leagueId).first<{ settings_json: string }>();
  if (!row) {
    throw new HttpError(404, 'League not found');
  }

  const settings = JSON.parse(row.settings_json ?? '{}');
  if (typeof settings.inviteToken === 'string' && settings.inviteToken.length >= 32) {
    return settings.inviteToken as string;
  }

  const inviteToken = createInviteToken();
  await db.prepare('UPDATE leagues SET settings_json = ? WHERE id = ?')
    .bind(JSON.stringify({ ...settings, inviteToken }), leagueId)
    .run();
  return inviteToken;
}

async function saveTeam(db: D1Database, leagueId: string, team: Team) {
  await db.prepare(
    `INSERT INTO teams (id, league_id, name, owner_name, owner_user_id, is_computer, roster_json, lineup_json, pending_booster_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       owner_name = excluded.owner_name,
       owner_user_id = excluded.owner_user_id,
       is_computer = excluded.is_computer,
       roster_json = excluded.roster_json,
       lineup_json = excluded.lineup_json,
       pending_booster_json = excluded.pending_booster_json`,
  )
    .bind(team.id, leagueId, team.name, team.ownerName, team.ownerUserId ?? null, team.isComputer ? 1 : 0, JSON.stringify(team.cards), JSON.stringify(team.lineup ?? []), JSON.stringify(team.pendingBooster ?? []))
    .run();
}

function setComputerLineup(team: Team) {
  if (!team.isComputer) {
    return;
  }

  team.lineup = [...team.cards]
    .sort((left, right) => calculateLineupScore([right]) - calculateLineupScore([left]))
    .slice(0, 7);
}

async function ensureTeam(league: League, teamId: string) {
  const team = league.teams.find((candidate) => candidate.id === teamId);
  if (!team) {
    throw new Error('Team not found');
  }

  return team;
}

function ensureTeamOwner(team: Team, userId: string) {
  if (team.isComputer) {
    throw new HttpError(403, 'Computer teams are automated and cannot be controlled by users');
  }

  if (team.ownerUserId !== userId) {
    throw new HttpError(403, 'You can only manage your own team');
  }
}

async function requireUser(c: any): Promise<User> {
  const authHeader = c.req.header('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    throw new HttpError(401, 'Authentication required');
  }

  const session = await parseToken(token, getAuthSecret(c.env, c.req.url));
  if (!session) {
    throw new HttpError(401, 'Invalid session token');
  }

  const user = await getUserById(c.env.DB, session.userId);
  if (!user) {
    throw new HttpError(401, 'User not found');
  }

  return user;
}

async function ensureUserLeagueMembership(db: D1Database, userId: string, leagueId: string) {
  const membership = await db.prepare('SELECT * FROM league_members WHERE league_id = ? AND user_id = ?').bind(leagueId, userId).first<any>();
  if (!membership) {
    throw new HttpError(403, 'You are not a member of this league');
  }

  return membership;
}

async function ensureLeagueCommissioner(db: D1Database, userId: string, leagueId: string) {
  const membership = await ensureUserLeagueMembership(db, userId, leagueId);
  if (membership.role !== 'commissioner') {
    throw new HttpError(403, 'Only the league commissioner can manage this league');
  }
}

app.use('*', async (c, next) => {
  try {
    await ensureDatabase(c.env.DB);
    await ensurePlayerCatalog(c.env.DB);
    await next();
  } catch (error) {
    if (error instanceof HttpError) {
      const status = error.status as 401 | 403 | 500;
      return c.json({ error: error.message }, status);
    }

    const message = error instanceof Error ? error.message : 'Database unavailable';
    return c.json({ error: message }, 500);
  }
});

app.get('/api/health', (c) => c.json({ ok: true, app: 'football-card-fantasy' }));

app.get('/api/player-data/status', async (c) => {
  return c.json(await getPlayerSyncStatus(c.env.DB));
});

app.get('/api/player-data/stats', async (c) => {
  await requireUser(c);
  const gsisId = c.req.query('gsisId')?.trim() || undefined;
  const position = c.req.query('position')?.trim().toUpperCase();
  const team = c.req.query('team')?.trim().toUpperCase();
  if (!position || !team || !['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].includes(position) || (position !== 'DEF' && !gsisId)) {
    return c.json({ error: 'A valid player identity is required.' }, 400);
  }

  try {
    return c.json(await getPlayerSeasonStats(c.env, { gsisId, position, team }));
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unable to load player stats.' }, 502);
  }
});

app.post('/api/player-data/sync', async (c) => {
  const user = await requireUser(c);
  const commissioner = await c.env.DB.prepare(
    `SELECT id FROM league_members WHERE user_id = ? AND role = 'commissioner' LIMIT 1`,
  ).bind(user.id).first();
  if (!commissioner) {
    return c.json({ error: 'Only a league commissioner can trigger a player sync.' }, 403);
  }

  return c.json(await syncNflversePlayers(c.env));
});

app.get('/api/leagues', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare(
    `SELECT l.*
     FROM leagues l
     INNER JOIN league_members lm ON lm.league_id = l.id
     WHERE lm.user_id = ?
     ORDER BY l.updated_at DESC`,
  ).bind(user.id).all<any>();
  const leagues = await Promise.all((rows.results ?? []).map((row) => serializeLeagueRow(c.env.DB, row)));

  return c.json(leagues);
});

app.get('/api/users/me', async (c) => {
  try {
    const user = await requireUser(c);
    return c.json({ user });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unknown user error' }, 401);
  }
});

app.get('/api/me/leagues', async (c) => {
  try {
    const user = await requireUser(c);
    const rows = await c.env.DB.prepare(
      `SELECT l.*
       FROM leagues l
       INNER JOIN league_members lm ON lm.league_id = l.id
       WHERE lm.user_id = ?
       ORDER BY l.updated_at DESC`,
    ).bind(user.id).all<any>();

    const leagues = await Promise.all((rows.results ?? []).map((row) => serializeLeagueRow(c.env.DB, row)));

    return c.json(leagues);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unknown auth error' }, 401);
  }
});

app.get('/api/me/invites', async (c) => {
  try {
    const user = await requireUser(c);
    const rows = await c.env.DB.prepare(
      `SELECT i.id AS invite_id, i.league_id, i.email, i.status, l.*
       FROM invites i
       INNER JOIN leagues l ON l.id = i.league_id
       WHERE lower(i.email) = ?
       ORDER BY i.created_at DESC`,
    ).bind(user.email.toLowerCase()).all<any>();

    const invites = await Promise.all((rows.results ?? []).map(async (row) => {
      const league = await serializeLeagueRow(c.env.DB, row);
      return {
        id: row.invite_id,
        leagueId: row.league_id,
        email: row.email,
        status: row.status,
        league,
      };
    }));

    return c.json(invites);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unknown auth error' }, 401);
  }
});

app.get('/api/leagues/:leagueId/members', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);

  const rows = await c.env.DB.prepare(
    `SELECT lm.id, lm.league_id, lm.user_id, lm.role, lm.joined_at, u.name, u.email
     FROM league_members lm
     INNER JOIN users u ON u.id = lm.user_id
     WHERE lm.league_id = ?
     ORDER BY lm.joined_at ASC`,
  ).bind(league.id).all<any>();

  return c.json((rows.results ?? []).map((row) => ({
    id: row.id,
    leagueId: row.league_id,
    userId: row.user_id,
    role: row.role,
    joinedAt: row.joined_at,
    name: row.name,
    email: row.email,
  })));
});

app.get('/api/leagues/:leagueId/invites', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);

  const rows = await c.env.DB.prepare(
    `SELECT id, league_id, email, status, created_at
     FROM invites
     WHERE league_id = ?
     ORDER BY created_at DESC`,
  ).bind(league.id).all<any>();

  return c.json((rows.results ?? []).map((row) => ({
    id: row.id,
    leagueId: row.league_id,
    email: row.email,
    status: row.status,
    createdAt: row.created_at,
  })));
});

app.delete('/api/leagues/:leagueId/invites/:inviteId', async (c) => {
  try {
    const user = await requireUser(c);
    const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);

    const inviteId = c.req.param('inviteId');
    const existingInvite = await c.env.DB.prepare('SELECT id FROM invites WHERE id = ? AND league_id = ?').bind(inviteId, league.id).first<any>();
    if (!existingInvite) {
     return c.json({ error: 'Invite not found.' }, 404);
    }

    await c.env.DB.prepare('DELETE FROM invites WHERE id = ?').bind(inviteId).run();
    return c.json({ deleted: true, inviteId });
  } catch (error) {
    if (error instanceof HttpError) {
     return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Invite removal failed.' }, 500);
  }
});

app.post('/api/auth/register', async (c) => {
  const payload = await c.req.json<{ name: string; email: string; password: string }>();
  const name = payload?.name?.trim();
  const email = payload?.email?.trim().toLowerCase();
  const password = payload?.password ?? '';

  if (!name || !email || !password) {
    return c.json({ error: 'Name, email, and password are required.' }, 400);
  }

  if (password.length < 8) {
    return c.json({ error: 'Password must contain at least 8 characters.' }, 400);
  }

  const existingUser = await getUserByEmail(c.env.DB, email);
  if (existingUser) {
    return c.json({ error: 'A user with that email already exists.' }, 409);
  }

  const user: User = {
    id: crypto.randomUUID(),
    name,
    email,
    createdAt: new Date().toISOString(),
  };

  const passwordHash = await createPasswordHash(password);
  await c.env.DB.prepare(
    'INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(user.id, name, email, passwordHash, user.createdAt)
    .run();

  const token = await buildToken(user, getAuthSecret(c.env, c.req.url));
  return c.json({ user, token }, 201);
});

app.post('/api/auth/login', async (c) => {
  const payload = await c.req.json<{ email: string; password: string }>();
  const email = payload?.email?.trim().toLowerCase();

  if (!email || !payload?.password) {
    return c.json({ error: 'Email and password are required.' }, 400);
  }

  const user = await getUserByEmail(c.env.DB, email);
  if (!user) {
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  const storedRow = await c.env.DB.prepare('SELECT password_hash FROM users WHERE email = ?').bind(email).first<{ password_hash: string }>();
  if (!storedRow || !await verifyPassword(payload.password, storedRow.password_hash)) {
    return c.json({ error: 'Invalid email or password.' }, 401);
  }

  if (!storedRow.password_hash.startsWith('pbkdf2$')) {
    await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(await createPasswordHash(payload.password), user.id)
      .run();
  }

  const token = await buildToken(user, getAuthSecret(c.env, c.req.url));
  return c.json({ user, token });
});

app.get('/api/leagues/:leagueId', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);
  return c.json(league);
});

app.post('/api/leagues', async (c) => {
  try {
    const user = await requireUser(c);
    const payload = await c.req.json<{ name: string; commissionerName?: string }>();
    const name = payload?.name?.trim();
    const commissionerName = (payload?.commissionerName ?? user.name).trim();

    if (!name) {
      return c.json({ error: 'League name is required.' }, 400);
    }

    const league: League = {
      id: crypto.randomUUID(),
      name,
      commissionerName,
      invites: [],
      teams: [],
      schedule: [],
      currentWeek: 1,
      seasonStatus: 'setup',
      updatedAt: new Date().toISOString(),
    };

    await c.env.DB.prepare(
      'INSERT INTO leagues (id, name, commissioner_name, invites_json, schedule_json, settings_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(league.id, league.name, league.commissionerName, JSON.stringify([]), JSON.stringify([]), JSON.stringify({ currentWeek: league.currentWeek, seasonStatus: league.seasonStatus, inviteToken: createInviteToken() }), league.updatedAt)
      .run();

    await c.env.DB.prepare(
      'INSERT INTO league_members (id, league_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(crypto.randomUUID(), league.id, user.id, 'commissioner', new Date().toISOString())
      .run();

    return c.json(league, 201);
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'League creation failed.' }, 500);
  }
});

app.post('/api/leagues/:leagueId/join', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  const inviteMatch = league.invites.some((email) => email.toLowerCase() === user.email.toLowerCase());

  if (!inviteMatch) {
    return c.json({ error: 'You do not have an active invite for this league.' }, 403);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM league_members WHERE league_id = ? AND user_id = ?').bind(league.id, user.id).first<any>();
  if (!existing) {
    await c.env.DB.prepare(
      'INSERT INTO league_members (id, league_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(crypto.randomUUID(), league.id, user.id, 'member', new Date().toISOString())
      .run();
  }

  const inviteRow = await c.env.DB.prepare('SELECT id FROM invites WHERE league_id = ? AND lower(email) = ?').bind(league.id, user.email.toLowerCase()).first<any>();
  if (inviteRow) {
    await c.env.DB.prepare('UPDATE invites SET status = ? WHERE id = ?').bind('accepted', inviteRow.id).run();
  }

  return c.json({ joined: true, leagueId: league.id, status: 'accepted' });
});

app.get('/api/leagues/:leagueId/invite-link', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureLeagueCommissioner(c.env.DB, user.id, league.id);
  const token = await ensureInviteToken(c.env.DB, league.id);

  return c.json({ leagueId: league.id, leagueName: league.name, token });
});

app.get('/api/invites/:token', async (c) => {
  const token = c.req.param('token');
  const rows = await c.env.DB.prepare('SELECT id, name, commissioner_name, settings_json FROM leagues').all<any>();
  const row = (rows.results ?? []).find((candidate) => {
    const settings = JSON.parse(candidate.settings_json ?? '{}');
    return settings.inviteToken === token;
  });

  if (!row) {
    return c.json({ error: 'This invite link is invalid or no longer available.' }, 404);
  }

  return c.json({
    leagueId: row.id,
    leagueName: row.name,
    commissionerName: row.commissioner_name,
  });
});

app.post('/api/invites/:token/join', async (c) => {
  const user = await requireUser(c);
  const token = c.req.param('token');
  const rows = await c.env.DB.prepare('SELECT id, settings_json FROM leagues').all<any>();
  const row = (rows.results ?? []).find((candidate) => {
    const settings = JSON.parse(candidate.settings_json ?? '{}');
    return settings.inviteToken === token;
  });

  if (!row) {
    return c.json({ error: 'This invite link is invalid or no longer available.' }, 404);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM league_members WHERE league_id = ? AND user_id = ?').bind(row.id, user.id).first<any>();
  if (!existing) {
    await c.env.DB.prepare(
      'INSERT INTO league_members (id, league_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(crypto.randomUUID(), row.id, user.id, 'member', new Date().toISOString())
      .run();
  }

  return c.json({ joined: true, leagueId: row.id, status: existing ? 'already-joined' : 'accepted' });
});

app.post('/api/leagues/:leagueId/invites', async (c) => {
  try {
    const user = await requireUser(c);
    const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);

    const payload = await c.req.json<{ email: string }>();
    const email = payload?.email?.trim();

    if (!email) {
      return c.json({ error: 'Invite email is required.' }, 400);
    }

    const existingInvite = await c.env.DB.prepare('SELECT id, status FROM invites WHERE league_id = ? AND email = ?').bind(league.id, email.toLowerCase()).first<any>();
    if (!existingInvite) {
      await c.env.DB.prepare(
        'INSERT INTO invites (id, league_id, email, status, created_at) VALUES (?, ?, ?, ?, ?)',
      )
        .bind(crypto.randomUUID(), league.id, email.toLowerCase(), 'pending', new Date().toISOString())
        .run();
    } else if (existingInvite.status === 'accepted') {
      return c.json({ error: 'That invite has already been accepted.' }, 409);
    }

    const updatedLeague = await ensureLeague(c.env.DB, league.id);
    return c.json({ email, leagueId: updatedLeague.id, status: 'pending' });
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Invite failed.' }, 500);
  }
});

app.post('/api/leagues/:leagueId/teams', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);

  const payload = await c.req.json<{ name: string; ownerName?: string; isComputer?: boolean }>();
  const name = payload?.name?.trim();
  const isComputer = payload?.isComputer === true;
  const ownerName = isComputer ? 'Computer' : user.name;

  if (!name) {
    return c.json({ error: 'Team name is required.' }, 400);
  }

  if (league.teams.some((team) => team.name.toLowerCase() === name.toLowerCase())) {
    return c.json({ error: 'A team with that name already exists in the league.' }, 409);
  }

  if (isComputer) {
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);
  } else if (league.teams.some((team) => !team.isComputer && team.ownerUserId === user.id)) {
    return c.json({ error: 'You already own a team in this league.' }, 409);
  }

  let catalogPlayers = await getEligiblePlayers(c.env.DB, ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
  if (catalogPlayers.length === 0) {
    await syncNflversePlayers(c.env);
    catalogPlayers = await getEligiblePlayers(c.env.DB, ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
  }

  const team: Team = {
    id: crypto.randomUUID(),
    leagueId: league.id,
    name,
    ownerName,
    ownerUserId: isComputer ? undefined : user.id,
    isComputer,
    cards: generateStarterDeck(catalogPlayers),
    lineup: [],
    pendingBooster: [],
  };
  setComputerLineup(team);

  await saveTeam(c.env.DB, league.id, team);
  league.teams.push(team);
  league.updatedAt = new Date().toISOString();
  await saveLeague(c.env.DB, league);
  return c.json(team, 201);
});

app.post('/api/leagues/:leagueId/schedule', async (c) => {
  try {
    const user = await requireUser(c);
    const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);

    if (league.teams.length < 2) {
      return c.json({ error: 'At least two teams are required to generate a schedule.' }, 400);
    }

    league.schedule = generateSchedule(league.teams);
    league.currentWeek = 1;
    league.seasonStatus = 'active';
    league.updatedAt = new Date().toISOString();
    await saveLeague(c.env.DB, league);
    return c.json(league.schedule);
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Schedule generation failed.' }, 500);
  }
});

app.get('/api/leagues/:leagueId/standings', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);

  return c.json(computeStandings(league.teams, league.schedule));
});

app.post('/api/leagues/:leagueId/matches/:matchId/result', async (c) => {
  try {
    const user = await requireUser(c);
    const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);

    const payload = await c.req.json<{ winnerTeamId: string }>();
    const match = league.schedule.find((candidate) => candidate.id === c.req.param('matchId'));

    if (!match) {
      return c.json({ error: 'Match not found.' }, 404);
    }

    if (payload?.winnerTeamId !== match.homeTeamId && payload?.winnerTeamId !== match.awayTeamId) {
      return c.json({ error: 'Winner must be one of the matchup teams.' }, 400);
    }

    if (match.week !== league.currentWeek) {
      return c.json({ error: 'Only matches from the current week can be resolved.' }, 409);
    }

    match.winner = payload.winnerTeamId;
    match.resolvedAt = new Date().toISOString();
    league.updatedAt = new Date().toISOString();
    await saveLeague(c.env.DB, league);

    return c.json(match);
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Match result update failed.' }, 500);
  }
});

app.post('/api/leagues/:leagueId/resolve-week', async (c) => {
  try {
    const user = await requireUser(c);
    const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);

    const resolvedMatches: Array<{ matchId: string; homeTeamId: string; awayTeamId: string; homeScore: number; awayScore: number; winner: string }> = [];
    const currentMatches = league.schedule.filter((match) => match.week === league.currentWeek);

    if (currentMatches.length === 0) {
      return c.json({ error: 'There are no matches in the current week.' }, 409);
    }

    for (const match of currentMatches) {
      if (match.winner) {
        continue;
      }

      const homeTeam = league.teams.find((team) => team.id === match.homeTeamId);
      const awayTeam = league.teams.find((team) => team.id === match.awayTeamId);
      if (!homeTeam || !awayTeam) {
        continue;
      }

      setComputerLineup(homeTeam);
      setComputerLineup(awayTeam);
      if (homeTeam.isComputer) {
        await saveTeam(c.env.DB, league.id, homeTeam);
      }
      if (awayTeam.isComputer) {
        await saveTeam(c.env.DB, league.id, awayTeam);
      }

      if (homeTeam.lineup.length === 0 || awayTeam.lineup.length === 0) {
        return c.json({ error: 'Every team in the current week must submit a lineup first.' }, 409);
      }

      const homeScore = calculateLineupScore(homeTeam.lineup);
      const awayScore = calculateLineupScore(awayTeam.lineup);
      const winner = homeScore >= awayScore ? match.homeTeamId : match.awayTeamId;

      match.winner = winner;
      match.homeScore = homeScore;
      match.awayScore = awayScore;
      match.resolvedAt = new Date().toISOString();
      resolvedMatches.push({
        matchId: match.id,
        homeTeamId: match.homeTeamId,
        awayTeamId: match.awayTeamId,
        homeScore,
        awayScore,
        winner,
      });
    }

    league.updatedAt = new Date().toISOString();
    await saveLeague(c.env.DB, league);

    return c.json({
      resolved: resolvedMatches.length,
      matches: resolvedMatches,
      standings: computeStandings(league.teams, league.schedule),
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Week resolution failed.' }, 500);
  }
});

app.post('/api/leagues/:leagueId/advance-season', async (c) => {
  try {
    const user = await requireUser(c);
    const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
    await ensureLeagueCommissioner(c.env.DB, user.id, league.id);

    const currentMatches = league.schedule.filter((match) => match.week === league.currentWeek);
    if (currentMatches.length === 0 || currentMatches.some((match) => !match.winner)) {
      return c.json({ error: 'Resolve every match in the current week before advancing.' }, 409);
    }

    const regularMatches = league.schedule.filter((match) => match.phase !== 'playoff');
    const maxRegularWeek = regularMatches.length > 0
      ? Math.max(...regularMatches.map((match) => Number(match.week) || 1))
      : 0;
    let nextWeek = league.currentWeek + 1;

    if (league.seasonStatus === 'active' && league.currentWeek < maxRegularWeek) {
      league.currentWeek = nextWeek;
    } else if (league.seasonStatus === 'active' && league.currentWeek >= maxRegularWeek) {
      const standings = computeStandings(league.teams, league.schedule);
      const playoffTeams = standings.slice(0, Math.min(4, standings.length)).map((standing) =>
        league.teams.find((team) => team.id === standing.teamId),
      ).filter(Boolean);
      const finalists = playoffTeams.length >= 4 ? playoffTeams.slice(0, 4) : playoffTeams.slice(0, 2);
      const playoffRound = playoffTeams.length >= 4
        ? generatePlayoffRound(finalists as Team[], nextWeek)
        : generatePlayoffRound(finalists as Team[], nextWeek, true);

      if (playoffRound.length === 0) {
        return c.json({ error: 'At least two teams are required to begin the playoffs.' }, 409);
      }

      league.schedule.push(...playoffRound);
      league.currentWeek = nextWeek;
      league.seasonStatus = 'playoffs';
    } else if (league.seasonStatus === 'playoffs' && currentMatches.length > 1) {
      const finalists = currentMatches.map((match) => league.teams.find((team) => team.id === match.winner)).filter(Boolean);
      league.schedule.push(...generatePlayoffRound(finalists as Team[], nextWeek, true));
      league.currentWeek = nextWeek;
    } else if (league.seasonStatus === 'playoffs') {
      league.seasonStatus = 'complete';
    } else {
      return c.json({ error: 'The season cannot be advanced in its current state.' }, 409);
    }

    for (const team of league.teams) {
      team.lineup = [];
      setComputerLineup(team);
      await saveTeam(c.env.DB, league.id, team);
    }

    league.updatedAt = new Date().toISOString();
    await saveLeague(c.env.DB, league);

    return c.json({
      currentWeek: league.currentWeek,
      seasonStatus: league.seasonStatus,
      maxWeek: Math.max(...league.schedule.map((match) => Number(match.week) || 1), 1),
      standings: computeStandings(league.teams, league.schedule),
      championTeamId: league.seasonStatus === 'complete' ? currentMatches[0]?.winner : undefined,
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Season advance failed.' }, 500);
  }
});

app.post('/api/teams/:teamId/lineup', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare('SELECT * FROM leagues ORDER BY updated_at DESC').all<any>();
  let matchedLeague: League | null = null;

  for (const row of rows.results ?? []) {
    const maybe = await ensureLeague(c.env.DB, row.id);
    if (maybe.teams.some((team) => team.id === c.req.param('teamId'))) {
      await ensureUserLeagueMembership(c.env.DB, user.id, maybe.id);
      matchedLeague = maybe;
      break;
    }
  }

  if (!matchedLeague) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = await ensureTeam(matchedLeague, c.req.param('teamId'));
  ensureTeamOwner(team, user.id);
  const payload = await c.req.json<{ selectedCardIds: string[] }>();
  const selectedCardIds = Array.from(new Set(payload?.selectedCardIds ?? []));

  if (selectedCardIds.length > 7) {
    return c.json({ error: 'A weekly lineup can include at most 7 cards.' }, 400);
  }

  const lineupCards = team.cards.filter((card) => selectedCardIds.includes(card.id));
  if (lineupCards.length !== selectedCardIds.length) {
    return c.json({ error: 'Every lineup pick must belong to the team roster.' }, 400);
  }

  team.lineup = lineupCards;
  matchedLeague.updatedAt = new Date().toISOString();
  await saveTeam(c.env.DB, matchedLeague.id, team);
  await saveLeague(c.env.DB, matchedLeague);
  return c.json({ teamId: team.id, lineup: team.lineup });
});

app.post('/api/teams/:teamId/booster', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare('SELECT * FROM leagues ORDER BY updated_at DESC').all<any>();
  let matchedLeague: League | null = null;

  for (const row of rows.results ?? []) {
    const maybe = await ensureLeague(c.env.DB, row.id);
    if (maybe.teams.some((team) => team.id === c.req.param('teamId'))) {
      await ensureUserLeagueMembership(c.env.DB, user.id, maybe.id);
      matchedLeague = maybe;
      break;
    }
  }

  if (!matchedLeague) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = await ensureTeam(matchedLeague, c.req.param('teamId'));
  ensureTeamOwner(team, user.id);
  if (team.pendingBooster.length > 0) {
    return c.json({ error: 'Resolve the pending booster before opening another one.' }, 409);
  }
  const catalogPlayers = await getEligiblePlayers(c.env.DB, ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
  if (catalogPlayers.length === 0) {
    return c.json({ error: 'Player catalog is unavailable. Sync player data and try again.' }, 503);
  }
  const booster = generateBoosterPack(catalogPlayers);
  team.pendingBooster = booster;
  matchedLeague.updatedAt = new Date().toISOString();
  await saveTeam(c.env.DB, matchedLeague.id, team);
  await saveLeague(c.env.DB, matchedLeague);
  return c.json({ teamId: team.id, booster });
});

app.post('/api/teams/:teamId/cards/discard', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare('SELECT * FROM leagues ORDER BY updated_at DESC').all<any>();
  let matchedLeague: League | null = null;

  for (const row of rows.results ?? []) {
    const maybe = await ensureLeague(c.env.DB, row.id);
    if (maybe.teams.some((team) => team.id === c.req.param('teamId'))) {
      await ensureUserLeagueMembership(c.env.DB, user.id, maybe.id);
      matchedLeague = maybe;
      break;
    }
  }

  if (!matchedLeague) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = await ensureTeam(matchedLeague, c.req.param('teamId'));
  ensureTeamOwner(team, user.id);
  const payload = await c.req.json<{ discardCardIds: string[] }>();
  const discardCardIds = Array.from(new Set(payload?.discardCardIds ?? []));
  const invalidCardId = discardCardIds.find((cardId) => !team.cards.some((card) => card.id === cardId));

  if (invalidCardId) {
    return c.json({ error: 'Every discarded card must belong to the team roster.' }, 400);
  }

  const nextCards = team.cards.filter((card) => !discardCardIds.includes(card.id));
  if (!isValidRoster(nextCards)) {
    return c.json({ error: 'The update would violate the roster rules.' }, 409);
  }

  team.cards = nextCards;
  team.lineup = team.lineup.filter((card) => !discardCardIds.includes(card.id));
  matchedLeague.updatedAt = new Date().toISOString();
  await saveTeam(c.env.DB, matchedLeague.id, team);
  await saveLeague(c.env.DB, matchedLeague);
  return c.json({ team, roster: team.cards });
});

app.delete('/api/teams/:teamId/cards/:cardId', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare('SELECT * FROM leagues ORDER BY updated_at DESC').all<any>();
  let matchedLeague: League | null = null;

  for (const row of rows.results ?? []) {
    const maybe = await ensureLeague(c.env.DB, row.id);
    if (maybe.teams.some((team) => team.id === c.req.param('teamId'))) {
      await ensureUserLeagueMembership(c.env.DB, user.id, maybe.id);
      matchedLeague = maybe;
      break;
    }
  }

  if (!matchedLeague) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = await ensureTeam(matchedLeague, c.req.param('teamId'));
  ensureTeamOwner(team, user.id);
  const dropRestriction = getDropRestriction(team.cards, c.req.param('cardId'));
  if (dropRestriction === 'Card not found on this roster') {
    return c.json({ error: 'Card not found on this roster.' }, 404);
  }
  if (dropRestriction) {
    return c.json({ error: dropRestriction }, 409);
  }

  const nextCards = team.cards.filter((card) => card.id !== c.req.param('cardId'));
  team.cards = nextCards;
  team.lineup = team.lineup.filter((card) => card.id !== c.req.param('cardId'));
  matchedLeague.updatedAt = new Date().toISOString();
  await saveTeam(c.env.DB, matchedLeague.id, team);
  await saveLeague(c.env.DB, matchedLeague);
  return c.json({ teamId: team.id, removedCardId: c.req.param('cardId'), rosterCount: team.cards.length });
});

app.post('/api/teams/:teamId/booster/discard', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare('SELECT * FROM leagues ORDER BY updated_at DESC').all<any>();
  let matchedLeague: League | null = null;

  for (const row of rows.results ?? []) {
    const maybe = await ensureLeague(c.env.DB, row.id);
    if (maybe.teams.some((team) => team.id === c.req.param('teamId'))) {
      await ensureUserLeagueMembership(c.env.DB, user.id, maybe.id);
      matchedLeague = maybe;
      break;
    }
  }

  if (!matchedLeague) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = await ensureTeam(matchedLeague, c.req.param('teamId'));
  ensureTeamOwner(team, user.id);
  const payload = await c.req.json<{ discardBoosterCardIds?: string[]; discardCardIds?: string[] }>();
  const discardBoosterCardIds = Array.from(new Set(
    payload?.discardBoosterCardIds ?? payload?.discardCardIds ?? [],
  ));

  if (team.pendingBooster.length === 0) {
    return c.json({ error: 'No booster is pending review.' }, 409);
  }

  const invalidCardId = discardBoosterCardIds.find(
    (cardId) => !team.pendingBooster.some((card) => card.id === cardId),
  );
  if (invalidCardId) {
    return c.json({ error: 'Every discarded card must belong to the pending booster.' }, 400);
  }

  const keptBoosterCards = team.pendingBooster.filter((card) => !discardBoosterCardIds.includes(card.id));
  const nextRoster = [...team.cards, ...keptBoosterCards];
  if (!isValidRoster(nextRoster)) {
    return c.json({ error: 'Discard more booster cards to satisfy the roster limit.' }, 409);
  }

  team.cards = nextRoster;
  team.pendingBooster = [];
  matchedLeague.updatedAt = new Date().toISOString();
  await saveTeam(c.env.DB, matchedLeague.id, team);
  await saveLeague(c.env.DB, matchedLeague);
  return c.json({ team, roster: team.cards });
});

app.post('/api/trades', async (c) => {
  const user = await requireUser(c);
  const payload = await c.req.json<{
    leagueId: string;
    fromTeamId: string;
    toTeamId: string;
    offeredCardIds: string[];
    requestedCardIds: string[];
  }>();

  const league = await ensureLeague(c.env.DB, payload.leagueId);
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);
  const fromTeam = await ensureTeam(league, payload.fromTeamId);
  const toTeam = await ensureTeam(league, payload.toTeamId);
  ensureTeamOwner(fromTeam, user.id);
  if (toTeam.isComputer) {
    return c.json({ error: 'Computer teams cannot participate in trades.' }, 400);
  }

  if (!isTradeValid(fromTeam, toTeam, payload.offeredCardIds, payload.requestedCardIds)) {
    return c.json({ error: 'Trade does not preserve the valid roster structure.' }, 400);
  }

  const trade: TradeOffer = {
    id: crypto.randomUUID(),
    leagueId: league.id,
    fromTeamId: fromTeam.id,
    toTeamId: toTeam.id,
    offeredCardIds: payload.offeredCardIds,
    requestedCardIds: payload.requestedCardIds,
    status: 'pending',
  };

  await c.env.DB.prepare(
    'INSERT INTO trades (id, league_id, from_team_id, to_team_id, offered_cards_json, requested_cards_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(trade.id, trade.leagueId, trade.fromTeamId, trade.toTeamId, JSON.stringify(trade.offeredCardIds), JSON.stringify(trade.requestedCardIds), trade.status, new Date().toISOString())
    .run();

  return c.json(trade, 201);
});

app.get('/api/leagues/:leagueId/trades', async (c) => {
  const user = await requireUser(c);
  const league = await ensureLeague(c.env.DB, c.req.param('leagueId'));
  await ensureUserLeagueMembership(c.env.DB, user.id, league.id);

  const rows = await c.env.DB.prepare(
    'SELECT * FROM trades WHERE league_id = ? ORDER BY created_at DESC',
  ).bind(league.id).all<any>();

  return c.json((rows.results ?? []).map((row) => ({
    id: row.id,
    leagueId: row.league_id,
    fromTeamId: row.from_team_id,
    toTeamId: row.to_team_id,
    offeredCardIds: JSON.parse(row.offered_cards_json ?? '[]'),
    requestedCardIds: JSON.parse(row.requested_cards_json ?? '[]'),
    status: row.status,
  } as TradeOffer)));
});

app.post('/api/trades/:tradeId/decision', async (c) => {
  try {
    const user = await requireUser(c);
    const tradeId = c.req.param('tradeId');
    const payload = await c.req.json<{ decision: 'accepted' | 'rejected' }>();

    if (!payload?.decision || !['accepted', 'rejected'].includes(payload.decision)) {
      return c.json({ error: 'Decision must be accepted or rejected.' }, 400);
    }

    const tradeRow = await c.env.DB.prepare('SELECT * FROM trades WHERE id = ?').bind(tradeId).first<any>();
    if (!tradeRow) {
      return c.json({ error: 'Trade not found.' }, 404);
    }

    const league = await ensureLeague(c.env.DB, tradeRow.league_id);
    await ensureUserLeagueMembership(c.env.DB, user.id, league.id);

    if (tradeRow.status !== 'pending') {
      return c.json({ error: 'This trade is already resolved.' }, 409);
    }

    const fromTeam = await ensureTeam(league, tradeRow.from_team_id);
    const toTeam = await ensureTeam(league, tradeRow.to_team_id);
    ensureTeamOwner(toTeam, user.id);
    const offeredCardIds: string[] = JSON.parse(tradeRow.offered_cards_json ?? '[]');
    const requestedCardIds: string[] = JSON.parse(tradeRow.requested_cards_json ?? '[]');

    if (payload.decision === 'rejected') {
      await c.env.DB.prepare('UPDATE trades SET status = ? WHERE id = ?').bind('rejected', tradeId).run();
      return c.json({
        id: tradeId,
        leagueId: league.id,
        fromTeamId: fromTeam.id,
        toTeamId: toTeam.id,
        offeredCardIds,
        requestedCardIds,
        status: 'rejected',
      });
    }

    const fromMissing = offeredCardIds.some((cardId) => !fromTeam.cards.some((card) => card.id === cardId));
    const toMissing = requestedCardIds.some((cardId) => !toTeam.cards.some((card) => card.id === cardId));
    if (fromMissing || toMissing) {
      return c.json({ error: 'One or both teams no longer own the selected cards.' }, 409);
    }

    const nextFrom = [
      ...fromTeam.cards.filter((card) => !offeredCardIds.includes(card.id)),
      ...requestedCardIds.map((cardId) => toTeam.cards.find((card) => card.id === cardId)).filter(Boolean) as Team['cards'],
    ];
    const nextTo = [
      ...toTeam.cards.filter((card) => !requestedCardIds.includes(card.id)),
      ...offeredCardIds.map((cardId) => fromTeam.cards.find((card) => card.id === cardId)).filter(Boolean) as Team['cards'],
    ];

    if (!isValidRoster(nextFrom) || !isValidRoster(nextTo)) {
      return c.json({ error: 'This trade would break roster validity.' }, 400);
    }

    fromTeam.cards = nextFrom;
    toTeam.cards = nextTo;
    league.updatedAt = new Date().toISOString();
    await saveTeam(c.env.DB, league.id, fromTeam);
    await saveTeam(c.env.DB, league.id, toTeam);
    await saveLeague(c.env.DB, league);
    await c.env.DB.prepare('UPDATE trades SET status = ? WHERE id = ?').bind('accepted', tradeId).run();

    return c.json({
      id: tradeId,
      leagueId: league.id,
      fromTeamId: fromTeam.id,
      toTeamId: toTeam.id,
      offeredCardIds,
      requestedCardIds,
      status: 'accepted',
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as 401 | 403 | 500);
    }

    return c.json({ error: error instanceof Error ? error.message : 'Trade update failed.' }, 500);
  }
});

app.get('/api/trades', async (c) => {
  const user = await requireUser(c);
  const rows = await c.env.DB.prepare(
    `SELECT t.*
     FROM trades t
     INNER JOIN league_members lm ON lm.league_id = t.league_id
     WHERE lm.user_id = ?
     ORDER BY t.created_at DESC`,
  ).bind(user.id).all<any>();
  const trades = (rows.results ?? []).map((row) => ({
    id: row.id,
    leagueId: row.league_id,
    fromTeamId: row.from_team_id,
    toTeamId: row.to_team_id,
    offeredCardIds: JSON.parse(row.offered_cards_json ?? '[]'),
    requestedCardIds: JSON.parse(row.requested_cards_json ?? '[]'),
    status: row.status,
  } as TradeOffer));

  return c.json(trades);
});

export default {
  fetch: app.fetch,
  scheduled: async (_controller: ScheduledController, env: Bindings, context: ExecutionContext) => {
    context.waitUntil(syncNflversePlayers(env));
  },
};
