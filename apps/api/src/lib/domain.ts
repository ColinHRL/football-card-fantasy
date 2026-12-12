export const TEAM_CARD_LIMIT = 14;
export const STARTER_POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'] as const;
export type StarterPosition = (typeof STARTER_POSITIONS)[number];
export type FlexPosition = 'RB' | 'WR' | 'TE';
export type CardPosition = StarterPosition | FlexPosition;

export type Card = {
  id: string;
  position: CardPosition;
  name: string;
  team: string;
  rarity: 'common' | 'rare' | 'legend';
};

export type Team = {
  id: string;
  leagueId: string;
  name: string;
  ownerName: string;
  cards: Card[];
  lineup: Card[];
  pendingBooster: Card[];
};

export type Match = {
  id: string;
  week: number;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  phase?: 'regular' | 'playoff';
  winner?: string;
  homeScore?: number;
  awayScore?: number;
  resolvedAt?: string;
};

export type League = {
  id: string;
  name: string;
  commissionerName: string;
  invites: string[];
  teams: Team[];
  schedule: Match[];
  currentWeek: number;
  seasonStatus: 'setup' | 'active' | 'playoffs' | 'complete';
  updatedAt: string;
};

export type TradeOffer = {
  id: string;
  leagueId: string;
  fromTeamId: string;
  toTeamId: string;
  offeredCardIds: string[];
  requestedCardIds: string[];
  status: 'pending' | 'accepted' | 'rejected';
};

const PLAYER_LIBRARY: Record<StarterPosition, string[]> = {
  QB: ['Patrick Mahomes', 'Josh Allen', 'Joe Burrow', 'Jalen Hurts', 'Lamar Jackson'],
  RB: ['Christian McCaffrey', 'Breece Hall', 'Bijan Robinson', 'Saquon Barkley', 'Joe Mixon'],
  WR: ["Ja'Marr Chase", 'Amon-Ra St. Brown', 'CeeDee Lamb', 'Puka Nacua', 'Mike Evans'],
  TE: ['Sam LaPorta', "T.J. Hockenson", 'George Kittle', 'Mark Andrews', 'Dallas Goedert'],
  K: ['Jake Elliott', 'Jake Moody', 'Brandon Aubrey', 'Justin Tucker', 'Younghoe Koo'],
  DEF: ['Chiefs', 'Bills', 'Ravens', 'Eagles', 'Bears'],
};

const EXTRA_LIBRARY = [...Object.entries(PLAYER_LIBRARY).flatMap(([position, players]) =>
  players.map((name) => ({ name, position: position as StarterPosition })),
)];

function randomItem<T>(items: T[]): T {
  const index = Math.floor(Math.random() * items.length);
  return items[index];
}

function makeCard(position: CardPosition, team: string): Card {
  const list = position === 'QB'
    ? PLAYER_LIBRARY.QB
    : position === 'RB'
      ? PLAYER_LIBRARY.RB
      : position === 'WR'
        ? PLAYER_LIBRARY.WR
        : position === 'TE'
          ? PLAYER_LIBRARY.TE
          : position === 'K'
            ? PLAYER_LIBRARY.K
            : PLAYER_LIBRARY.DEF;

  return {
    id: `${position}-${Math.random().toString(36).slice(2, 10)}`,
    position,
    name: randomItem(list),
    team,
    rarity: Math.random() > 0.8 ? 'legend' : Math.random() > 0.5 ? 'rare' : 'common',
  };
}

export function generateStarterDeck(): Card[] {
  const cards: Card[] = [];
  const required: Array<{ position: CardPosition; count: number }> = [
    { position: 'QB', count: 1 },
    { position: 'RB', count: 2 },
    { position: 'WR', count: 2 },
    { position: 'TE', count: 1 },
    { position: 'K', count: 1 },
    { position: 'DEF', count: 1 },
  ];

  for (const requirement of required) {
    for (let index = 0; index < requirement.count; index += 1) {
      cards.push(makeCard(requirement.position, 'Starter'));
    }
  }

  const flexPosition: FlexPosition = randomItem(['RB', 'WR', 'TE']);
  cards.push(makeCard(flexPosition, 'Starter'));

  for (let index = 0; index < 5; index += 1) {
    const extra = randomItem(EXTRA_LIBRARY);
    cards.push({ ...makeCard(extra.position, 'Starter'), name: extra.name });
  }

  return cards;
}

export function generateBoosterPack(): Card[] {
  return Array.from({ length: 3 }, () => {
    const position = randomItem(['QB', 'RB', 'WR', 'TE', 'K', 'DEF'] as const);
    return makeCard(position, 'Booster');
  });
}

