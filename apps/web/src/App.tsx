import { useEffect, useMemo, useState } from 'react'
import './App.css'

type Card = {
  id: string
  name: string
  position: string
  team: string
  rarity: string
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

type LeagueInvite = {
  id: string
  leagueId: string
  email: string
  status: 'pending' | 'accepted'
  league: League
}

type LeagueInviteStatus = {
  id: string
  leagueId: string
  email: string
  status: 'pending' | 'accepted'
  createdAt: string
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

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' })
  const [league, setLeague] = useState<League | null>(null)
  const [myLeagues, setMyLeagues] = useState<League[]>([])
  const [pendingInvites, setPendingInvites] = useState<LeagueInvite[]>([])
  const [availableLeagues, setAvailableLeagues] = useState<League[]>([])
  const [leagueMembers, setLeagueMembers] = useState<LeagueMember[]>([])
  const [inviteRecords, setInviteRecords] = useState<LeagueInviteStatus[]>([])
  const [leagueTrades, setLeagueTrades] = useState<TradeOffer[]>([])
  const [leagueForm, setLeagueForm] = useState({ name: 'Sunset League', commissionerName: '' })
  const isCommissioner = !!user && leagueMembers.some((member) => member.userId === user.id && member.role === 'commissioner')
  const [inviteEmail, setInviteEmail] = useState('')
  const [teamForm, setTeamForm] = useState({ name: 'Blue Thunder', ownerName: '' })
  const [joinLeagueId, setJoinLeagueId] = useState('')
  const [tradeForm, setTradeForm] = useState({
    fromTeamId: '',
    toTeamId: '',
    offeredCardIds: [] as string[],
    requestedCardIds: [] as string[],
  })
  const [discardIds, setDiscardIds] = useState<string[]>([])
  const [lineupDrafts, setLineupDrafts] = useState<Record<string, string[]>>({})
  const [statusMessage, setStatusMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  const refreshLeague = async () => {
    if (!localStorage.getItem(TOKEN_KEY)) {
      setAvailableLeagues([])
      setMyLeagues([])
      setPendingInvites([])
      setLeague(null)
      return
    }

    try {
      const data = await apiRequest<League[]>('/leagues')
      setAvailableLeagues(data)

      const joined = await apiRequest<League[]>('/me/leagues')
      const invites = await apiRequest<LeagueInvite[]>('/me/invites')
      setMyLeagues(joined)
      const pending = invites.filter((entry) => entry.status === 'pending')
      setPendingInvites(pending)

      const selected = joined.find((entry) => entry.id === league?.id)
        ?? pending.find((entry) => entry.leagueId === league?.id)?.league
        ?? joined[0]
        ?? pending[0]?.league
        ?? data[0]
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
      setTeamForm((current) => ({ ...current, ownerName: response.user.name }))
      setAuthForm({ name: '', email: '', password: '' })
      setStatusMessage(authMode === 'login' ? `Welcome back, ${response.user.name}.` : `Account created for ${response.user.name}.`)
      setErrorMessage('')
      await refreshLeague()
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
      setStatusMessage(`League "${nextLeague.name}" created.`)
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to create league.'
      setErrorMessage(message)
    }
  }

  const joinLeague = async (leagueIdOverride?: string) => {
    const targetLeagueId = (leagueIdOverride ?? joinLeagueId).trim()

    if (!user || !targetLeagueId) {
      setErrorMessage('Select a league and sign in first.')
      return
    }

    try {
      await apiRequest(`/leagues/${targetLeagueId}/join`, {
        method: 'POST',
      })
      setJoinLeagueId('')
      setStatusMessage('You joined the league.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to join league.'
      setErrorMessage(message)
    }
  }

  const invitePlayer = async () => {
    if (!league || !inviteEmail.trim()) {
      setErrorMessage('Provide an email to invite.')
      return
    }

    try {
      await apiRequest(`/leagues/${league.id}/invites`, {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail }),
      })
      setInviteEmail('')
      setStatusMessage(`Invitation sent to ${inviteEmail}.`)
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invite failed.'
      setErrorMessage(message)
    }
  }

  const createTeam = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!league) {
      setErrorMessage('Create a league before adding teams.')
      return
    }

    try {
      await apiRequest(`/leagues/${league.id}/teams`, {
        method: 'POST',
        body: JSON.stringify({
          ...teamForm,
          ownerName: teamForm.ownerName || user?.name || 'Owner',
        }),
      })
      setTeamForm({ name: '', ownerName: user?.name ?? '' })
      setStatusMessage(`Team ${teamForm.name} created.`)
      setErrorMessage('')
      await refreshLeague()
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
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open booster.'
      setErrorMessage(message)
    }
  }

  const resolveBooster = async (teamId: string) => {
    if (!league) {
      return
    }

    const team = league.teams.find((candidate) => candidate.id === teamId)
    if (!team || team.pendingBooster.length === 0) {
      setErrorMessage('No booster available to resolve.')
      return
    }

    if (discardIds.length !== team.pendingBooster.length) {
      setErrorMessage(`Select exactly ${team.pendingBooster.length} roster cards to discard.`)
      return
    }

    try {
      await apiRequest(`/teams/${teamId}/booster/discard`, {
        method: 'POST',
        body: JSON.stringify({ discardCardIds: discardIds }),
      })
      setDiscardIds([])
      setStatusMessage('Booster resolved and roster updated.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to resolve booster.'
      setErrorMessage(message)
    }
  }

  const saveLineup = async (teamId: string) => {
    const selected = lineupDrafts[teamId] ?? []
    if (selected.length === 0) {
      setErrorMessage('Select at least one card for the weekly lineup.')
      return
    }

    try {
      await apiRequest(`/teams/${teamId}/lineup`, {
        method: 'POST',
        body: JSON.stringify({ selectedCardIds: selected }),
      })
      setStatusMessage('Weekly lineup saved.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to save lineup.'
      setErrorMessage(message)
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
        setTeamForm((current) => ({ ...current, ownerName: response.user.name }))
        await refreshLeague()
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

  const loadLeagueInvites = async (leagueId: string) => {
    try {
      const records = await apiRequest<LeagueInviteStatus[]>(`/leagues/${leagueId}/invites`)
      setInviteRecords(records)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load invite records.'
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

  const revokeInvite = async (inviteId: string) => {
    if (!league) {
      return
    }

    try {
      await apiRequest(`/leagues/${league.id}/invites/${inviteId}`, {
        method: 'DELETE',
      })
      setStatusMessage('Invite removed.')
      setErrorMessage('')
      await refreshLeague()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to remove invite.'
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
      setInviteRecords([])
      setLeagueTrades([])
      return
    }

    void loadLeagueMembers(league.id)
    void loadLeagueInvites(league.id)
    void loadLeagueTrades(league.id)

    setLineupDrafts((current) => {
      const next = { ...current }
      for (const team of league.teams) {
        next[team.id] = team.lineup.map((card) => card.id)
      }
      return next
    })

    if (!tradeForm.fromTeamId && league.teams[0]) {
      setTradeForm((current) => ({ ...current, fromTeamId: league.teams[0].id }))
    }
  }, [league, tradeForm.fromTeamId])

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

      {user ? (
        <main className="dashboard">
          <section className="panel">
            <h2>Account</h2>
            <div className="stacked-form">
              <p>Signed in as <strong>{user.name}</strong></p>
              <p>{user.email}</p>
              <button type="button" onClick={logout}>Log out</button>
            </div>
          </section>

          <section className="panel">
            <h2>My leagues</h2>
            <div className="stacked-form">
              <label>
                Join league ID
                <input value={joinLeagueId} onChange={(event) => setJoinLeagueId(event.target.value)} placeholder="league id" />
              </label>
              <button type="button" onClick={() => void joinLeague()}>Join with invite</button>

              {pendingInvites.length > 0 && (
                <div>
                  <h3>Pending invites</h3>
                  <ul className="compact-list">
                    {pendingInvites.map((entry) => (
                      <li key={entry.id}>
                        <button type="button" className="ghost-button" onClick={() => void joinLeague(entry.leagueId)}>{entry.league.name}</button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {myLeagues.length > 0 ? (
                <div>
                  <h3>Joined leagues</h3>
                  <ul className="compact-list">
                    {myLeagues.map((entry) => (
                      <li key={entry.id}><button type="button" className="ghost-button" onClick={() => setLeague(entry)}>{entry.name}</button></li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p>No joined leagues yet.</p>
              )}
            </div>
          </section>

          <section className="panel">
            <h2>Available leagues</h2>
            {availableLeagues.length > 0 ? (
              <ul className="compact-list">
                {availableLeagues.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" className="ghost-button" onClick={() => setLeague(entry)}>{entry.name}</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No leagues available yet.</p>
            )}
          </section>

          <section className="panel">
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
              <label>
                Email
                <input value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="player@example.com" disabled={!league || !isCommissioner} />
              </label>
              <button type="button" onClick={invitePlayer} disabled={!league || !isCommissioner}>Send invite</button>
              {!isCommissioner && league && <p>Only the commissioner can send invites.</p>}
              {league && (inviteRecords.length > 0 || league.invites.length > 0) && (
                <ul className="invite-list">
                  {(inviteRecords.length > 0 ? inviteRecords : league.invites.map((invite) => ({
                    id: invite,
                    leagueId: league.id,
                    email: invite,
                    status: 'pending' as const,
                    createdAt: new Date().toISOString(),
                  }))).map((invite) => (
                    <li key={invite.id} className="invite-row">
                      <div className="invite-main">
                        <strong>{invite.email}</strong>
                        <span className="status-badge">{invite.status}</span>
                      </div>
                      {isCommissioner && invite.id !== invite.email && (
                        <button type="button" className="secondary-button" onClick={() => void revokeInvite(invite.id)}>Remove</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="panel wide-panel">
            <h2>Manage teams</h2>
            {league ? (
              <form onSubmit={createTeam} className="stacked-form inline-form">
                <label>
                  Team name
                  <input value={teamForm.name} onChange={(event) => setTeamForm({ ...teamForm, name: event.target.value })} />
                </label>
                <label>
                  Owner name
                  <input value={teamForm.ownerName || user.name} onChange={(event) => setTeamForm({ ...teamForm, ownerName: event.target.value })} />
                </label>
                <button type="submit">Add team</button>
              </form>
            ) : (
              <p>Create or join a league to add teams.</p>
            )}

            {league?.teams.length ? (
              <div className="teams-grid">
                {league.teams.map((team) => {
                  const counts = getRosterCounts(team.cards)
                  return (
                    <article key={team.id} className="team-card">
                      <div className="team-header">
                        <div>
                          <h3>{team.name}</h3>
                          <p>{team.ownerName}</p>
                        </div>
                        <button type="button" onClick={() => openBoosterPack(team.id)}>Open booster</button>
                      </div>

                      <div className="counts-grid">
                        <span>QB {counts.QB}</span>
                        <span>RB {counts.RB}</span>
                        <span>WR {counts.WR}</span>
                        <span>TE {counts.TE}</span>
                        <span>K {counts.K}</span>
                        <span>DEF {counts.DEF}</span>
                      </div>

                      <div className="roster-list">
                        {team.cards.map((card) => (
                          <span key={card.id} className="token"><strong>{card.position}</strong> {card.name}</span>
                        ))}
                      </div>

                      <div className="lineup-box">
                        <h4>Weekly lineup</h4>
                        <p>{team.lineup.length} / 7 cards selected</p>
                        <div className="lineup-cards">
                          {team.cards.map((card) => (
                            <label key={card.id} className="check-row">
                              <input
                                type="checkbox"
                                checked={(lineupDrafts[team.id] ?? []).includes(card.id)}
                                onChange={() => {
                                  setLineupDrafts((current) => {
                                    const selected = current[team.id] ?? []
                                    const next = selected.includes(card.id)
                                      ? selected.filter((existing) => existing !== card.id)
                                      : [...selected, card.id]
                                    return { ...current, [team.id]: next }
                                  })
                                }}
                              />
                              <span>{card.position} - {card.name}</span>
                            </label>
                          ))}
                        </div>
                        <button type="button" onClick={() => void saveLineup(team.id)}>Save lineup</button>
                      </div>

                      {team.pendingBooster.length > 0 && (
                        <div className="booster-box">
                          <h4>Pending booster</h4>
                          <div className="booster-cards">
                            {team.pendingBooster.map((card) => (
                              <label key={card.id} className="check-row">
                                <input
                                  type="checkbox"
                                  checked={discardIds.includes(card.id)}
                                  onChange={() => {
                                    setDiscardIds((current) =>
                                      current.includes(card.id)
                                        ? current.filter((existing) => existing !== card.id)
                                        : [...current, card.id],
                                    )
                                  }}
                                />
                                <span>{card.position} - {card.name}</span>
                              </label>
                            ))}
                          </div>
                          <button type="button" onClick={() => resolveBooster(team.id)}>
                            Discard {team.pendingBooster.length} cards
                          </button>
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            ) : null}
          </section>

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

          <section className="panel">
            <h2>Trade board</h2>
            {league ? (
              <div className="trade-box">
                <div className="trade-selects">
                  <label>
                    From team
                    <select value={tradeForm.fromTeamId} onChange={(event) => setTradeForm({ ...tradeForm, fromTeamId: event.target.value })}>
                      <option value="">Select</option>
                      {league.teams.map((team) => (
                        <option key={team.id} value={team.id}>{team.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    To team
                    <select value={tradeForm.toTeamId} onChange={(event) => setTradeForm({ ...tradeForm, toTeamId: event.target.value })}>
                      <option value="">Select</option>
                      {league.teams
                        .filter((team) => team.id !== tradeForm.fromTeamId)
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
                          {trade.status === 'pending' && (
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
        </main>
      ) : (
        <main className="dashboard">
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
        </main>
      )}
    </div>
  )
}

export default App
