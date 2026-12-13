import { useEffect, useMemo, useState } from 'react'
import './App.css'

type Card = {
  id: string
  playerId?: string
  gsisId?: string
  name: string
  position: string
  team: string
  rarity: string
  jerseyNumber?: number
  rosterStatus?: string
  headshotUrl?: string
}

type User = {
  id: string
  name: string
  email: string
  createdAt: string
}

type Team = {
  id: string
  name: string
  ownerName: string
  ownerUserId?: string
  isComputer: boolean
  cards: Card[]
  lineup: Card[]
  pendingBooster: Card[]
}

type League = {
  id: string
  name: string
  commissionerName: string
  invites: string[]
  teams: Team[]
  schedule: Array<{ id: string; week: number; homeTeamId: string; homeTeamName: string; awayTeamId: string; awayTeamName: string; phase?: 'regular' | 'playoff'; winner?: string; homeScore?: number; awayScore?: number; resolvedAt?: string }>
  currentWeek: number
  seasonStatus: 'setup' | 'active' | 'playoffs' | 'complete'
  updatedAt: string
}

type InvitePreview = {
  leagueId: string
  leagueName: string
  commissionerName: string
}

type InviteLink = {
  leagueId: string
  leagueName: string
  token: string
}

type LeagueMember = {
  id: string
  leagueId: string
  userId: string
  role: string
  joinedAt: string
  name: string
  email: string
}

type TradeOffer = {
  id: string
  leagueId: string
  fromTeamId: string
  toTeamId: string
  offeredCardIds: string[]
  requestedCardIds: string[]
  status: 'pending' | 'accepted' | 'rejected'
}

type PlayerDataStatus = {
  latest: {
    status: string
    finished_at: string | null
  } | null
  catalog: {
    count: number
    last_seen_at: string | null
  }
}

type PositionFilter = 'ALL' | 'QB' | 'RB' | 'WR' | 'TE' | 'K' | 'DEF'
type AwardReview = {
  teamId: string
  kind: 'starter' | 'booster'
  cards: Card[]
}

type PlayerSeasonStats = {
  season: number
  games: number
  stats: Array<{ label: string; value: number; format?: 'percent' | 'decimal' }>
}

const POSITION_FILTERS: PositionFilter[] = ['ALL', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF']
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'
const TOKEN_KEY = 'football-card-fantasy-token'

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY)
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...init,
  })

  const payload = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new Error(payload?.error ?? 'Request failed')
  }

  return payload as T
}

function getRosterCounts(cards: Card[]) {
  return cards.reduce(
    (totals, card) => {
      totals[card.position] = (totals[card.position] ?? 0) + 1
      return totals
    },
    { QB: 0, RB: 0, WR: 0, TE: 0, K: 0, DEF: 0 } as Record<string, number>,
  )
}

function getDropRestriction(cards: Card[], card: Card) {
  const remaining = cards.filter((candidate) => candidate.id !== card.id)
  const counts = getRosterCounts(remaining)
  const minimums: Record<string, number> = { QB: 1, RB: 2, WR: 2, TE: 1, K: 1, DEF: 1 }
  if (counts[card.position] < minimums[card.position]) {
    return `Required starter: you need ${minimums[card.position]} ${card.position} card${minimums[card.position] === 1 ? '' : 's'}.`
  }
  if (remaining.length < 9) {
    return 'Required starter: a roster needs at least 9 cards.'
  }
  if (counts.RB + counts.WR + counts.TE < 5) {
    return 'Required starter: RB, WR, and TE cards must cover five skill slots.'
  }
  return null
}

function getCardScore(card: Card) {
  const baseScores: Record<string, number> = { QB: 24, RB: 18, WR: 18, TE: 16, K: 10, DEF: 12 }
  const rarityBonus: Record<string, number> = { common: 1, rare: 2, legend: 3 }
  return (baseScores[card.position] ?? 0) + (rarityBonus[card.rarity] ?? 1)
}

function getRosterStatusLabel(status?: string) {
  return ({ ACT: 'Active', IR: 'Injured reserve', PUP: 'PUP', SUS: 'Suspended', CUT: 'Free agent' } as Record<string, string>)[status ?? ''] ?? status ?? 'Active'
}

function PositionFilters({ value, onChange, label = 'Filter players by position' }: {
  value: PositionFilter
  onChange: (position: PositionFilter) => void
  label?: string
}) {
  return (
    <div className="position-filters" role="group" aria-label={label}>
      {POSITION_FILTERS.map((position) => (
        <button
          key={position}
          type="button"
          className={position === value ? 'position-filter active' : 'position-filter'}
          aria-pressed={position === value}
          onClick={() => onChange(position)}
        >
          {position === 'ALL' ? 'All' : position}
        </button>
      ))}
    </div>
  )
}

function PlayerCard({ card, onSelect }: { card: Card; onSelect?: (card: Card) => void }) {
  const initials = card.name.split(' ').map((part) => part[0]).slice(0, 2).join('')

  return (
    <article
      className={onSelect ? `player-card rarity-${card.rarity} clickable-card` : `player-card rarity-${card.rarity}`}
      aria-label={`${card.name}, ${card.position}${onSelect ? '. View season stats' : ''}`}
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect ? () => onSelect(card) : undefined}
      onKeyDown={onSelect ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(card)
        }
      } : undefined}
    >
      <div className="player-card-visual">
        <span className="player-position">{card.position}</span>
        {card.headshotUrl ? (
          <img src={card.headshotUrl} alt={card.name} loading="lazy" />
        ) : (
          <span className="player-fallback">{initials}</span>
        )}
        <span className="player-team">{card.team}</span>
      </div>
      <div className="player-card-body">
        <div className="player-card-title">
          <h5>{card.name}</h5>
          {card.jerseyNumber !== undefined && <span>#{card.jerseyNumber}</span>}
        </div>
        <div className="player-stats">
          <span><small>Power</small><strong>{getCardScore(card)}</strong></span>
          <span><small>Rarity</small><strong>{card.rarity}</strong></span>
          <span><small>Status</small><strong>{getRosterStatusLabel(card.rosterStatus)}</strong></span>
        </div>
      </div>
    </article>
  )
}