export function getRosterSummary(cards: Card[]) {
  const counts = {
    QB: 0,
    RB: 0,
    WR: 0,
    TE: 0,
    K: 0,
    DEF: 0,
  };

  for (const card of cards) {
    if (card.position in counts) {
      counts[card.position as keyof typeof counts] += 1;
    }
  }

  return {
    total: cards.length,
    counts,
    activeSlots: counts.QB + counts.RB + counts.WR + counts.TE + counts.K + counts.DEF,
    benchCards: cards.filter((card) => !['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].includes(card.position)).length,
  };
}

export function isValidRoster(cards: Card[]) {
  const counts = getRosterSummary(cards).counts;
  const coreValid =
    counts.QB >= 1 &&
    counts.RB >= 2 &&
    counts.WR >= 2 &&
    counts.TE >= 1 &&
    counts.K >= 1 &&
    counts.DEF >= 1 &&
    counts.RB + counts.WR + counts.TE >= 5;

  return coreValid && cards.length === TEAM_CARD_LIMIT;
}

const SCORE_BY_POSITION: Record<CardPosition, number> = {
  QB: 24,
  RB: 18,
  WR: 18,
  TE: 16,
  K: 10,
  DEF: 12,
};

const RARITY_MODIFIER = {
  common: 1,
  rare: 2,
  legend: 3,
} as const;

export function calculateLineupScore(cards: Card[]): number {
  if (cards.length === 0) {
    return 0;
  }

  return cards.reduce((total, card) => {
    const base = SCORE_BY_POSITION[card.position] ?? 0;
    const rarityBonus = RARITY_MODIFIER[card.rarity] ?? 1;
    return total + base + rarityBonus;
  }, 0);
}

export type TeamStanding = {
  teamId: string;
  teamName: string;
  wins: number;
  losses: number;
  ties: number;
};

export function computeStandings(teams: Team[], matches: Match[]): TeamStanding[] {
  const standings = new Map<string, TeamStanding>();

  for (const team of teams) {
    standings.set(team.id, {
      teamId: team.id,
      teamName: team.name,
      wins: 0,
      losses: 0,
      ties: 0,
    });
  }

  for (const match of matches) {
    if (!match.winner || match.phase === 'playoff') {
      continue;
    }

    const home = standings.get(match.homeTeamId);
    const away = standings.get(match.awayTeamId);

    if (!home || !away) {
      continue;
    }

    if (match.winner === match.homeTeamId) {
      home.wins += 1;
      away.losses += 1;
    } else if (match.winner === match.awayTeamId) {
      away.wins += 1;
      home.losses += 1;
    }
  }

  return [...standings.values()].sort((left, right) => {
    if (right.wins !== left.wins) {
      return right.wins - left.wins;
    }

    if (left.losses !== right.losses) {
      return left.losses - right.losses;
    }

    return left.teamName.localeCompare(right.teamName);
  });
}

export function generateSchedule(teams: Team[]): Match[] {
  if (teams.length < 2) {
    return [];
  }

  const working = [...teams];
  const matches: Match[] = [];

  if (working.length % 2 !== 0) {
    working.push({
      id: 'bye-slot',
      leagueId: 'league',
      name: 'Bye',
      ownerName: 'Bye',
      cards: [],
      lineup: [],
      pendingBooster: [],
    } as Team);
  }

  const rotation = [...working];

  for (let week = 1; week <= rotation.length - 1; week += 1) {
    const firstHalf = rotation.slice(0, Math.floor(rotation.length / 2));
    const secondHalf = rotation.slice(Math.floor(rotation.length / 2)).reverse();

    for (let index = 0; index < firstHalf.length; index += 1) {
      const home = firstHalf[index];
      const away = secondHalf[index];

      if (home.id === 'bye-slot' || away.id === 'bye-slot') {
        continue;
      }

      matches.push({
        id: `match-${week}-${index}`,
        week,
        homeTeamId: home.id,
        homeTeamName: home.name,
        awayTeamId: away.id,
        awayTeamName: away.name,
        phase: 'regular',
      });
    }

    const lastTeam = rotation.pop();
    if (lastTeam) {
      rotation.splice(1, 0, lastTeam);
    }
  }

  return matches;
}

export function generatePlayoffRound(teams: Team[], week: number, isFinal = false): Match[] {
  if (teams.length < 2) {
    return [];
  }

  const pairings = isFinal
    ? [[teams[0], teams[1]]]
    : [
        [teams[0], teams[3]],
        [teams[1], teams[2]],
      ];

  return pairings.map(([home, away], index) => ({
    id: `playoff-${week}-${index}`,
    week,
    homeTeamId: home.id,
    homeTeamName: home.name,
    awayTeamId: away.id,
    awayTeamName: away.name,
    phase: 'playoff',
  }));
}

export function isTradeValid(
  fromTeam: Team,
  toTeam: Team,
  offeredCardIds: string[],
  requestedCardIds: string[],
) {
  if (offeredCardIds.length !== requestedCardIds.length) {
    return false;
  }

  if (!isValidRoster(fromTeam.cards) || !isValidRoster(toTeam.cards)) {
    return false;
  }

  const fromCards = fromTeam.cards.filter((card) => !offeredCardIds.includes(card.id));
  const toCards = toTeam.cards.filter((card) => !requestedCardIds.includes(card.id));
  const finalFrom = [...fromCards, ...requestedCardIds.map((cardId) => toTeam.cards.find((card) => card.id === cardId)).filter(Boolean) as Card[]];
  const finalTo = [...toCards, ...offeredCardIds.map((cardId) => fromTeam.cards.find((card) => card.id === cardId)).filter(Boolean) as Card[]];

  return isValidRoster(finalFrom) && isValidRoster(finalTo);
}
