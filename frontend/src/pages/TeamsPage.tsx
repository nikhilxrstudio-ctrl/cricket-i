import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, getCachedApi } from '../api/client';
import { TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

interface TeamRow {
  id: number;
  name: string;
  gender: string;
  logoUrl?: string | null;
  totalMatches?: number;
}

type TeamTab = 'overview' | 'phases' | 'h2h' | 'rankings' | 'matches';

export function TeamsPage() {
  const [search, setSearch] = useState('');
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [opponentId, setOpponentId] = useState<number | null>(null);
  const [format, setFormat] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [tab, setTab] = useState<TeamTab>('overview');

  const [stats, setStats] = useState<any>(null);
  const [h2h, setH2h] = useState<any>(null);
  const [rankings, setRankings] = useState<any>(null);
  const [rankCategory, setRankCategory] = useState<'wins' | 'winPct' | 'runs' | 'avgScore' | 'wickets' | 'economy' | 'chasing'>('wins');
  const [teamMatches, setTeamMatches] = useState<any[]>([]);
  const [matchesPage, setMatchesPage] = useState(1);
  const [matchesMeta, setMatchesMeta] = useState<{ total: number; totalPages: number }>({ total: 0, totalPages: 1 });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTeams = () => {
    apiGet<{ data: TeamRow[] }>('/teams', { search: search.trim() || undefined, limit: 50 })
      .then((res) => {
        setTeams(res.data || []);
        if (res.data?.length) {
          if (!selectedId) setSelectedId(res.data[0].id);
          if (!opponentId && res.data.length > 1) setOpponentId(res.data[1].id);
        }
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    loadTeams();
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    const params = {
      format: format || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    };
    const cached = getCachedApi<any>(`/teams/${selectedId}/statistics`, params);
    if (cached) {
      setStats(cached);
      setLoading(false);
    } else if (!stats) {
      setLoading(true);
    }
    setError(null);
    apiGet<any>(`/teams/${selectedId}/statistics`, params)
      .then(setStats)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [selectedId, format, startDate, endDate]);

  useEffect(() => {
    if (tab !== 'h2h' || !selectedId || !opponentId || selectedId === opponentId) return;
    apiGet<any>(`/teams/${selectedId}/head-to-head`, {
      opponentId,
      format: format || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    })
      .then(setH2h)
      .catch(() => setH2h(null));
  }, [tab, selectedId, opponentId, format, startDate, endDate]);

  useEffect(() => {
    if (tab !== 'rankings') return;
    apiGet<any>('/teams/rankings', {
      category: rankCategory,
      format: format || undefined,
      minMatches: 5,
      limit: 20,
    })
      .then(setRankings)
      .catch(() => setRankings(null));
  }, [tab, rankCategory, format]);

  useEffect(() => {
    if (tab !== 'matches' || !selectedId) return;
    apiGet<any>(`/teams/${selectedId}/matches`, {
      format: format || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      page: matchesPage,
      limit: 15,
    })
      .then((res) => {
        setTeamMatches(res.data || []);
        setMatchesMeta(res.meta || { total: 0, totalPages: 1 });
      })
      .catch(() => setTeamMatches([]));
  }, [tab, selectedId, format, startDate, endDate, matchesPage]);

  const phaseChartData = stats
    ? [
        {
          phase: 'Powerplay (1-6)',
          'Runs Scored': stats.batting.phases.powerplay.runs,
          'Wickets Lost': stats.batting.phases.powerplay.wicketsLost,
          'Wickets Taken': stats.bowling.phases.powerplayWickets,
        },
        {
          phase: 'Middle (7-15)',
          'Runs Scored': stats.batting.phases.middle.runs,
          'Wickets Lost': stats.batting.phases.middle.wicketsLost,
          'Wickets Taken': stats.bowling.phases.middleWickets,
        },
        {
          phase: 'Death (16+)',
          'Runs Scored': stats.batting.phases.death.runs,
          'Wickets Lost': stats.batting.phases.death.wicketsLost,
          'Wickets Taken': stats.bowling.phases.deathWickets,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Team Analytics</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Cricsheet historical team performance, phase splits, head-to-head &amp; dataset rankings.
          </p>
        </div>
        {stats?.datasetScope?.dateRange?.from && (
          <div className="text-xs bg-slate-100 border border-slate-200 rounded px-3 py-1.5 text-slate-700">
            Dataset: {stats.datasetScope.dateRange.from} to {stats.datasetScope.dateRange.to}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-slate-500 mb-1">Search Team</label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadTeams()}
            placeholder="e.g. India, Australia"
            className="border border-slate-300 rounded px-3 py-1.5 text-xs w-44"
          />
        </div>
        <button onClick={loadTeams} className="bg-blue-700 text-white text-xs px-3 py-1.5 rounded">
          Search
        </button>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Select Team</label>
          <select
            value={selectedId ?? ''}
            onChange={(e) => {
              setSelectedId(Number(e.target.value));
              setMatchesPage(1);
            }}
            className="border border-slate-300 rounded px-3 py-1.5 text-xs w-56"
          >
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.gender})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Format</label>
          <select value={format} onChange={(e) => setFormat(e.target.value)} className="border border-slate-300 rounded px-3 py-1.5 text-xs">
            <option value="">All Formats</option>
            <option value="T20">T20</option>
            <option value="ODI">ODI</option>
            <option value="Test">Test</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">From</label>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border border-slate-300 rounded px-2 py-1.5 text-xs" />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">To</label>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border border-slate-300 rounded px-2 py-1.5 text-xs" />
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {(
          [
            { key: 'overview', label: 'Overview & Splits' },
            { key: 'phases', label: 'Batting & Bowling Phases' },
            { key: 'h2h', label: 'Head-to-Head & Compare' },
            { key: 'rankings', label: 'Rankings' },
            { key: 'matches', label: 'Match History' },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`text-xs px-3 py-1.5 rounded font-medium ${
              tab === t.key ? 'bg-blue-600 text-white' : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} />}
      {loading && <LoadingState />}
      {!loading && !stats && tab !== 'rankings' && <EmptyState />}

      {/* Tab 1: Overview */}
      {stats && !loading && tab === 'overview' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <TeamLogo name={stats.team.name} logoUrl={stats.team.logoUrl} size={44} />
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {stats.team.name} ({stats.team.gender})
                </h3>
                <p className="text-xs text-slate-500">{stats.datasetScope.note}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 mr-1">Last 10:</span>
              {stats.recentFormLast10.map((r: any) => (
                <span
                  key={r.matchId}
                  title={`${r.date} (${r.format}) vs ${r.opponent}`}
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    r.outcome === 'W'
                      ? 'bg-emerald-600 text-white'
                      : r.outcome === 'L'
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-300 text-slate-800'
                  }`}
                >
                  {r.outcome}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <StatCard label="Matches Played" value={stats.matchesPlayed} />
            <StatCard label="Wins / Losses" value={`${stats.wins} / ${stats.losses}`} />
            <StatCard label="Ties / NR / Draws" value={`${stats.ties} / ${stats.noResults} / ${stats.draws}`} />
            <StatCard label="Win % (Decided)" value={stats.winPercentage !== null ? `${stats.winPercentage}%` : '—'} />
            <StatCard label="Runs Scored" value={stats.totalRunsScored.toLocaleString()} />
            <StatCard label="Runs Conceded" value={stats.totalRunsConceded.toLocaleString()} />
            <StatCard label="Avg Runs / Inn" value={stats.avgRunsPerInnings ?? '—'} />
            <StatCard label="Highest / Lowest" value={`${stats.highestTeamTotal ?? '—'} / ${stats.lowestTeamTotal ?? '—'}`} />
            <StatCard label="Wickets Taken" value={stats.totalWicketsTaken} />
            <StatCard label="Bat-1st / Chase Wins" value={`${stats.battingFirstWins} / ${stats.chasingWins}`} />
            <StatCard label="Highest Chase" value={stats.highestSuccessfulChase ?? '—'} />
            <StatCard label="Bowling Economy" value={stats.bowling.economy ?? '—'} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <h4 className="text-xs font-semibold text-slate-700 mb-3">Format-wise Performance</h4>
              <table className="w-full text-xs text-left">
                <thead className="border-b bg-slate-50 text-slate-600">
                  <tr>
                    <th className="py-2 px-2">Format</th>
                    <th className="py-2 px-2 text-right">Matches</th>
                    <th className="py-2 px-2 text-right">Wins</th>
                    <th className="py-2 px-2 text-right">Losses</th>
                    <th className="py-2 px-2 text-right">T / NR / D</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.byFormat.map((f: any) => (
                    <tr key={f.format}>
                      <td className="py-2 px-2 font-medium">{f.format}</td>
                      <td className="py-2 px-2 text-right">{f.matches}</td>
                      <td className="py-2 px-2 text-right font-semibold text-emerald-700">{f.wins}</td>
                      <td className="py-2 px-2 text-right text-rose-700">{f.losses}</td>
                      <td className="py-2 px-2 text-right">{f.ties} / {f.noResults} / {f.draws}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <h4 className="text-xs font-semibold text-slate-700 mb-3">Performance vs Opponents (Top 10)</h4>
              <table className="w-full text-xs text-left">
                <thead className="border-b bg-slate-50 text-slate-600">
                  <tr>
                    <th className="py-2 px-2">Opponent</th>
                    <th className="py-2 px-2 text-right">Matches</th>
                    <th className="py-2 px-2 text-right">Wins</th>
                    <th className="py-2 px-2 text-right">Losses</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.byOpponent.slice(0, 10).map((o: any) => (
                    <tr key={o.opponentId}>
                      <td className="py-2 px-2 font-medium">{o.opponentName}</td>
                      <td className="py-2 px-2 text-right">{o.matches}</td>
                      <td className="py-2 px-2 text-right text-emerald-700 font-semibold">{o.wins}</td>
                      <td className="py-2 px-2 text-right text-rose-700">{o.losses}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Batting & Bowling Phases */}
      {stats && !loading && tab === 'phases' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Batting Run Rate" value={stats.batting.runRate ?? '—'} />
            <StatCard label="4s / 6s Scored" value={`${stats.batting.fours} / ${stats.batting.sixes}`} />
            <StatCard label="Batting Dot-Ball %" value={stats.batting.dotBallPercentage !== null ? `${stats.batting.dotBallPercentage}%` : '—'} />
            <StatCard label="Bowling Dot-Ball %" value={stats.bowling.dotBallPercentage !== null ? `${stats.bowling.dotBallPercentage}%` : '—'} />
            <StatCard label="Bowler Wickets" value={stats.bowling.bowlerWickets} />
            <StatCard label="Wickets / Innings" value={stats.bowling.wicketsPerInnings ?? '—'} />
            <StatCard label="Boundaries Conceded" value={stats.bowling.boundariesConceded} />
            <StatCard label="Extras Scored" value={stats.batting.extras} />
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <h4 className="text-xs font-semibold text-slate-700 mb-1">Phase-wise Batting &amp; Bowling Breakdown</h4>
            <p className="text-[11px] text-slate-500 mb-3">{stats.batting.phasesNote}</p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={phaseChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="phase" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="Runs Scored" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Wickets Taken" fill="#0d9488" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Wickets Lost" fill="#e11d48" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Head-to-Head */}
      {tab === 'h2h' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Opponent Team (Team B)</label>
              <select
                value={opponentId ?? ''}
                onChange={(e) => setOpponentId(Number(e.target.value))}
                className="border border-slate-300 rounded px-3 py-1.5 text-xs w-64"
              >
                {teams
                  .filter((t) => t.id !== selectedId)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.gender})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {h2h && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <StatCard label="H2H Matches" value={h2h.matchesPlayed} />
                <StatCard label={`${h2h.teamA.name} Wins`} value={`${h2h.teamAWins} (${h2h.teamAWinPct ?? 0}%)`} />
                <StatCard label={`${h2h.teamB.name} Wins`} value={`${h2h.teamBWins} (${h2h.teamBWinPct ?? 0}%)`} />
                <StatCard label="Ties / NR / Draws" value={`${h2h.ties} / ${h2h.noResults} / ${h2h.draws}`} />
                <StatCard label="High Scores (A / B)" value={`${h2h.teamAHighest ?? '—'} / ${h2h.teamBHighest ?? '—'}`} />
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h4 className="text-xs font-semibold text-slate-700 mb-2">Recent Head-to-Head Matches</h4>
                {h2h.recentMatches.length === 0 ? (
                  <p className="text-xs text-slate-500">No head-to-head matches found for the selected filter.</p>
                ) : (
                  <table className="w-full text-xs text-left">
                    <thead className="border-b bg-slate-50 text-slate-600">
                      <tr>
                        <th className="py-2 px-2">Date</th>
                        <th className="py-2 px-2">Format</th>
                        <th className="py-2 px-2">Competition</th>
                        <th className="py-2 px-2">Venue</th>
                        <th className="py-2 px-2">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {h2h.recentMatches.map((m: any) => (
                        <tr key={m.id}>
                          <td className="py-2 px-2">{m.date}</td>
                          <td className="py-2 px-2">{m.format}</td>
                          <td className="py-2 px-2">{m.competition}</td>
                          <td className="py-2 px-2">{m.venue || '—'}</td>
                          <td className="py-2 px-2 font-medium">{m.winner}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Rankings */}
      {tab === 'rankings' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: 'wins', label: 'Most Wins' },
                  { key: 'winPct', label: 'Highest Win %' },
                  { key: 'runs', label: 'Most Runs' },
                  { key: 'avgScore', label: 'Avg Innings Score' },
                  { key: 'wickets', label: 'Most Wickets' },
                  { key: 'economy', label: 'Best Economy' },
                  { key: 'chasing', label: 'Chasing Wins' },
                ] as const
              ).map((c) => (
                <button
                  key={c.key}
                  onClick={() => setRankCategory(c.key)}
                  className={`text-xs px-2.5 py-1 rounded border ${
                    rankCategory === c.key ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            {rankings?.disclaimer && <span className="text-[11px] text-slate-500">{rankings.disclaimer}</span>}
          </div>

          {rankings?.rankings && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b bg-slate-50 text-slate-600">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Team</th>
                    <th className="py-2 px-3 text-right">Matches</th>
                    <th className="py-2 px-3 text-right">Wins</th>
                    <th className="py-2 px-3 text-right">Win %</th>
                    <th className="py-2 px-3 text-right">Runs</th>
                    <th className="py-2 px-3 text-right">Avg Score</th>
                    <th className="py-2 px-3 text-right">Wickets</th>
                    <th className="py-2 px-3 text-right">Econ</th>
                    <th className="py-2 px-3 text-right">Chase Wins</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rankings.rankings.map((r: any, idx: number) => (
                    <tr key={r.teamId} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        {r.name} <span className="text-slate-400">({r.gender})</span>
                      </td>
                      <td className="py-2 px-3 text-right">{r.matches}</td>
                      <td className="py-2 px-3 text-right font-semibold text-emerald-700">{r.wins}</td>
                      <td className="py-2 px-3 text-right">{r.winPercentage}%</td>
                      <td className="py-2 px-3 text-right">{r.runsScored.toLocaleString()}</td>
                      <td className="py-2 px-3 text-right">{r.avgScore}</td>
                      <td className="py-2 px-3 text-right">{r.wicketsTaken}</td>
                      <td className="py-2 px-3 text-right">{r.economy}</td>
                      <td className="py-2 px-3 text-right">{r.chasingWins}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Match History */}
      {tab === 'matches' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-slate-50 text-slate-600">
                <tr>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Format</th>
                  <th className="py-2 px-3">Match</th>
                  <th className="py-2 px-3">Competition</th>
                  <th className="py-2 px-3">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teamMatches.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3">{m.matchDate.slice(0, 10)}</td>
                    <td className="py-2 px-3">{m.format}</td>
                    <td className="py-2 px-3 font-medium">
                      {m.team1.name} vs {m.team2.name}
                    </td>
                    <td className="py-2 px-3 text-slate-600">{m.competition?.name || '—'}</td>
                    <td className="py-2 px-3">{m.winner ? `${m.winner.name} won` : m.resultType || 'Completed'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {matchesMeta.totalPages > 1 && (
            <div className="flex justify-between items-center text-xs text-slate-600">
              <span>
                Page {matchesPage} of {matchesMeta.totalPages} ({matchesMeta.total} matches)
              </span>
              <div className="flex gap-2">
                <button
                  disabled={matchesPage <= 1}
                  onClick={() => setMatchesPage((p) => p - 1)}
                  className="px-3 py-1 border rounded bg-white disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  disabled={matchesPage >= matchesMeta.totalPages}
                  onClick={() => setMatchesPage((p) => p + 1)}
                  className="px-3 py-1 border rounded bg-white disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
