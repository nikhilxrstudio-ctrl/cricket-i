import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, apiPost, getCachedApi } from '../api/client';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

interface PlayerOption {
  id: number;
  name: string;
}

type PvpTab = 'matchup' | 'compare' | 'rankings' | 'ai';

interface PlayerVsPlayerPageProps {
  initialBatterId?: number | null;
  initialBowlerId?: number | null;
  onSelectMatch?: (matchId: number) => void;
}

export function PlayerVsPlayerPage({
  initialBatterId,
  initialBowlerId,
  onSelectMatch,
}: PlayerVsPlayerPageProps) {
  const [activeTab, setActiveTab] = useState<PvpTab>('matchup');
  const [batterQuery, setBatterQuery] = useState('');
  const [bowlerQuery, setBowlerQuery] = useState('');
  const [batters, setBatters] = useState<PlayerOption[]>([]);
  const [bowlers, setBowlers] = useState<PlayerOption[]>([]);
  const [batterId, setBatterId] = useState<number | ''>(initialBatterId ?? '');
  const [bowlerId, setBowlerId] = useState<number | ''>(initialBowlerId ?? '');
  const [format, setFormat] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Compare state
  const [compareMode, setCompareMode] = useState<'batter_vs_bowlers' | 'batters_vs_bowler'>('batter_vs_bowlers');
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareResult, setCompareResult] = useState<any>(null);

  // Rankings state
  const [rankMetric, setRankMetric] = useState('highestRuns');
  const [rankMinBalls, setRankMinBalls] = useState(12);
  const [rankings, setRankings] = useState<any>(null);

  // AI state
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    apiGet<{ data: PlayerOption[] }>('/players', { limit: 40 }).then((r) => {
      setBatters(r.data);
      setBowlers(r.data);
      if (!initialBatterId && !initialBowlerId && r.data.length >= 2) {
        setBatterId(r.data[0].id);
        setBowlerId(r.data[1].id);
      }
    });
  }, []);

  useEffect(() => {
    if (initialBatterId) setBatterId(initialBatterId);
    if (initialBowlerId) setBowlerId(initialBowlerId);
  }, [initialBatterId, initialBowlerId]);

  const searchList = (q: string, setter: (items: PlayerOption[]) => void, idSetter: (id: number) => void) => {
    apiGet<{ data: PlayerOption[] }>('/players', { search: q, limit: 40 }).then((r) => {
      setter(r.data);
      if (r.data.length > 0) idSetter(r.data[0].id);
    });
  };

  const analyze = () => {
    if (!batterId || !bowlerId) return;
    const params = {
      batterId,
      bowlerId,
      format: format || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    };
    const cached = getCachedApi<any>('/analytics/player-vs-player', params);
    if (cached) {
      setData(cached);
      setLoading(false);
    } else if (!data) {
      setLoading(true);
    }
    setError(null);
    apiGet<any>('/analytics/player-vs-player', params)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (batterId && bowlerId) {
      analyze();
    }
  }, [batterId, bowlerId, format, startDate, endDate]);

  useEffect(() => {
    if (activeTab !== 'rankings') return;
    apiGet<any>('/analytics/player-vs-player/rankings', {
      format: format || undefined,
      metric: rankMetric,
      minBalls: rankMinBalls,
      limit: 20,
    })
      .then(setRankings)
      .catch(() => {});
  }, [activeTab, format, rankMetric, rankMinBalls]);

  const runCompare = async () => {
    if (compareIds.length === 0) return;
    const params =
      compareMode === 'batter_vs_bowlers'
        ? { batterId, bowlerIds: compareIds.join(','), format: format || undefined }
        : { bowlerId, batterIds: compareIds.join(','), format: format || undefined };
    const res = await apiGet<any>('/analytics/player-vs-player/compare', params);
    setCompareResult(res);
  };

  const askPvpAi = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setAiQuestion(trimmed);
    setAiLoading(true);
    try {
      const res = await apiPost<any>('/ai/ask', {
        question: trimmed,
        batterId: batterId || undefined,
        bowlerId: bowlerId || undefined,
        format: format || undefined,
      });
      setAiResult(res);
    } finally {
      setAiLoading(false);
    }
  };

  const clearFilters = () => {
    setFormat('');
    setStartDate('');
    setEndDate('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-gray-900">Player vs Player (Batter vs Bowler) Analytics</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Ball-by-ball matchup statistics computed directly from imported Cricsheet deliveries in PostgreSQL.
          </p>
        </div>
        <button onClick={clearFilters} className="text-xs border border-gray-300 bg-white px-3 py-1.5 rounded hover:bg-gray-50">
          Clear Filters
        </button>
      </div>

      {/* Global Selectors */}
      <div className="bg-white border border-gray-200 rounded p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Search &amp; Select Batter</label>
          <div className="flex gap-2 mb-2">
            <input
              value={batterQuery}
              onChange={(e) => setBatterQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && searchList(batterQuery, setBatters, setBatterId)}
              placeholder="Search batter..."
              className="border rounded px-2 py-1 text-sm flex-1"
            />
            <button onClick={() => searchList(batterQuery, setBatters, setBatterId)} className="border px-3 py-1 text-xs rounded bg-gray-100">
              Find
            </button>
          </div>
          <select value={batterId} onChange={(e) => setBatterId(Number(e.target.value))} className="border rounded px-2 py-1.5 text-sm w-full">
            {batters.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-gray-500 mb-1">Search &amp; Select Bowler</label>
          <div className="flex gap-2 mb-2">
            <input
              value={bowlerQuery}
              onChange={(e) => setBowlerQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && searchList(bowlerQuery, setBowlers, setBowlerId)}
              placeholder="Search bowler..."
              className="border rounded px-2 py-1 text-sm flex-1"
            />
            <button onClick={() => searchList(bowlerQuery, setBowlers, setBowlerId)} className="border px-3 py-1 text-xs rounded bg-gray-100">
              Find
            </button>
          </div>
          <select value={bowlerId} onChange={(e) => setBowlerId(Number(e.target.value))} className="border rounded px-2 py-1.5 text-sm w-full">
            {bowlers.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2 content-end">
          <select value={format} onChange={(e) => setFormat(e.target.value)} className="border rounded px-2 py-1.5 text-sm col-span-2">
            <option value="">All Formats</option>
            <option value="T20">T20</option>
            <option value="ODI">ODI</option>
            <option value="Test">Test</option>
          </select>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border rounded px-2 py-1 text-xs" />
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border rounded px-2 py-1 text-xs" />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-gray-200 pb-2">
        {[
          { key: 'matchup', label: '1v1 Matchup & History' },
          { key: 'compare', label: 'Multi-Player Compare' },
          { key: 'rankings', label: 'Matchup Rankings' },
          { key: 'ai', label: 'AI Matchup Insights' },
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key as PvpTab)}
            className={`text-xs px-3 py-1.5 rounded font-medium ${
              activeTab === t.key ? 'bg-blue-700 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'matchup' && (
        <>
          {error && <ErrorState message={error} />}
          {loading && <LoadingState label="Computing batter vs bowler deliveries..." />}

          {data && !loading && !data.hasEncounters && (
            <EmptyState
              message={
                data.sampleSize?.sharedMatchesWithoutEncounter > 0
                  ? `${data.message} Both players appeared in ${data.sampleSize.sharedMatchesWithoutEncounter} shared match(es) without facing each other.`
                  : data.message ?? 'No historical encounters found between these players.'
              }
            />
          )}

          {data && !loading && data.hasEncounters && data.summary && (
            <div className="space-y-6">
              {data.sampleSize && (
                <div className="text-xs text-gray-600 bg-white border border-gray-200 rounded px-3 py-2 flex flex-wrap justify-between gap-2">
                  <span>
                    <strong>{data.batter.name}</strong> vs <strong>{data.bowler.name}</strong> ·{' '}
                    <strong>{data.sampleSize.matchesCount}</strong> matches ·{' '}
                    <strong>{data.sampleSize.inningsCount}</strong> innings ·{' '}
                    <strong>{data.sampleSize.totalDeliveries}</strong> deliveries ({data.summary.ballsFaced} balls faced, {data.summary.legalBallsBowled} legal balls)
                  </span>
                  {data.sampleSize.sharedMatchesWithoutEncounter > 0 && (
                    <span className="text-gray-500">
                      ({data.sampleSize.sharedMatchesWithoutEncounter} shared match(es) with no direct face-off)
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Runs Scored" value={data.summary.runsScored} />
                <StatCard label="Balls Faced" value={data.summary.ballsFaced} />
                <StatCard label="Strike Rate" value={data.summary.strikeRate ?? '—'} />
                <StatCard label="Dismissals" value={data.summary.dismissals} />
                <StatCard label="Average" value={data.summary.average ?? '—'} />
                <StatCard label="Economy" value={data.summary.bowlingEconomy ?? '—'} />
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Dot Balls" value={`${data.summary.dotBalls} (${data.summary.dotBallPercentage ?? 0}%)`} />
                <StatCard label="4s / 6s" value={`${data.summary.fours} / ${data.summary.sixes}`} />
                <StatCard label="Boundary %" value={data.summary.boundaryPercentage !== null ? `${data.summary.boundaryPercentage}%` : '—'} />
                <StatCard label="1s / 2s / 3s" value={`${data.summary.singles} / ${data.summary.twos} / ${data.summary.threes}`} />
                <StatCard label="Best Innings" value={data.summary.bestInningsRuns ?? '—'} />
                <StatCard label="Balls / Wicket" value={data.summary.ballsPerWicket ?? '—'} />
              </div>

              {/* Format-wise breakdown */}
              {data.byFormat && data.byFormat.length > 0 && (
                <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                  <h3 className="text-sm font-semibold mb-3">Format-wise Matchup Breakdown (Separated by Format)</h3>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b text-xs text-gray-600">
                      <tr>
                        <th className="text-left p-2">Format</th>
                        <th className="text-right p-2">Matches</th>
                        <th className="text-right p-2">Runs</th>
                        <th className="text-right p-2">Balls</th>
                        <th className="text-right p-2">SR</th>
                        <th className="text-right p-2">Dismissals</th>
                        <th className="text-right p-2">Avg</th>
                        <th className="text-right p-2">Dot %</th>
                        <th className="text-right p-2">4s / 6s</th>
                        <th className="text-right p-2">Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byFormat.map((f: any) => (
                        <tr key={f.format} className="border-b">
                          <td className="p-2 font-semibold">{f.format}</td>
                          <td className="p-2 text-right">{f.matches}</td>
                          <td className="p-2 text-right">{f.runs}</td>
                          <td className="p-2 text-right">{f.balls}</td>
                          <td className="p-2 text-right">{f.strikeRate ?? '—'}</td>
                          <td className="p-2 text-right">{f.dismissals}</td>
                          <td className="p-2 text-right">{f.average ?? '—'}</td>
                          <td className="p-2 text-right">{f.dotBallPercentage !== null ? `${f.dotBallPercentage}%` : '—'}</td>
                          <td className="p-2 text-right">{f.fours} / {f.sixes}</td>
                          <td className="p-2 text-right">{f.economy ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Charts: By Over + Match-by-Match Trend */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Over-by-Over Runs &amp; Dismissals</h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.byOver || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="overNumber" />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                        <Bar dataKey="dismissals" fill="#dc2626" name="Dismissals" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Match-by-Match Runs &amp; Strike Rate</h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={[...(data.matchByMatch || [])].reverse()}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="matchDate" tick={{ fontSize: 11 }} />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="runs" stroke="#1d4ed8" name="Runs" />
                        <Line type="monotone" dataKey="strikeRate" stroke="#0f766e" name="Strike Rate" />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Phase Breakdown */}
              {data.phases && (
                <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                  <h3 className="text-sm font-semibold mb-3">Phase-wise Matchup Breakdown</h3>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b text-xs text-gray-600">
                      <tr>
                        <th className="text-left p-2">Phase</th>
                        <th className="text-right p-2">Balls</th>
                        <th className="text-right p-2">Runs</th>
                        <th className="text-right p-2">SR</th>
                        <th className="text-right p-2">Dismissals</th>
                        <th className="text-right p-2">Dots</th>
                        <th className="text-right p-2">Boundaries</th>
                        <th className="text-right p-2">Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(data.phases).map(([phase, ph]: [string, any]) => (
                        <tr key={phase} className="border-b">
                          <td className="p-2 font-medium">{phase}</td>
                          <td className="p-2 text-right">{ph.balls}</td>
                          <td className="p-2 text-right">{ph.runs}</td>
                          <td className="p-2 text-right">{ph.strikeRate ?? '—'}</td>
                          <td className="p-2 text-right">{ph.dismissals}</td>
                          <td className="p-2 text-right">{ph.dots}</td>
                          <td className="p-2 text-right">{ph.boundaries}</td>
                          <td className="p-2 text-right">{ph.economy ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Match-by-Match History */}
              <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                <h3 className="text-sm font-semibold mb-3">Match-by-Match History</h3>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b text-xs text-gray-600">
                    <tr>
                      <th className="text-left p-2">Date</th>
                      <th className="text-left p-2">Format</th>
                      <th className="text-left p-2">Match</th>
                      <th className="text-left p-2">Venue</th>
                      <th className="text-right p-2">Runs</th>
                      <th className="text-right p-2">Balls</th>
                      <th className="text-right p-2">SR</th>
                      <th className="text-left p-2">Dismissal</th>
                      <th className="text-right p-2">4s / 6s</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.matchByMatch || []).map((m: any) => (
                      <tr
                        key={m.matchId}
                        onClick={() => onSelectMatch?.(m.matchId)}
                        className={`border-b ${onSelectMatch ? 'cursor-pointer hover:bg-blue-50/50' : ''}`}
                      >
                        <td className="p-2">{m.matchDate}</td>
                        <td className="p-2">{m.format}</td>
                        <td className="p-2 font-medium text-blue-700">{m.teams}</td>
                        <td className="p-2 text-xs text-gray-600">{m.venue || '—'}</td>
                        <td className="p-2 text-right font-semibold">{m.runs}</td>
                        <td className="p-2 text-right">{m.balls}</td>
                        <td className="p-2 text-right">{m.strikeRate ?? '—'}</td>
                        <td className="p-2 text-xs">{m.dismissalStatus}</td>
                        <td className="p-2 text-right">{m.fours} / {m.sixes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === 'compare' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
          <div className="flex flex-wrap gap-3 items-center">
            <select
              value={compareMode}
              onChange={(e) => {
                setCompareMode(e.target.value as any);
                setCompareIds([]);
                setCompareResult(null);
              }}
              className="border rounded px-3 py-1.5 text-sm"
            >
              <option value="batter_vs_bowlers">Compare Selected Batter vs Multiple Bowlers</option>
              <option value="batters_vs_bowler">Compare Multiple Batters vs Selected Bowler</option>
            </select>
            <button onClick={runCompare} className="bg-blue-700 text-white text-xs px-4 py-1.5 rounded">
              Compare ({compareIds.length} selected)
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(compareMode === 'batter_vs_bowlers' ? bowlers : batters).slice(0, 20).map((p) => {
              const checked = compareIds.includes(p.id);
              return (
                <button
                  key={p.id}
                  onClick={() =>
                    setCompareIds((prev) =>
                      prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev.slice(0, 7), p.id],
                    )
                  }
                  className={`text-xs px-2.5 py-1 rounded border ${
                    checked ? 'bg-blue-700 text-white border-blue-700' : 'bg-gray-50 border-gray-200 text-gray-700'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
          {compareResult && (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b text-xs text-gray-600">
                <tr>
                  <th className="text-left p-2">Batter</th>
                  <th className="text-left p-2">Bowler</th>
                  <th className="text-right p-2">Matches</th>
                  <th className="text-right p-2">Runs</th>
                  <th className="text-right p-2">Balls</th>
                  <th className="text-right p-2">SR</th>
                  <th className="text-right p-2">Dismissals</th>
                </tr>
              </thead>
              <tbody>
                {(compareResult.comparisons || []).map((c: any) => (
                  <tr key={`${c.batter.id}-${c.bowler.id}`} className="border-b">
                    <td className="p-2 font-medium">{c.batter.name}</td>
                    <td className="p-2 font-medium">{c.bowler.name}</td>
                    <td className="p-2 text-right">{c.sampleSize?.matchesCount ?? 0}</td>
                    <td className="p-2 text-right">{c.summary?.runsScored ?? 0}</td>
                    <td className="p-2 text-right">{c.summary?.ballsFaced ?? 0}</td>
                    <td className="p-2 text-right">{c.summary?.strikeRate ?? '—'}</td>
                    <td className="p-2 text-right">{c.summary?.dismissals ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activeTab === 'rankings' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Ranking Metric</label>
              <select value={rankMetric} onChange={(e) => setRankMetric(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                <option value="highestRuns">Highest Runs in Matchups</option>
                <option value="mostDismissals">Most Bowler Dismissals</option>
                <option value="bestStrikeRate">Best Batter Strike Rate</option>
                <option value="lowestStrikeRate">Lowest Batter Strike Rate</option>
                <option value="highestDotPct">Highest Dot-Ball %</option>
                <option value="highestBoundaryPct">Highest Boundary %</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Min Balls Faced</label>
              <input
                type="number"
                min={1}
                value={rankMinBalls}
                onChange={(e) => setRankMinBalls(Math.max(1, Number(e.target.value)))}
                className="border rounded px-3 py-1.5 text-sm w-24"
              />
            </div>
          </div>
          {rankings && (
            <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto space-y-2">
              <div className="text-xs text-gray-500">{rankings.disclaimer}</div>
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b text-xs text-gray-600">
                  <tr>
                    <th className="text-left p-2">#</th>
                    <th className="text-left p-2">Batter</th>
                    <th className="text-left p-2">Bowler</th>
                    <th className="text-right p-2">Matches</th>
                    <th className="text-right p-2">Runs</th>
                    <th className="text-right p-2">Balls</th>
                    <th className="text-right p-2">SR</th>
                    <th className="text-right p-2">Dismissals</th>
                    <th className="text-right p-2">Dot %</th>
                  </tr>
                </thead>
                <tbody>
                  {(rankings.rankings || []).map((r: any, idx: number) => (
                    <tr
                      key={`${r.batter_id}-${r.bowler_id}`}
                      onClick={() => {
                        setBatterId(r.batter_id);
                        setBowlerId(r.bowler_id);
                        setActiveTab('matchup');
                      }}
                      className="border-b hover:bg-blue-50/40 cursor-pointer"
                    >
                      <td className="p-2">{idx + 1}</td>
                      <td className="p-2 font-medium text-blue-700">{r.batter_name}</td>
                      <td className="p-2 font-medium">{r.bowler_name}</td>
                      <td className="p-2 text-right">{r.matches}</td>
                      <td className="p-2 text-right font-semibold">{r.runs}</td>
                      <td className="p-2 text-right">{r.balls}</td>
                      <td className="p-2 text-right">{r.strike_rate ?? '—'}</td>
                      <td className="p-2 text-right">{r.dismissals}</td>
                      <td className="p-2 text-right">{r.dot_pct ?? '—'}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'ai' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
          <h3 className="text-sm font-semibold">AI Matchup Intelligence (Grounded in PostgreSQL Deliveries)</h3>
          <div className="flex flex-wrap gap-2">
            {data?.batter && data?.bowler && (
              <>
                <button
                  onClick={() => askPvpAi(`How many runs did ${data.batter.name} score against ${data.bowler.name}?`)}
                  className="text-xs bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2.5 py-1 rounded"
                >
                  How many runs did {data.batter.name} score against {data.bowler.name}?
                </button>
                <button
                  onClick={() => askPvpAi(`Which bowler has dismissed ${data.batter.name} most often in the imported dataset?`)}
                  className="text-xs bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2.5 py-1 rounded"
                >
                  Which bowler has dismissed {data.batter.name} most often?
                </button>
                <button
                  onClick={() => askPvpAi('Which is best player between them?')}
                  className="text-xs bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2.5 py-1 rounded"
                >
                  Which is best player between them?
                </button>
              </>
            )}
          </div>
          <div className="flex gap-2">
            <input
              value={aiQuestion}
              onChange={(e) => setAiQuestion(e.target.value)}
              placeholder="Ask a batter vs bowler question..."
              className="border rounded px-3 py-1.5 text-sm flex-1"
            />
            <button onClick={() => askPvpAi(aiQuestion)} disabled={aiLoading} className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded">
              {aiLoading ? 'Analyzing...' : 'Ask'}
            </button>
          </div>
          {aiResult && (
            <div className="bg-slate-50 border border-slate-200 rounded p-3 text-sm space-y-2">
              <div className="text-xs text-slate-500">
                Intent: <code>{aiResult.intent}</code> · Engine: <code>{aiResult.providerUsed}</code>
              </div>
              <p className="text-slate-800">{aiResult.answer}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