function PlayerStatsModal({ card, onClose }: { card: Card; onClose: () => void }) {
  const [stats, setStats] = useState<PlayerSeasonStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const params = new URLSearchParams({ position: card.position, team: card.team })
    if (card.gsisId) {
      params.set('gsisId', card.gsisId)
    }

    void apiRequest<PlayerSeasonStats>(`/player-data/stats?${params}`)
      .then(setStats)
      .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : 'Unable to load player stats.'))
      .finally(() => setLoading(false))
  }, [card])

  const formatStat = (stat: PlayerSeasonStats['stats'][number]) => {
    if (stat.format === 'percent') {
      return `${stat.value.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
    }
    if (stat.format === 'decimal') {
      return stat.value.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    }
    return stat.value.toLocaleString()
  }

  return (
    <div className="modal-backdrop player-stats-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) {
        onClose()
      }
    }}>
      <section className="player-stats-modal" role="dialog" aria-modal="true" aria-labelledby="player-stats-title">
        <div className="player-stats-header">
          <div className="player-stats-identity">
            <div className="player-stats-portrait">
              {card.headshotUrl ? <img src={card.headshotUrl} alt={card.name} /> : <span>{card.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>}
            </div>
            <div>
              <p className="eyebrow">{card.position} · {card.team}{card.jerseyNumber !== undefined ? ` · #${card.jerseyNumber}` : ''}</p>
              <h2 id="player-stats-title">{card.name}</h2>
              <p>{stats ? `${stats.season} season · ${stats.games} game${stats.games === 1 ? '' : 's'}` : `${new Date().getFullYear()} season`}</p>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close player stats">×</button>
        </div>
        {loading && <p className="stats-loading">Loading season stats…</p>}
        {error && <div className="banner error" role="alert">{error}</div>}
        {!loading && !error && stats && (
          stats.stats.length > 0 && stats.games > 0 ? (
            <div className="season-stats-grid">
              {stats.stats.map((stat) => (
                <div key={stat.label} className="season-stat">
                  <strong>{formatStat(stat)}</strong>
                  <span>{stat.label}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-lane">No regular-season stats are available yet.</p>
          )
        )}
        <p className="stats-source">Regular-season totals from nflverse. Fantasy points use PPR scoring.</p>
      </section>
    </div>
  )
}

function AwardReviewModal({ review, saving, errorMessage, onClose, onSave, onSelectCard }: {
  review: AwardReview
  saving: boolean
  errorMessage: string
  onClose: () => void
  onSave: (discardCardIds: string[]) => void
  onSelectCard: (card: Card) => void
}) {
  const [discardCardIds, setDiscardCardIds] = useState<string[]>([])
  const [positionFilter, setPositionFilter] = useState<PositionFilter>('ALL')
  const visibleCards = review.cards.filter((card) => positionFilter === 'ALL' || card.position === positionFilter)
  const title = review.kind === 'starter' ? 'Review your starter deck' : 'Review your booster pack'

  const setDiscarded = (cardId: string, discarded: boolean) => {
    setDiscardCardIds((current) => discarded
      ? current.includes(cardId) ? current : [...current, cardId]
      : current.filter((id) => id !== cardId))
  }

  return (
    <div className="modal-backdrop award-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) {
        onClose()
      }
    }}>
      <section className="award-review-modal" role="dialog" aria-modal="true" aria-labelledby="award-review-title">
        <div className="award-review-header">
          <div>
            <p className="eyebrow">{review.kind === 'starter' ? 'Team created' : 'Booster opened'}</p>
            <h2 id="award-review-title">{title}</h2>
            <p>Choose which new cards to keep. Discarded cards will not be added to your roster.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} disabled={saving} aria-label="Close card review">×</button>
        </div>
        <PositionFilters value={positionFilter} onChange={setPositionFilter} label="Filter new cards by position" />
        {errorMessage && <div className="banner error award-review-error" role="alert">{errorMessage}</div>}
        <div className="award-card-grid">
          {visibleCards.map((card) => {
            const discarded = discardCardIds.includes(card.id)
            return (
              <div key={card.id} className={discarded ? 'award-card discarded' : 'award-card'}>
                <PlayerCard card={card} onSelect={onSelectCard} />
                <div className="award-card-actions">
                  <button type="button" className={discarded ? 'secondary-button' : ''} onClick={() => setDiscarded(card.id, false)} aria-pressed={!discarded}>Keep</button>
                  <button type="button" className={discarded ? 'danger-button' : 'secondary-button'} onClick={() => setDiscarded(card.id, true)} aria-pressed={discarded}>Discard</button>
                </div>
              </div>
            )
          })}
          {visibleCards.length === 0 && <p className="empty-lane">No new cards at this position.</p>}
        </div>
        <div className="award-review-footer">
          <span>{review.cards.length - discardCardIds.length} keeping · {discardCardIds.length} discarding</span>
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Review later</button>
            <button type="button" onClick={() => onSave(discardCardIds)} disabled={saving}>
              {saving ? 'Saving…' : 'Save choices'}
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [activeTab, setActiveTab] = useState<'dashboard' | 'account' | 'league' | 'team' | 'season' | 'trades' | 'signin' | 'guide'>('signin')
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' })
  const [league, setLeague] = useState<League | null>(null)
  const [myLeagues, setMyLeagues] = useState<League[]>([])
  const [leagueMembers, setLeagueMembers] = useState<LeagueMember[]>([])
  const [leagueTrades, setLeagueTrades] = useState<TradeOffer[]>([])
  const [inviteLink, setInviteLink] = useState<InviteLink | null>(null)
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null)
  const inviteToken = new URLSearchParams(window.location.search).get('invite')?.trim() ?? ''
  const [leagueForm, setLeagueForm] = useState({ name: 'Sunset League', commissionerName: '' })
  const isCommissioner = !!user && leagueMembers.some((member) => member.userId === user.id && member.role === 'commissioner')
  const [teamForm, setTeamForm] = useState({ name: 'Blue Thunder', isComputer: false })
  const [tradeForm, setTradeForm] = useState({
    fromTeamId: '',
    toTeamId: '',
    offeredCardIds: [] as string[],
    requestedCardIds: [] as string[],
  })
  const [lineupDrafts, setLineupDrafts] = useState<Record<string, string[]>>({})
  const [swapCandidateId, setSwapCandidateId] = useState<string | null>(null)
  const [cardPendingDrop, setCardPendingDrop] = useState<{ teamId: string; card: Card } | null>(null)
  const [awardReview, setAwardReview] = useState<AwardReview | null>(null)
  const [awardSaving, setAwardSaving] = useState(false)
  const [selectedStatsCard, setSelectedStatsCard] = useState<Card | null>(null)
  const [rosterPositionFilter, setRosterPositionFilter] = useState<PositionFilter>('ALL')
  const [lineupSaving, setLineupSaving] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [playerDataStatus, setPlayerDataStatus] = useState<PlayerDataStatus | null>(null)

  const refreshLeague = async () => {
    if (!localStorage.getItem(TOKEN_KEY)) {
      setMyLeagues([])
      setLeague(null)
      return
    }

    try {
      const joined = await apiRequest<League[]>('/me/leagues')
      setMyLeagues(joined)

      const selected = joined.find((entry) => entry.id === league?.id)
        ?? joined[0]
        ?? null
      setLeague(selected)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load league data.'
      setErrorMessage(message)
    }
  }

  const handleAuthSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    try {
      const path = authMode === 'login' ? '/auth/login' : '/auth/register'
      const payload = authMode === 'login'
        ? { email: authForm.email, password: authForm.password }
        : { name: authForm.name, email: authForm.email, password: authForm.password }

      const response = await apiRequest<{ user: User; token: string }>(path, {
        method: 'POST',
        body: JSON.stringify(payload),
      })

      localStorage.setItem(TOKEN_KEY, response.token)
      setUser(response.user)
      setLeagueForm((current) => ({ ...current, commissionerName: response.user.name }))
      setAuthForm({ name: '', email: '', password: '' })
      setStatusMessage(authMode === 'login' ? `Welcome back, ${response.user.name}.` : `Account created for ${response.user.name}.`)
      setErrorMessage('')
      setActiveTab('dashboard')
      if (inviteToken) {
        await acceptInvite(inviteToken)
      } else {
        await refreshLeague()
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authentication failed.'
      setErrorMessage(message)
    }
  }

  const logout = () => {
    localStorage.removeItem(TOKEN_KEY)
    setUser(null)
    setMyLeagues([])
    setLeague(null)
    setStatusMessage('Signed out.')
    setErrorMessage('')
    setActiveTab('signin')
  }

  const createLeague = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!user) {
      setErrorMessage('Sign in before creating a league.')
      return
    }

    try {
      const nextLeague = await apiRequest<League>('/leagues', {
        method: 'POST',
        body: JSON.stringify({
          name: leagueForm.name,
          commissionerName: leagueForm.commissionerName || user.name,
        }),
      })
      setLeague(nextLeague)
      setActiveTab('league')
      setStatusMessage(`League "${nextLeague.name}" created.`)
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to create league.'
      setErrorMessage(message)
    }
  }

  const acceptInvite = async (token: string) => {
    try {
      const response = await apiRequest<{ leagueId: string; status: string }>(`/invites/${encodeURIComponent(token)}/join`, {
        method: 'POST',
      })
      setStatusMessage(response.status === 'already-joined' ? 'You are already in this league.' : 'You joined the league.')
      setErrorMessage('')
      setInvitePreview(null)
      window.history.replaceState({}, '', window.location.pathname)
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to join league.'
      setErrorMessage(message)
    }
  }

  const loadInviteLink = async (leagueId: string) => {
    try {
      const link = await apiRequest<InviteLink>(`/leagues/${leagueId}/invite-link`)
      setInviteLink(link)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load invite link.'
      setErrorMessage(message)
    }
  }

  const copyInviteLink = async () => {
    if (!inviteLink) {
      return
    }

    try {
      const link = `${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(inviteLink.token)}`
      await navigator.clipboard.writeText(link)
      setStatusMessage('Invite link copied to your clipboard.')
      setErrorMessage('')
    } catch {
      setErrorMessage('Could not copy the invite link. Allow clipboard access and try again.')
    }
  }

  const createTeam = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!league) {
      setErrorMessage('Create a league before adding teams.')
      return
    }

    try {
      const isComputer = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-computer-team') === 'true' || teamForm.isComputer
      const createdTeam = await apiRequest<Team>(`/leagues/${league.id}/teams`, {
        method: 'POST',
        body: JSON.stringify({
          ...teamForm,
          isComputer,
        }),
      })
      setTeamForm({ name: '', isComputer: false })
      setStatusMessage(`Team ${teamForm.name} created.`)
      setErrorMessage('')
      await refreshLeague()
      if (!createdTeam.isComputer) {
        setAwardReview({ teamId: createdTeam.id, kind: 'starter', cards: createdTeam.cards })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Team creation failed.'
      setErrorMessage(message)
    }
  }

  const generateSchedule = async () => {
    if (!league) {
      setErrorMessage('Create a league first.')
      return
    }

    try {
      await apiRequest(`/leagues/${league.id}/schedule`, {
        method: 'POST',
      })
      setStatusMessage('A new schedule was generated.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not generate schedule.'
      setErrorMessage(message)
    }
  }

  const openBoosterPack = async (teamId: string) => {
    try {
      const data = await apiRequest<{ teamId: string; booster: Card[] }>(`/teams/${teamId}/booster`, {
        method: 'POST',
      })
      setStatusMessage(`Booster opened for ${data.teamId}.`)
      setErrorMessage('')
      setAwardReview({ teamId: data.teamId, kind: 'booster', cards: data.booster })
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open booster.'
      setErrorMessage(message)
    }
  }

  const saveAwardChoices = async (discardCardIds: string[]) => {
    if (!awardReview) {
      return
    }

    setAwardSaving(true)
    setErrorMessage('')
    try {
      const path = awardReview.kind === 'booster'
        ? `/teams/${awardReview.teamId}/booster/discard`
        : `/teams/${awardReview.teamId}/cards/discard`
      await apiRequest(path, {
        method: 'POST',
        body: JSON.stringify(awardReview.kind === 'booster'
          ? { discardBoosterCardIds: discardCardIds }
          : { discardCardIds }),
      })
      setStatusMessage(`${awardReview.kind === 'booster' ? 'Booster pack' : 'Starter deck'} review saved.`)
      setErrorMessage('')
      setAwardReview(null)
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to save card choices.'
      setErrorMessage(message)
    } finally {
      setAwardSaving(false)
    }
  }

  const saveLineup = async (teamId: string, selected: string[], status = 'Lineup updated.') => {
    setLineupSaving(true)
    try {
      await apiRequest(`/teams/${teamId}/lineup`, {
        method: 'POST',
        body: JSON.stringify({ selectedCardIds: selected }),
      })
      setStatusMessage(status)
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to save lineup.'
      setErrorMessage(message)
      await refreshLeague()
    } finally {
      setLineupSaving(false)
    }
  }

  const dropCard = async (teamId: string, card: Card) => {
    try {
      await apiRequest(`/teams/${teamId}/cards/${card.id}`, { method: 'DELETE' })
      setSwapCandidateId(null)
      setStatusMessage(`${card.name} was removed from your roster.`)
      setErrorMessage('')
      setCardPendingDrop(null)
      await refreshLeague()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to drop card.')
    }
  }

  const makeTradeOffer = async () => {
    if (!league) {
      setErrorMessage('Create a league to trade cards.')
      return
    }

    if (!tradeForm.fromTeamId || !tradeForm.toTeamId || tradeForm.offeredCardIds.length === 0 || tradeForm.requestedCardIds.length === 0) {
      setErrorMessage('Choose both teams and at least one card on each side.')
      return
    }

    try {
      await apiRequest('/trades', {
        method: 'POST',
        body: JSON.stringify({
          leagueId: league.id,
          fromTeamId: tradeForm.fromTeamId,
          toTeamId: tradeForm.toTeamId,
          offeredCardIds: tradeForm.offeredCardIds,
          requestedCardIds: tradeForm.requestedCardIds,
        }),
      })
      setTradeForm({ fromTeamId: '', toTeamId: '', offeredCardIds: [], requestedCardIds: [] })
      setStatusMessage('Trade offer submitted.')
      setErrorMessage('')
      await loadLeagueTrades(league.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not create trade.'
      setErrorMessage(message)
    }
  }

  useEffect(() => {
    void apiRequest<PlayerDataStatus>('/player-data/status')
      .then(setPlayerDataStatus)
      .catch(() => setPlayerDataStatus(null))

    if (inviteToken) {
      void apiRequest<InvitePreview>(`/invites/${encodeURIComponent(inviteToken)}`)
        .then(setInvitePreview)
        .catch((error: unknown) => {
          setErrorMessage(error instanceof Error ? error.message : 'Unable to load invitation.')
        })
    }

    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) {
      void refreshLeague()
      return
    }

    void (async () => {
      try {
        const response = await apiRequest<{ user: User }>('/users/me')
        setUser(response.user)
        setLeagueForm((current) => ({ ...current, commissionerName: response.user.name }))
        setActiveTab('dashboard')
        if (inviteToken) {
          await acceptInvite(inviteToken)
        } else {
          await refreshLeague()
        }
      } catch {
        localStorage.removeItem(TOKEN_KEY)
      }
    })()
  }, [])

  const currentTeam = useMemo(
    () => league?.teams.find((team) => team.id === tradeForm.fromTeamId) ?? null,
    [league, tradeForm.fromTeamId],
  )

  const selectedTeam = league?.teams.find((team) => team.id === tradeForm.toTeamId) ?? null
  const myTeam = league?.teams.find((team) => !team.isComputer && team.ownerUserId === user?.id) ?? null

  const standings = useMemo(() => {
    if (!league) {
      return []
    }

    const summary = new Map<string, { teamId: string; teamName: string; wins: number; losses: number }>()

    for (const team of league.teams) {
      summary.set(team.id, { teamId: team.id, teamName: team.name, wins: 0, losses: 0 })
    }

    for (const match of league.schedule) {
      if (!match.winner) {
        continue
      }

      const home = summary.get(match.homeTeamId)
      const away = summary.get(match.awayTeamId)
      if (!home || !away) {
        continue
      }

      if (match.winner === match.homeTeamId) {
        home.wins += 1
        away.losses += 1
      } else if (match.winner === match.awayTeamId) {
        away.wins += 1
        home.losses += 1
      }
    }

    return [...summary.values()].sort((left, right) => {
      if (right.wins !== left.wins) {
        return right.wins - left.wins
      }

      if (left.losses !== right.losses) {
        return left.losses - right.losses
      }

      return left.teamName.localeCompare(right.teamName)
    })
  }, [league])

  const resolveMatch = async (matchId: string, winnerTeamId: string) => {
    if (!league) {
      return
    }

    try {
      await apiRequest(`/leagues/${league.id}/matches/${matchId}/result`, {
        method: 'POST',
        body: JSON.stringify({ winnerTeamId }),
      })
      setStatusMessage('Match result recorded.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to record result.'
      setErrorMessage(message)
    }
  }

  const resolveWeek = async () => {
    if (!league) {
      return
    }

    try {
      await apiRequest(`/leagues/${league.id}/resolve-week`, {
        method: 'POST',
      })
      setStatusMessage('Week resolved using lineup scores.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to resolve the week.'
      setErrorMessage(message)
    }
  }

  const advanceSeason = async () => {
    if (!league) {
      return
    }

    try {
      const nextState = await apiRequest<{ currentWeek: number; seasonStatus: 'setup' | 'active' | 'playoffs' | 'complete'; maxWeek: number; championTeamId?: string }>(`/leagues/${league.id}/advance-season`, {
        method: 'POST',
      })
      const champion = nextState.championTeamId
        ? league.teams.find((team) => team.id === nextState.championTeamId)?.name
        : null
      setStatusMessage(champion ? `${champion} won the season.` : nextState.seasonStatus === 'playoffs' ? `Playoffs started in week ${nextState.currentWeek}.` : `Season advanced to week ${nextState.currentWeek}.`)
      setErrorMessage('')
      setLeague((current) => current ? { ...current, currentWeek: nextState.currentWeek, seasonStatus: nextState.seasonStatus } : current)
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to advance the season.'
      setErrorMessage(message)
    }
  }

  const loadLeagueMembers = async (leagueId: string) => {
    try {
      const members = await apiRequest<LeagueMember[]>(`/leagues/${leagueId}/members`)
      setLeagueMembers(members)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load league members.'
      setErrorMessage(message)
    }
  }

  const loadLeagueTrades = async (leagueId: string) => {
    try {
      const trades = await apiRequest<TradeOffer[]>(`/leagues/${leagueId}/trades`)
      setLeagueTrades(trades)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load trades.'
      setErrorMessage(message)
    }
  }

  const respondToTrade = async (tradeId: string, decision: 'accepted' | 'rejected') => {
    try {
      await apiRequest(`/trades/${tradeId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      })
      setStatusMessage(`Trade ${decision}.`)
      setErrorMessage('')
      if (league) {
        await loadLeagueTrades(league.id)
        await refreshLeague()
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to update trade.'
      setErrorMessage(message)
    }
  }

  useEffect(() => {
    if (!league) {
      setLeagueMembers([])
      setLeagueTrades([])
      setInviteLink(null)
      return
    }

    void loadLeagueMembers(league.id)
    void loadLeagueTrades(league.id)

    setLineupDrafts((current) => {
      const next = { ...current }
      for (const team of league.teams) {
        next[team.id] = team.lineup.map((card) => card.id)
      }
      return next
    })

    const ownedTeam = league.teams.find((team) => !team.isComputer && team.ownerUserId === user?.id)
    if (!tradeForm.fromTeamId && ownedTeam) {
      setTradeForm((current) => ({ ...current, fromTeamId: ownedTeam.id }))
    }
  }, [league, tradeForm.fromTeamId])

  useEffect(() => {
    if (!league || !isCommissioner) {
      setInviteLink(null)
      return
    }

    void loadInviteLink(league.id)
  }, [league, isCommissioner])

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Fantasy card league</p>
          <h1>Football Card Fantasy</h1>
        </div>
        <div className="chip-row">
          <span className="chip">1v1 matchups</span>
          <span className="chip">Starter deck rules</span>
          <span className="chip">Booster picks</span>
        </div>
      </header>

      {errorMessage && <div className="banner error">{errorMessage}</div>}
      {statusMessage && <div className="banner success">{statusMessage}</div>}
      {invitePreview && (
        <div className="invite-banner">
          <div>
            <span className="eyebrow">League invitation</span>
            <strong>You're invited to {invitePreview.leagueName}</strong>
            <p>Hosted by {invitePreview.commissionerName}</p>
          </div>
          {user ? (
            <button type="button" onClick={() => void acceptInvite(inviteToken)}>Join league</button>
          ) : (
            <span>Sign in or create an account to join.</span>
          )}
        </div>
      )}

      {user ? (
        <>
          <nav className="tab-menu" aria-label="Dashboard sections">
            <button type="button" className={activeTab === 'dashboard' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'dashboard' ? 'page' : undefined} onClick={() => setActiveTab('dashboard')}>Dashboard</button>
            <button type="button" className={activeTab === 'league' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'league' ? 'page' : undefined} onClick={() => setActiveTab('league')} disabled={!league}>League</button>
            <button type="button" className={activeTab === 'team' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'team' ? 'page' : undefined} onClick={() => setActiveTab('team')} disabled={!league}>Team</button>
            <button type="button" className={activeTab === 'season' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'season' ? 'page' : undefined} onClick={() => setActiveTab('season')} disabled={!league}>Season</button>
            <button type="button" className={activeTab === 'trades' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'trades' ? 'page' : undefined} onClick={() => setActiveTab('trades')} disabled={!league}>Trades</button>
            <button type="button" className={activeTab === 'account' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'account' ? 'page' : undefined} onClick={() => setActiveTab('account')}>Account</button>
          </nav>

          <main className="dashboard">
          {activeTab === 'account' && (
          <section className="panel">
            <h2>Account</h2>
            <div className="stacked-form">
              <p>Signed in as <strong>{user.name}</strong></p>
              <p>{user.email}</p>
              <button type="button" onClick={logout}>Log out</button>
            </div>
          </section>
          )}

          {activeTab === 'dashboard' && (
            <>
          <section className="panel dashboard-panel">
            <h2>My leagues</h2>
            <div className="stacked-form">
              {myLeagues.length > 0 ? (
                <div>
                  <h3>Joined leagues</h3>
                  <ul className="compact-list league-list">
                    {myLeagues.map((entry) => (
                      <li key={entry.id}>
                        <button type="button" className="ghost-button league-choice" onClick={() => {
                          setLeague(entry)
                          setActiveTab('league')
                        }}>
                          <span>{entry.name}</span>
                          <small>{entry.teams.length} teams</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p>No joined leagues yet.</p>
              )}
            </div>
          </section>

          <section className="panel dashboard-panel">
            <h2>Create a league</h2>
            <form onSubmit={createLeague} className="stacked-form">
              <label>
                League name
                <input value={leagueForm.name} onChange={(event) => setLeagueForm({ ...leagueForm, name: event.target.value })} />
              </label>
              <label>
                Commissioner name
                <input value={leagueForm.commissionerName || user.name} onChange={(event) => setLeagueForm({ ...leagueForm, commissionerName: event.target.value })} />
              </label>
              <button type="submit">Create league</button>
            </form>
          </section>
            </>
          )}

          {activeTab === 'league' && (
            <>
          <section className="panel">
            <h2>League details</h2>
            {league ? (
              <div className="league-summary">
                <h3>{league.name}</h3>
                <p>Commissioner: {league.commissionerName}</p>
                <p>Current week: {league.currentWeek ?? 1}</p>
                <p>Season status: {league.seasonStatus}</p>
                <p>Teams: {league.teams.length}</p>
                <p>Invites: {league.invites.length}</p>
                <p>Members: {leagueMembers.length}</p>
                {leagueMembers.length > 0 && (
                  <ul className="compact-list">
                    {leagueMembers.map((member) => (
                      <li key={member.id}>{member.name} <span className="member-role">{member.role}</span></li>
                    ))}
                  </ul>
                )}
                <button type="button" onClick={generateSchedule} disabled={!isCommissioner}>Generate schedule</button>
              </div>
            ) : (
              <p>No league selected. Start by creating or joining one.</p>
            )}
          </section>

          <section className="panel">
            <h2>Invite players</h2>
            <div className="stacked-form">
              {isCommissioner && inviteLink ? (
                <>
                  <p>Share this unique link with anyone you want to join <strong>{inviteLink.leagueName}</strong>.</p>
                  <input
                    className="invite-link-input"
                    value={`${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(inviteLink.token)}`}
                    readOnly
                    aria-label="League invite link"
                  />
                  <button type="button" onClick={() => void copyInviteLink()}>Copy invite link</button>
                </>
              ) : league ? (
                <p>Only the commissioner can create and share invite links.</p>
              ) : (
                <p>Create or select a league to get its invite link.</p>
              )}
            </div>
          </section>
          <section className="panel wide-panel">
            <h2>{league ? `Teams in ${league.name}` : 'League teams'}</h2>
            {league?.teams.length ? (
              <div className="league-teams-list">
                {league.teams.map((team) => (
                  <button
                    key={team.id}
                    type="button"
                    className="league-team-row ghost-button"
                    onClick={() => team.ownerUserId === user.id && setActiveTab('team')}
                    disabled={team.ownerUserId !== user.id}
                  >
                    <span>
                      <strong>{team.name}</strong>
                      <small>{team.isComputer ? 'Automated computer team' : team.ownerName}</small>
                    </span>
                    <span className="status-badge">{team.isComputer ? 'Computer' : team.ownerUserId === user.id ? 'Your team' : 'Human'}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p>No teams yet. Open the Team tab to create yours.</p>
            )}
          </section>
            </>
          )}

          {activeTab === 'team' && (
          <section className="panel wide-panel">
            {!myTeam ? (
              <div className="team-setup">
                <h2>{teamForm.isComputer ? 'Add a computer team' : 'Create your team'}</h2>
                <form onSubmit={createTeam} className="stacked-form team-create-form">
                  <label>
                    Team name
                    <input value={teamForm.name} onChange={(event) => setTeamForm({ ...teamForm, name: event.target.value })} />
                  </label>
                  {isCommissioner && (
                    <label className="computer-toggle">
                      <input type="checkbox" checked={teamForm.isComputer} onChange={(event) => setTeamForm({ ...teamForm, isComputer: event.target.checked })} />
                      <span>Computer team</span>
                    </label>
                  )}
                  <p className="form-help">{teamForm.isComputer ? 'Computer teams manage their own lineup automatically.' : `This team will belong to ${user.name}.`}</p>
                  <button type="submit">{teamForm.isComputer ? 'Add computer team' : 'Create my team'}</button>
                </form>
              </div>
            ) : (
              <>
                <div className="team-header team-page-header">
                  <div>
                    <p className="eyebrow">Your team</p>
                    <h2>{myTeam.name}</h2>
                    <p>{myTeam.ownerName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => myTeam.pendingBooster.length > 0
                      ? setAwardReview({ teamId: myTeam.id, kind: 'booster', cards: myTeam.pendingBooster })
                      : void openBoosterPack(myTeam.id)}
                  >
                    {myTeam.pendingBooster.length > 0 ? 'Review booster' : 'Open booster'}
                  </button>
                </div>

                {isCommissioner && (
                  <form onSubmit={createTeam} className="computer-team-form">
                    <label>
                      Computer team name
                      <input value={teamForm.isComputer ? teamForm.name : ''} onChange={(event) => setTeamForm({ name: event.target.value, isComputer: true })} placeholder="Gridiron CPU" />
                    </label>
                    <button type="submit" data-computer-team="true">Add computer team</button>
                  </form>
                )}

                <div className="roster-filter-bar">
                  <div>
                    <strong>Filter roster</strong>
                    <span>Applies to starters and bench</span>
                  </div>
                  <PositionFilters value={rosterPositionFilter} onChange={setRosterPositionFilter} />
                </div>

                <div className="lineup-workspace">
                  <div className="lineup-lane starters-lane">
                    <div className="lane-heading">
                      <div>
                        <p className="eyebrow">This week</p>
                        <h3>Starters</h3>
                      </div>
                      <span>{(lineupDrafts[myTeam.id] ?? []).length} / 7</span>
                    </div>
                    <div className="player-card-grid">
                      {myTeam.cards
                        .filter((card) => (lineupDrafts[myTeam.id] ?? []).includes(card.id))
                        .filter((card) => rosterPositionFilter === 'ALL' || card.position === rosterPositionFilter)
                        .map((card) => (
                          <div key={card.id} className="roster-card-action">
                            <PlayerCard card={card} onSelect={setSelectedStatsCard} />
                            <div className="roster-actions">
                              <button type="button" className="secondary-button" onClick={() => {
                                if (swapCandidateId) {
                                  const next = (lineupDrafts[myTeam.id] ?? []).map((id) => id === card.id ? swapCandidateId : id)
                                  setLineupDrafts((current) => ({ ...current, [myTeam.id]: next }))
                                  setSwapCandidateId(null)
                                  void saveLineup(myTeam.id, next, 'Starter and bench players swapped.')
                                } else {
                                  const next = (lineupDrafts[myTeam.id] ?? []).filter((id) => id !== card.id)
                                  setLineupDrafts((current) => ({ ...current, [myTeam.id]: next }))
                                  void saveLineup(myTeam.id, next, `${card.name} moved to the bench.`)
                                }
                              }} disabled={lineupSaving}>{swapCandidateId ? 'Swap out' : 'Move to bench'}</button>
                            </div>
                          </div>
                        ))}
                      {myTeam.cards
                        .filter((card) => (lineupDrafts[myTeam.id] ?? []).includes(card.id))
                        .filter((card) => rosterPositionFilter === 'ALL' || card.position === rosterPositionFilter)
                        .length === 0 && (
                        <div className="empty-lane">{(lineupDrafts[myTeam.id] ?? []).length === 0 ? "Choose players from your bench to build this week's lineup." : 'No starters at this position.'}</div>
                      )}
                    </div>
                  </div>

                  <div className="lineup-lane bench-lane">
                    <div className="lane-heading">
                      <div>
                        <p className="eyebrow">Available</p>
                        <h3>Bench</h3>
                      </div>
                      <span>{myTeam.cards.length - (lineupDrafts[myTeam.id] ?? []).length} cards</span>
                    </div>
                    {swapCandidateId && <p className="swap-hint">Select “Swap out” on a starter to complete the swap.</p>}
                    <div className="player-card-grid">
                      {myTeam.cards
                        .filter((card) => !(lineupDrafts[myTeam.id] ?? []).includes(card.id))
                        .filter((card) => rosterPositionFilter === 'ALL' || card.position === rosterPositionFilter)
                        .map((card) => (
                          <div key={card.id} className={`roster-card-action ${swapCandidateId === card.id ? 'swap-selected' : ''}`}>
                            <PlayerCard card={card} onSelect={setSelectedStatsCard} />
                            <div className="roster-actions">
                              <button type="button" onClick={() => {
                                const starters = lineupDrafts[myTeam.id] ?? []
                                if (starters.length < 7) {
                                  const next = [...starters, card.id]
                                  setLineupDrafts((current) => ({ ...current, [myTeam.id]: next }))
                                  void saveLineup(myTeam.id, next, `${card.name} added to the starting lineup.`)
                                } else {
                                  setSwapCandidateId(card.id)
                                  setStatusMessage(`Choose a starter to swap with ${card.name}.`)
                                }
                              }} disabled={swapCandidateId === card.id || lineupSaving}>Start</button>
                              <button
                                type="button"
                                className="danger-button"
                                onClick={() => setCardPendingDrop({ teamId: myTeam.id, card })}
                                disabled={lineupSaving || !!getDropRestriction(myTeam.cards, card)}
                                title={getDropRestriction(myTeam.cards, card) ?? `Drop ${card.name}`}
                              >
                                {getDropRestriction(myTeam.cards, card) ? 'Required' : 'Drop'}
                              </button>
                            </div>
                          </div>
                        ))}
                      {myTeam.cards
                        .filter((card) => !(lineupDrafts[myTeam.id] ?? []).includes(card.id))
                        .filter((card) => rosterPositionFilter === 'ALL' || card.position === rosterPositionFilter)
                        .length === 0 && (
                        <div className="empty-lane">{myTeam.cards.length === (lineupDrafts[myTeam.id] ?? []).length ? 'Every rostered player is starting.' : 'No bench players at this position.'}</div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="autosave-note">
                  <span className={lineupSaving ? 'saving-dot active' : 'saving-dot'} />
                  {lineupSaving ? 'Saving lineup…' : 'Lineup changes save automatically.'}
                </div>

                {myTeam.pendingBooster.length > 0 && (
                  <div className="booster-box">
                    <div>
                      <h4>Booster waiting for review</h4>
                      <p>{myTeam.pendingBooster.length} cards need your keep or discard choices.</p>
                    </div>
                    <button type="button" onClick={() => setAwardReview({ teamId: myTeam.id, kind: 'booster', cards: myTeam.pendingBooster })}>Review cards</button>
                  </div>
                )}
              </>
            )}
          </section>
          )}

          {activeTab === 'season' && (
            <>
          <section className="panel">
            <h2>Schedule</h2>
            {league?.schedule.length ? (
              <div className="schedule-stack">
                <div className="season-toolbar">
                  <strong>Current week: {league.currentWeek ?? 1}</strong>
                  <button type="button" className="secondary-button" onClick={() => void resolveWeek()} disabled={!isCommissioner}>Resolve week by lineup score</button>
                  <button type="button" onClick={() => void advanceSeason()} disabled={!isCommissioner || league.seasonStatus === 'complete'}>{league.seasonStatus === 'complete' ? 'Season complete' : 'Advance season'}</button>
                </div>
                {league.schedule.map((match) => {
                  const winnerName = match.winner === match.homeTeamId
                    ? match.homeTeamName
                    : match.winner === match.awayTeamId
                      ? match.awayTeamName
                      : null

                  return (
                    <div key={match.id} className="match-card">
                      <span className="match-week">Week {match.week}</span>
                      {match.phase === 'playoff' && <span className="playoff-label">Playoff</span>}
                      <div className="match-lineup">
                        <strong>{match.homeTeamName}</strong>
                        <span>vs</span>
                        <strong>{match.awayTeamName}</strong>
                      </div>
                      {winnerName ? (
                        <div className="winner-pill">
                          Winner: {winnerName}
                          {match.homeScore !== undefined && match.awayScore !== undefined ? ` • ${match.homeScore}-${match.awayScore}` : ''}
                        </div>
                      ) : (
                        <div className="match-actions">
                          <button type="button" onClick={() => void resolveMatch(match.id, match.homeTeamId)} disabled={!isCommissioner || match.week !== league.currentWeek}>Home wins</button>
                          <button type="button" onClick={() => void resolveMatch(match.id, match.awayTeamId)} disabled={!isCommissioner || match.week !== league.currentWeek}>Away wins</button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <p>No schedule yet. Create at least two teams and generate it.</p>
            )}
          </section>

          <section className="panel">
            <h2>Standings</h2>
            {league && standings.length > 0 ? (
              <div className="standings-list">
                {standings.map((entry, index) => (
                  <div key={entry.teamId} className="standing-row">
                    <span>#{index + 1}</span>
                    <strong>{entry.teamName}</strong>
                    <span>{entry.wins}-{entry.losses}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p>Resolve matchups to populate the league standings.</p>
            )}
          </section>
            </>
          )}

          {activeTab === 'trades' && (
          <section className="panel">
            <h2>Trade board</h2>
            {league ? (
              <div className="trade-box">
                <div className="trade-selects">
                  <label>
                    From team
                    <select value={tradeForm.fromTeamId} onChange={(event) => setTradeForm({ ...tradeForm, fromTeamId: event.target.value })}>
                      <option value="">Select</option>
                      {league.teams.filter((team) => !team.isComputer && team.ownerUserId === user.id).map((team) => (
                        <option key={team.id} value={team.id}>{team.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    To team
                    <select value={tradeForm.toTeamId} onChange={(event) => setTradeForm({ ...tradeForm, toTeamId: event.target.value })}>
                      <option value="">Select</option>
                      {league.teams
                        .filter((team) => !team.isComputer && team.id !== tradeForm.fromTeamId)
                        .map((team) => (
                          <option key={team.id} value={team.id}>{team.name}</option>
                        ))}
                    </select>
                  </label>
                </div>

                <div className="trade-columns">
                  <div>
                    <h4>Offered cards</h4>
                    {currentTeam ? (
                      currentTeam.cards.map((card) => (
                        <label key={card.id} className="check-row">
                          <input
                            type="checkbox"
                            checked={tradeForm.offeredCardIds.includes(card.id)}
                            onChange={() => {
                              setTradeForm((current) => ({
                                ...current,
                                offeredCardIds: current.offeredCardIds.includes(card.id)
                                  ? current.offeredCardIds.filter((id) => id !== card.id)
                                  : [...current.offeredCardIds, card.id],
                              }))
                            }}
                          />
                          <span>{card.position} - {card.name}</span>
                        </label>
                      ))
                    ) : <p>Select a team.</p>}
                  </div>

                  <div>
                    <h4>Requested cards</h4>
                    {selectedTeam ? (
                      selectedTeam.cards.map((card) => (
                        <label key={card.id} className="check-row">
                          <input
                            type="checkbox"
                            checked={tradeForm.requestedCardIds.includes(card.id)}
                            onChange={() => {
                              setTradeForm((current) => ({
                                ...current,
                                requestedCardIds: current.requestedCardIds.includes(card.id)
                                  ? current.requestedCardIds.filter((id) => id !== card.id)
                                  : [...current.requestedCardIds, card.id],
                              }))
                            }}
                          />
                          <span>{card.position} - {card.name}</span>
                        </label>
                      ))
                    ) : <p>Select a target team.</p>}
                  </div>
                </div>

                <button type="button" onClick={makeTradeOffer}>Submit trade</button>

                {leagueTrades.length > 0 && (
                  <div className="trade-offers-box">
                    <h4>Pending trade board</h4>
                    {leagueTrades.map((trade) => {
                      const fromTeam = league.teams.find((team) => team.id === trade.fromTeamId)
                      const toTeam = league.teams.find((team) => team.id === trade.toTeamId)
                      const fromCards = fromTeam?.cards.filter((card) => trade.offeredCardIds.includes(card.id)) ?? []
                      const toCards = toTeam?.cards.filter((card) => trade.requestedCardIds.includes(card.id)) ?? []

                      return (
                        <div key={trade.id} className="trade-offer-row">
                          <div className="trade-offer-meta">
                            <strong>{fromTeam?.name ?? 'Unknown'} → {toTeam?.name ?? 'Unknown'}</strong>
                            <span>{trade.status}</span>
                          </div>
                          <p>{fromCards.map((card) => `${card.position} ${card.name}`).join(', ') || 'No cards selected'}</p>
                          <p>for {toCards.map((card) => `${card.position} ${card.name}`).join(', ') || 'No cards selected'}</p>
                          {trade.status === 'pending' && toTeam?.ownerUserId === user.id && (
                            <div className="match-actions">
                              <button type="button" onClick={() => void respondToTrade(trade.id, 'accepted')}>Accept</button>
                              <button type="button" className="secondary-button" onClick={() => void respondToTrade(trade.id, 'rejected')}>Reject</button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : (
              <p>Create or join a league to offer trades.</p>
            )}
          </section>
          )}
          </main>
        </>
      ) : (
        <>
          <nav className="tab-menu" aria-label="Welcome sections">
            <button type="button" className={activeTab === 'signin' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'signin' ? 'page' : undefined} onClick={() => setActiveTab('signin')}>Sign in</button>
            <button type="button" className={activeTab === 'guide' ? 'tab-button active' : 'tab-button'} aria-current={activeTab === 'guide' ? 'page' : undefined} onClick={() => setActiveTab('guide')}>How to play</button>
          </nav>

          <main className="dashboard guest-dashboard">
          {activeTab === 'signin' && (
          <section className="panel">
            <h2>Account</h2>
            <form onSubmit={handleAuthSubmit} className="stacked-form">
              {authMode === 'register' && (
                <label>
                  Name
                  <input value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} />
                </label>
              )}
              <label>
                Email
                <input type="email" value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} />
              </label>
              <label>
                Password
                <input type="password" minLength={8} value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} />
              </label>
              <button type="submit">{authMode === 'login' ? 'Log in' : 'Create account'}</button>
              <button type="button" className="secondary-button" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>
                {authMode === 'login' ? 'Need an account?' : 'Already have an account?'}
              </button>
            </form>
          </section>
          )}

          {activeTab === 'guide' && (
            <section className="panel wide-panel guide-panel">
              <div className="guide-intro">
                <p className="eyebrow">Build your roster. Win your league.</p>
                <h2>Play football fantasy with a card collection</h2>
                <p>Create a league with friends, draft a starting roster, and compete in weekly head-to-head matchups using lineup cards.</p>
              </div>
              <div className="guide-grid">
                <article className="guide-card">
                  <span className="guide-number">01</span>
                  <h3>Create or join a league</h3>
                  <p>Start your own league or enter with an invitation from a commissioner.</p>
                </article>
                <article className="guide-card">
                  <span className="guide-number">02</span>
                  <h3>Build a team</h3>
                  <p>Collect player cards, open boosters, set a seven-card lineup, and trade with rivals.</p>
                </article>
                <article className="guide-card">
                  <span className="guide-number">03</span>
                  <h3>Chase the championship</h3>
                  <p>Follow the weekly schedule, resolve matchups, climb the standings, and win the playoffs.</p>
                </article>
              </div>
              <button type="button" className="guide-action" onClick={() => setActiveTab('signin')}>Get started</button>
            </section>
          )}
          </main>
        </>
      )}
      <footer className="player-data-footer">
        <span>Player identity and roster data from nflverse, licensed CC BY 4.0.</span>
        {playerDataStatus?.catalog.count ? (
          <span>
            {playerDataStatus.catalog.count.toLocaleString()} eligible players · Last sync{' '}
            {new Date(playerDataStatus.catalog.last_seen_at ?? '').toLocaleDateString()}
          </span>
        ) : (
          <span>Player catalog syncs when the first team is created.</span>
        )}
      </footer>
      {awardReview && (
        <AwardReviewModal
          key={`${awardReview.kind}-${awardReview.teamId}`}
          review={awardReview}
          saving={awardSaving}
          errorMessage={errorMessage}
          onClose={() => setAwardReview(null)}
          onSave={(discardCardIds) => void saveAwardChoices(discardCardIds)}
          onSelectCard={setSelectedStatsCard}
        />
      )}
      {selectedStatsCard && (
        <PlayerStatsModal card={selectedStatsCard} onClose={() => setSelectedStatsCard(null)} />
      )}
      {cardPendingDrop && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            setCardPendingDrop(null)
          }
        }}>
          <section className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="drop-card-title">
            <span className="modal-icon" aria-hidden="true">!</span>
            <h2 id="drop-card-title">Drop {cardPendingDrop.card.name}?</h2>
            <p>This removes the card from your roster and any current lineup. This action cannot be undone.</p>
            <div className="confirmation-card">
              {cardPendingDrop.card.headshotUrl ? (
                <img src={cardPendingDrop.card.headshotUrl} alt="" />
              ) : (
                <span>{cardPendingDrop.card.position}</span>
              )}
              <div>
                <strong>{cardPendingDrop.card.name}</strong>
                <small>{cardPendingDrop.card.position} · {cardPendingDrop.card.team} · {getCardScore(cardPendingDrop.card)} PWR</small>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setCardPendingDrop(null)}>Keep card</button>
              <button type="button" className="danger-button" onClick={() => void dropCard(cardPendingDrop.teamId, cardPendingDrop.card)}>Drop card</button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

export default App
