import { useEffect, useMemo, useState } from 'react'
import './App.css'

type Card = {
  id: string
  name: string
  position: string
  team: string
  rarity: string
}

type Team = {
  id: string
  name: string
  ownerName: string
  cards: Card[]
  pendingBooster: Card[]
}

type League = {
  id: string
  name: string
  commissionerName: string
  invites: string[]
  teams: Team[]
  schedule: Array<{ id: string; week: number; homeTeamName: string; awayTeamName: string }>
  updatedAt: string
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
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
  const [league, setLeague] = useState<League | null>(null)
  const [leagueForm, setLeagueForm] = useState({ name: 'Sunset League', commissionerName: 'Coach Carter' })
  const [inviteEmail, setInviteEmail] = useState('')
  const [teamForm, setTeamForm] = useState({ name: 'Blue Thunder', ownerName: 'Morgan' })
  const [tradeForm, setTradeForm] = useState({
    fromTeamId: '',
    toTeamId: '',
    offeredCardIds: [] as string[],
    requestedCardIds: [] as string[],
  })
  const [discardIds, setDiscardIds] = useState<string[]>([])
  const [statusMessage, setStatusMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  const refreshLeague = async () => {
    try {
      const data = await apiRequest<League[]>('/leagues')
      if (data.length > 0) {
        setLeague(data[0])
      } else {
        setLeague(null)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load league data.'
      setErrorMessage(message)
    }
  }

  const createLeague = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    try {
      const nextLeague = await apiRequest<League>('/leagues', {
        method: 'POST',
        body: JSON.stringify(leagueForm),
      })
      setLeague(nextLeague)
      setStatusMessage(`League "${nextLeague.name}" created.`)
      setErrorMessage('')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to create league.'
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
        body: JSON.stringify(teamForm),
      })
      setTeamForm({ name: '', ownerName: '' })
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
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not create trade.'
      setErrorMessage(message)
    }
  }

  useEffect(() => {
    void refreshLeague()
  }, [])

  const currentTeam = useMemo(
    () => league?.teams.find((team) => team.id === tradeForm.fromTeamId) ?? null,
    [league, tradeForm.fromTeamId],
  )

  const selectedTeam = league?.teams.find((team) => team.id === tradeForm.toTeamId) ?? null

  useEffect(() => {
    if (!league) {
      return
    }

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

      <main className="dashboard">
        <section className="panel">
          <h2>Create a league</h2>
          <form onSubmit={createLeague} className="stacked-form">
            <label>
              League name
              <input value={leagueForm.name} onChange={(event) => setLeagueForm({ ...leagueForm, name: event.target.value })} />
            </label>
            <label>
              Commissioner name
              <input value={leagueForm.commissionerName} onChange={(event) => setLeagueForm({ ...leagueForm, commissionerName: event.target.value })} />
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
              <p>Teams: {league.teams.length}</p>
              <p>Invites: {league.invites.length}</p>
              <button type="button" onClick={generateSchedule}>Generate schedule</button>
            </div>
          ) : (
            <p>No league yet. Start by creating one.</p>
          )}
        </section>

        <section className="panel">
          <h2>Invite players</h2>
          <div className="stacked-form">
            <label>
              Email
              <input value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="player@example.com" />
            </label>
            <button type="button" onClick={invitePlayer} disabled={!league}>Send invite</button>
            {league && league.invites.length > 0 && (
              <ul className="compact-list">
                {league.invites.map((invite) => (
                  <li key={invite}>{invite}</li>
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
                <input value={teamForm.ownerName} onChange={(event) => setTeamForm({ ...teamForm, ownerName: event.target.value })} />
              </label>
              <button type="submit">Add team</button>
            </form>
          ) : (
            <p>Create a league to add teams.</p>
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
            <ul className="schedule-list">
              {league.schedule.map((match) => (
                <li key={match.id}>
                  <span>Week {match.week}</span>
                  <strong>{match.homeTeamName}</strong>
                  <span>vs</span>
                  <strong>{match.awayTeamName}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p>No schedule yet. Create at least two teams and generate it.</p>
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
            </div>
          ) : (
            <p>Create a league to offer trades.</p>
          )}
        </section>
      </main>
    </div>
  )
}

export default App
