import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, getCachedApi } from '../api/client';
import { PlayerAvatar } from '../components/Media';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

type PlayerSubTab = 'profile' | 'rankings' | 'compare';

interface PlayerRow {
  id: number;
  name: string;
  fullName?: string | null;
  role?: string | null;
  battingStyle?: string | null;
  bowlingStyle?: string | null;
  imageUrl?: string | null;
  cricsheetRegistryId?: string | null;
}

interface TopPlayerItem {
  playerId: number;
  playerName: string;
  imageUrl?: string | null;
  runs?: number;
  wickets?: number;
  innings?: number;
  average?: number | null;
  strikeRate?: number | null;
  economy?: number | null;
  centuries?: number;
  fifties?: number;
  score?: number;
}

export function PlayersPage({
  initialPlayerId,
  onOpenPvp,
}: {
  initialPlayerId?: number | null;
  onOpenPvp?: (batterId?: number, bowlerId?: number) => void;
}) {
  const [subTab, setSubTab] = useState<PlayerSubTab>('profile');
  const [search, setSearch] = useState('');
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [playersTotal, setPlayersTotal] = useState(0);
  const [playersPage, setPlayersPage] = useState(1);
  const [topBatters, setTopBatters] = useState<TopPlayerItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(initialPlayerId ?? null);
  const [format, setFormat] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [stats, setStats] = useState<any>(null);
  const [vsTeam, setVsTeam] = useState<any[]>([]);
  const [recentMatches, setRecentMatches] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rankings state
  const [rankCategory, setRankCategory] = useState<string>('runs');
  const [rankFormat, setRankFormat] = useState<string>('');
  const [rankMinInn, setRankMinInn] = useState<number>(5);
  const [rankings, setRankings] = useState<TopPlayerItem[]>([]);
  const [rankLoading, setRankLoading] = useState(false);

  // Compare state
  const [cmpId1, setCmpId1] = useState<number | ''>('');
  const [cmpId2, setCmpId2] = useState<number | ''>('');
  const [cmpFormat, setCmpFormat] = useState<string>('');
  const [cmpResult, setCmpResult] = useState<any>(null);
  const [cmpLoading, setCmpLoading] = useState(false);

  const searchPlayers = (selectFirst = false, pageNum = playersPage) => {
    apiGet<{ data: PlayerRow[]; meta: { total: number } }>('/players', { search, page: pageNum, limit: 25 })
      .then((res) => {
        setPlayers(res.data);
        setPlayersTotal(res.meta.total);
        if (selectFirst && res.data.length > 0) {
          setSelectedId(res.data[0].id);
        }
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    if (initialPlayerId) {
      setSelectedId(initialPlayerId);
      setSubTab('profile');
    }
  }, [initialPlayerId]);

  useEffect(() => {
    apiGet<{ topRunScorers: TopPlayerItem[] }>('/dashboard/overview')
      .then((ov) => {
        setTopBatters(ov.topRunScorers);
        if (!initialPlayerId && ov.topRunScorers.length > 0) {
          setSelectedId(ov.topRunScorers[0].playerId);
        }
        if (ov.topRunScorers.length >= 2) {
          setCmpId1(ov.topRunScorers[0].playerId);
          setCmpId2(ov.topRunScorers[1].playerId);
        }
      })
      .catch(() => {});
    searchPlayers(false);
  }, []);

  const loadPlayerData = (pid: number) => {
    const cStats = getCachedApi<any>(`/players/${pid}/statistics`, { format, startDate, endDate });
    const cVt = getCachedApi<any[]>('/analytics/player-vs-team', { playerId: pid, format });
    const cPm = getCachedApi<{ data: any[] }>(`/players/${pid}/matches`, { limit: 15 });
    if (cStats && cVt && cPm) {
      setStats(cStats);
      setVsTeam(cVt);
      setRecentMatches(cPm.data);
      setLoading(false);
    } else if (!stats) {
      setLoading(true);
    }
    setError(null);
    Promise.all([
      apiGet<any>(`/players/${pid}/statistics`, { format, startDate, endDate }),
      apiGet<any[]>('/analytics/player-vs-team', { playerId: pid, format }),
      apiGet<{ data: any[] }>(`/players/${pid}/matches`, { limit: 15 }),
    ])
      .then(([s, vt, pm]) => {
        setStats(s);
        setVsTeam(vt);
        setRecentMatches(pm.data);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!selectedId || subTab !== 'profile') return;
    loadPlayerData(selectedId);
  }, [selectedId, format, subTab]);

  useEffect(() => {
    if (subTab !== 'rankings') return;
    setRankLoading(true);
    apiGet<TopPlayerItem[]>('/players/top-performers', {
      category: rankCategory,
      format: rankFormat,
      minInnings: rankMinInn,
      limit: 20,
    })
      .then(setRankings)
      .catch((e) => setError(e.message))
      .finally(() => setRankLoading(false));
  }, [subTab, rankCategory, rankFormat, rankMinInn]);

  const runCompare = () => {
    if (!cmpId1 || !cmpId2) return;
    setCmpLoading(true);
    apiGet<any>('/players/compare', { playerIds: `${cmpId1},${cmpId2}`, format: cmpFormat })
      .then(setCmpResult)
      .catch((e) => setError(e.message))
      .finally(() => setCmpLoading(false));
  };

  useEffect(() => {
    if (subTab === 'compare' && cmpId1 && cmpId2 && !cmpResult) {
      runCompare();
    }
  }, [subTab, cmpId1, cmpId2]);

  const matchChartData = recentMatches
    .slice()
    .reverse()
    .map((m) => ({
      date: m.match.matchDate.slice(5, 10),
      runs: m.runsScored,
    }));

  const selectPlayerAndScroll = (pid: number) => {
    setSelectedId(pid);
    setSubTab('profile');
    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-xl font-semibold">Player Analytics</h2>
          <p className="text-xs text-gray-500">Imported Cricsheet dataset (last 365 days) — not claimed as complete worldwide career.</p>
        </div>
        <div className="flex border rounded bg-white overflow-hidden">
          {([
            ['profile', 'Profile & Career'],
            ['rankings', 'Top Performers'],
            ['compare', 'Compare Players'],
          ] as [PlayerSubTab, string][]).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setSubTab(key)}
              className={`px-3 py-1.5 text-sm ${subTab === key ? 'bg-blue-700 text-white font-medium' : 'text-gray-700 hover:bg-gray-50'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && <ErrorState message={error} />}

      {/* SUBTAB 1: PROFILE & CAREER */}
      {subTab === 'profile' && (
        <div className="space-y-4">
          {topBatters.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-3">
              <div className="text-xs font-semibold text-gray-500 uppercase mb-2">Top Run Scorers (Click to View)</div>
              <div className="flex flex-wrap gap-2">
                {topBatters.slice(0, 8).map((tp) => (
                  <button
                    key={tp.playerId}
                    onClick={() => setSelectedId(tp.playerId)}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded border text-xs ${
                      selectedId === tp.playerId ? 'border-blue-700 bg-blue-50 font-semibold' : 'border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <PlayerAvatar name={tp.playerName} imageUrl={tp.imageUrl} size={22} />
                    <span>{tp.playerName}</span>
                    <span className="text-gray-500">({tp.runs})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Search Player</label>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. Virat, Brook" className="border rounded px-3 py-1.5 text-sm w-48" />
            </div>
            <button onClick={() => searchPlayers(true)} className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded">Search</button>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Select Player</label>
              <select value={selectedId ?? ''} onChange={(e) => setSelectedId(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm w-56">
                {stats && !players.some((p) => p.id === stats.player.id) && (
                  <option value={stats.player.id}>{stats.player.fullName ?? stats.player.name}</option>
                )}
                {players.map((p) => (
                  <option key={p.id} value={p.id}>{p.fullName ?? p.name} {p.cricsheetRegistryId ? `(${p.cricsheetRegistryId})` : ''}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Format</label>
              <select value={format} onChange={(e) => setFormat(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                <option value="">All Formats</option>
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
                <option value="Test">Test</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Start Date</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border rounded px-2 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">End Date</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border rounded px-2 py-1.5 text-sm" />
            </div>
            <button onClick={() => selectedId && loadPlayerData(selectedId)} className="border px-3 py-1.5 text-sm rounded bg-gray-100">Apply</button>
          </div>

          {loading && <LoadingState />}

          {stats && !loading && (
            <div className="space-y-6">
              <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <PlayerAvatar name={stats.player.fullName ?? stats.player.name} imageUrl={stats.player.imageUrl} size={56} />
                  <div>
                    <div className="text-lg font-semibold">{stats.player.fullName ?? stats.player.name}</div>
                    <div className="text-xs text-gray-500">
                      Registry: {stats.player.cricsheetRegistryId ?? 'N/A'} • Role: {stats.player.role ?? 'Not specified'} • Last 10 Batting Runs: {stats.recentForm?.last10Runs ?? 0}
                    </div>
                  </div>
                </div>
                {onOpenPvp && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => onOpenPvp(stats.player.id, undefined)}
                      className="text-xs bg-blue-50 text-blue-700 border border-blue-200 px-3 py-1.5 rounded hover:bg-blue-100 font-medium"
                    >
                      Batting vs Bowlers →
                    </button>
                    <button
                      onClick={() => onOpenPvp(undefined, stats.player.id)}
                      className="text-xs bg-slate-100 text-slate-700 border border-slate-200 px-3 py-1.5 rounded hover:bg-slate-200 font-medium"
                    >
                      Bowling vs Batters →
                    </button>
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold mb-2">Batting Summary (Dataset Career)</h3>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                  <StatCard label="Matches" value={stats.matches} />
                  <StatCard label="Innings" value={stats.batting.innings} />
                  <StatCard label="Not Outs" value={stats.batting.notOuts} />
                  <StatCard label="Runs" value={stats.batting.runs} />
                  <StatCard label="Balls Faced" value={stats.batting.ballsFaced} />
                  <StatCard label="Average" value={stats.batting.average ?? '—'} />
                  <StatCard label="Strike Rate" value={stats.batting.strikeRate ?? '—'} />
                  <StatCard label="High Score" value={stats.batting.highestScore ?? '—'} />
                  <StatCard label="Runs / Inn" value={stats.batting.runsPerInnings ?? '—'} />
                  <StatCard label="30+ / 50s / 100s" value={`${stats.batting.thirtyPlus} / ${stats.batting.fifties} / ${stats.batting.centuries}`} />
                  <StatCard label="4s / 6s (Boundary %)" value={`${stats.batting.fours}/${stats.batting.sixes} (${stats.batting.boundaryPercentage ?? 0}%)`} />
                  <StatCard label="Dot Balls" value={stats.batting.dotBalls} />
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold mb-2">Bowling Summary (Dataset Career)</h3>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                  <StatCard label="Innings Bowled" value={stats.bowling.innings} />
                  <StatCard label="Overs (Maidens)" value={`${stats.bowling.overs} (${stats.bowling.maidens})`} />
                  <StatCard label="Runs Conceded" value={stats.bowling.runsConceded} />
                  <StatCard label="Wickets" value={stats.bowling.wickets} />
                  <StatCard label="Best Bowling" value={stats.bowling.bestBowling ?? '—'} />
                  <StatCard label="Economy" value={stats.bowling.economy ?? '—'} />
                  <StatCard label="Bowling Avg" value={stats.bowling.average ?? '—'} />
                  <StatCard label="Strike Rate" value={stats.bowling.strikeRate ?? '—'} />
                  <StatCard label="Dot Ball %" value={stats.bowling.dotBallPct !== null ? `${stats.bowling.dotBallPct}%` : '—'} />
                  <StatCard label="4w / 5w Hauls" value={`${stats.bowling.fourWicketHauls} / ${stats.bowling.fiveWicketHauls}`} />
                  <StatCard label="Wides / No-balls" value={`${stats.bowling.wides} / ${stats.bowling.noballs}`} />
                  <StatCard label="4s / 6s Conceded" value={`${stats.bowling.foursConceded} / ${stats.bowling.sixesConceded}`} />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white border border-gray-200 rounded p-4 text-xs space-y-2">
                  <h4 className="font-semibold text-sm">Batting by Innings Phase</h4>
                  {(['powerplay', 'middle', 'death'] as const).map((ph) => (
                    <div key={ph} className="flex justify-between border-b pb-1 last:border-0">
                      <span className="capitalize font-medium">{ph}</span>
                      <span>{stats.battingPhases[ph].runs} runs ({stats.battingPhases[ph].balls}b, SR {stats.battingPhases[ph].strikeRate ?? '—'})</span>
                    </div>
                  ))}
                </div>
                <div className="bg-white border border-gray-200 rounded p-4 text-xs space-y-2">
                  <h4 className="font-semibold text-sm">Batting First vs Chasing</h4>
                  <div className="flex justify-between border-b pb-1">
                    <span className="font-medium">Batting First (Inn 1)</span>
                    <span>{stats.battingFirstVsChasing.battingFirst.runs} runs ({stats.battingFirstVsChasing.battingFirst.innings} inn, Avg {stats.battingFirstVsChasing.battingFirst.average ?? '—'}, SR {stats.battingFirstVsChasing.battingFirst.strikeRate ?? '—'})</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium">Chasing (Inn 2)</span>
                    <span>{stats.battingFirstVsChasing.chasing.runs} runs ({stats.battingFirstVsChasing.chasing.innings} inn, Avg {stats.battingFirstVsChasing.chasing.average ?? '—'}, SR {stats.battingFirstVsChasing.chasing.strikeRate ?? '—'})</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Runs by Recent Match</h3>
                  {matchChartData.length === 0 ? <EmptyState /> : (
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={matchChartData}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                          <YAxis />
                          <Tooltip />
                          <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Runs vs Opposing Teams</h3>
                  {vsTeam.length === 0 ? <EmptyState /> : (
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={vsTeam.slice(0, 8)}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="teamName" tick={{ fontSize: 10 }} />
                          <YAxis />
                          <Tooltip />
                          <Bar dataKey="runs" fill="#0f766e" name="Runs" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>

              {stats.byCompetition?.length > 0 && (
                <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                  <h3 className="text-sm font-semibold mb-2">Performance by Competition</h3>
                  <table className="w-full text-xs text-left">
                    <thead className="border-b text-gray-500">
                      <tr><th className="py-1.5">Competition</th><th className="py-1.5">Innings</th><th className="py-1.5">Runs</th><th className="py-1.5">Wickets</th></tr>
                    </thead>
                    <tbody>
                      {stats.byCompetition.map((c: any) => (
                        <tr key={c.name} className="border-b last:border-0">
                          <td className="py-1.5 font-medium">{c.name}</td>
                          <td className="py-1.5">{c.innings}</td>
                          <td className="py-1.5">{c.runs}</td>
                          <td className="py-1.5">{c.wickets}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-sm font-semibold">All Players Directory ({playersTotal.toLocaleString()})</h3>
                  <div className="space-x-2 text-xs">
                    <button disabled={playersPage <= 1} onClick={() => { const p = playersPage - 1; setPlayersPage(p); searchPlayers(false, p); }} className="px-2.5 py-1 border rounded disabled:opacity-40">Prev</button>
                    <span>Page {playersPage} of {Math.max(1, Math.ceil(playersTotal / 25))}</span>
                    <button disabled={playersPage * 25 >= playersTotal} onClick={() => { const p = playersPage + 1; setPlayersPage(p); searchPlayers(false, p); }} className="px-2.5 py-1 border rounded disabled:opacity-40">Next</button>
                  </div>
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="border-b text-xs text-gray-500">
                    <tr><th className="py-2">Player</th><th className="py-2">Registry ID</th><th className="py-2">Role</th><th className="py-2">Action</th></tr>
                  </thead>
                  <tbody>
                    {players.map((p) => (
                      <tr key={p.id} className="border-b last:border-0 hover:bg-gray-50">
                        <td className="py-1.5 flex items-center gap-2">
                          <PlayerAvatar name={p.fullName ?? p.name} imageUrl={p.imageUrl} size={26} />
                          <span className="font-medium">{p.fullName ?? p.name}</span>
                        </td>
                        <td className="py-1.5 text-xs text-gray-500">{p.cricsheetRegistryId ?? '—'}</td>
                        <td className="py-1.5 text-xs text-gray-500">{p.role ?? '—'}</td>
                        <td className="py-1.5">
                          <button onClick={() => selectPlayerAndScroll(p.id)} className="text-xs text-blue-700 underline">View Stats</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: TOP PERFORMERS & RANKINGS */}
      {subTab === 'rankings' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Ranking Category</label>
              <select value={rankCategory} onChange={(e) => setRankCategory(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                <option value="runs">Top Run Scorers</option>
                <option value="wickets">Top Wicket Takers</option>
                <option value="average">Highest Batting Averages</option>
                <option value="strikeRate">Highest Strike Rates</option>
                <option value="economy">Best Economy Rates</option>
                <option value="highScore">Highest Individual Scores</option>
                <option value="centuries">Most Centuries</option>
                <option value="fifties">Most Half-Centuries</option>
                <option value="allRound">Best All-Rounders</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Format</label>
              <select value={rankFormat} onChange={(e) => setRankFormat(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                <option value="">All Formats</option>
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
                <option value="Test">Test</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Min Innings Qualification</label>
              <input type="number" min={1} max={50} value={rankMinInn} onChange={(e) => setRankMinInn(Number(e.target.value) || 1)} className="border rounded px-3 py-1.5 text-sm w-24" />
            </div>
          </div>

          {rankLoading ? <LoadingState /> : rankings.length === 0 ? <EmptyState /> : (
            <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b text-xs text-gray-500">
                  <tr>
                    <th className="py-2">#</th>
                    <th className="py-2">Player</th>
                    <th className="py-2">Innings</th>
                    <th className="py-2">Runs</th>
                    <th className="py-2">Avg</th>
                    <th className="py-2">SR</th>
                    <th className="py-2">Wickets</th>
                    <th className="py-2">Economy</th>
                  </tr>
                </thead>
                <tbody>
                  {rankings.map((r, idx) => (
                    <tr key={`${r.playerId}-${idx}`} className="border-b last:border-0 hover:bg-gray-50">
                      <td className="py-1.5">{idx + 1}</td>
                      <td className="py-1.5">
                        <button onClick={() => selectPlayerAndScroll(r.playerId)} className="flex items-center gap-2 text-blue-700 hover:underline font-medium">
                          <PlayerAvatar name={r.playerName} imageUrl={r.imageUrl} size={24} />
                          <span>{r.playerName}</span>
                        </button>
                      </td>
                      <td className="py-1.5">{r.innings ?? '—'}</td>
                      <td className="py-1.5 font-semibold">{r.runs ?? '—'}</td>
                      <td className="py-1.5">{r.average ?? '—'}</td>
                      <td className="py-1.5">{r.strikeRate ?? '—'}</td>
                      <td className="py-1.5 font-semibold">{r.wickets ?? '—'}</td>
                      <td className="py-1.5">{r.economy ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: PLAYER COMPARISON */}
      {subTab === 'compare' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Player 1</label>
              <select value={cmpId1} onChange={(e) => setCmpId1(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm w-56">
                {topBatters.map((p) => <option key={p.playerId} value={p.playerId}>{p.playerName}</option>)}
                {players.map((p) => <option key={p.id} value={p.id}>{p.fullName ?? p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Player 2</label>
              <select value={cmpId2} onChange={(e) => setCmpId2(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm w-56">
                {topBatters.map((p) => <option key={p.playerId} value={p.playerId}>{p.playerName}</option>)}
                {players.map((p) => <option key={p.id} value={p.id}>{p.fullName ?? p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Format</label>
              <select value={cmpFormat} onChange={(e) => setCmpFormat(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                <option value="">All Formats</option>
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
                <option value="Test">Test</option>
              </select>
            </div>
            <button onClick={runCompare} className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded">Compare</button>
          </div>

          {cmpLoading && <LoadingState />}
          {cmpResult && !cmpLoading && (
            <div className="space-y-4">
              <div className="text-xs text-gray-600">Comparison Scope: <strong>{cmpResult.format}</strong></div>
              <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="border-b text-xs text-gray-500">
                    <tr>
                      <th className="py-2">Metric</th>
                      {cmpResult.players.map((pl: any) => (
                        <th key={pl.player.id} className="py-2">{pl.player.fullName ?? pl.player.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ['Matches', (p: any) => p.matches],
                      ['Innings Batted', (p: any) => p.batting.innings],
                      ['Runs', (p: any) => p.batting.runs],
                      ['Batting Average', (p: any) => p.batting.average ?? '—'],
                      ['Strike Rate', (p: any) => p.batting.strikeRate ?? '—'],
                      ['High Score', (p: any) => p.batting.highestScore ?? '—'],
                      ['50s / 100s', (p: any) => `${p.batting.fifties} / ${p.batting.centuries}`],
                      ['Wickets', (p: any) => p.bowling.wickets],
                      ['Economy', (p: any) => p.bowling.economy ?? '—'],
                    ].map(([label, getter]: any) => (
                      <tr key={label} className="border-b last:border-0">
                        <td className="py-1.5 font-medium">{label}</td>
                        {cmpResult.players.map((pl: any) => (
                          <td key={pl.player.id} className="py-1.5">{getter(pl)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-gray-200 rounded p-4">
                <h3 className="text-sm font-semibold mb-3">Runs &amp; Strike Rate Comparison</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={cmpResult.players.map((pl: any) => ({
                        name: pl.player.fullName ?? pl.player.name,
                        runs: pl.batting.runs,
                        strikeRate: pl.batting.strikeRate ?? 0,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                      <Bar dataKey="strikeRate" fill="#0f766e" name="Strike Rate" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
