import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  generateBoosterPack,
  generateSchedule,
  generateStarterDeck,
  isTradeValid,
  isValidRoster,
  type League,
  type Team,
  type TradeOffer,
} from './lib/domain';

const app = new Hono();
app.use('*', cors());

const leagues = new Map<string, League>();
const tradeOffers = new Map<string, TradeOffer>();

function ensureLeague(leagueId: string) {
  const league = leagues.get(leagueId);
  if (!league) {
    throw new Error('League not found');
  }

  return league;
}

function ensureTeam(league: League, teamId: string) {
  const team = league.teams.find((candidate) => candidate.id === teamId);
  if (!team) {
    throw new Error('Team not found');
  }

  return team;
}

app.get('/api/health', (c) => c.json({ ok: true, app: 'football-card-fantasy' }));

app.get('/api/leagues', (c) => c.json(Array.from(leagues.values())));

app.get('/api/leagues/:leagueId', (c) => {
  const league = ensureLeague(c.req.param('leagueId'));
  return c.json(league);
});

app.post('/api/leagues', async (c) => {
  const payload = await c.req.json<{ name: string; commissionerName: string }>();
  const name = payload?.name?.trim();
  const commissionerName = payload?.commissionerName?.trim();

  if (!name || !commissionerName) {
    return c.json({ error: 'League name and commissioner name are required.' }, 400);
  }

  const league: League = {
    id: crypto.randomUUID(),
    name,
    commissionerName,
    invites: [],
    teams: [],
    schedule: [],
    updatedAt: new Date().toISOString(),
  };

  leagues.set(league.id, league);
  return c.json(league, 201);
});

app.post('/api/leagues/:leagueId/invites', async (c) => {
  const league = ensureLeague(c.req.param('leagueId'));
  const payload = await c.req.json<{ email: string }>();
  const email = payload?.email?.trim();

  if (!email) {
    return c.json({ error: 'Invite email is required.' }, 400);
  }

  if (!league.invites.includes(email)) {
    league.invites.push(email);
  }

  league.updatedAt = new Date().toISOString();
  return c.json({ email, leagueId: league.id, status: 'pending' });
});

app.post('/api/leagues/:leagueId/teams', async (c) => {
  const league = ensureLeague(c.req.param('leagueId'));
  const payload = await c.req.json<{ name: string; ownerName: string }>();
  const name = payload?.name?.trim();
  const ownerName = payload?.ownerName?.trim();

  if (!name || !ownerName) {
    return c.json({ error: 'Team name and owner name are required.' }, 400);
  }

  if (league.teams.some((team) => team.name.toLowerCase() === name.toLowerCase())) {
    return c.json({ error: 'A team with that name already exists in the league.' }, 409);
  }

  const team: Team = {
    id: crypto.randomUUID(),
    leagueId: league.id,
    name,
    ownerName,
    cards: generateStarterDeck(),
    pendingBooster: [],
  };

  league.teams.push(team);
  league.updatedAt = new Date().toISOString();
  return c.json(team, 201);
});

app.post('/api/leagues/:leagueId/schedule', (c) => {
  const league = ensureLeague(c.req.param('leagueId'));

  if (league.teams.length < 2) {
    return c.json({ error: 'At least two teams are required to generate a schedule.' }, 400);
  }

  league.schedule = generateSchedule(league.teams);
  league.updatedAt = new Date().toISOString();
  return c.json(league.schedule);
});

app.post('/api/teams/:teamId/booster', (c) => {
  const league = Array.from(leagues.values()).find((entry) => entry.teams.some((team) => team.id === c.req.param('teamId')));
  if (!league) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = ensureTeam(league, c.req.param('teamId'));
  const booster = generateBoosterPack();
  team.pendingBooster = booster;
  league.updatedAt = new Date().toISOString();
  return c.json({ teamId: team.id, booster });
});

app.post('/api/teams/:teamId/booster/discard', async (c) => {
  const league = Array.from(leagues.values()).find((entry) => entry.teams.some((team) => team.id === c.req.param('teamId')));
  if (!league) {
    return c.json({ error: 'Team not found.' }, 404);
  }

  const team = ensureTeam(league, c.req.param('teamId'));
  const payload = await c.req.json<{ discardCardIds: string[] }>();
  const discardCardIds = payload?.discardCardIds ?? [];

  if (discardCardIds.length !== team.pendingBooster.length) {
    return c.json({ error: 'Discard count must match the booster pack size.' }, 400);
  }

  const keptCards = team.cards.filter((card) => !discardCardIds.includes(card.id));
  const nextRoster = [...keptCards, ...team.pendingBooster];

  if (!isValidRoster(nextRoster)) {
    return c.json({ error: 'The update would violate the roster rules.' }, 400);
  }

  team.cards = nextRoster;
  team.pendingBooster = [];
  league.updatedAt = new Date().toISOString();
  return c.json({ team, roster: team.cards });
});

app.post('/api/trades', async (c) => {
  const payload = await c.req.json<{
    leagueId: string;
    fromTeamId: string;
    toTeamId: string;
    offeredCardIds: string[];
    requestedCardIds: string[];
  }>();

  const league = ensureLeague(payload.leagueId);
  const fromTeam = ensureTeam(league, payload.fromTeamId);
  const toTeam = ensureTeam(league, payload.toTeamId);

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

  tradeOffers.set(trade.id, trade);
  return c.json(trade, 201);
});

app.get('/api/trades', (c) => c.json(Array.from(tradeOffers.values())));

export default app;
