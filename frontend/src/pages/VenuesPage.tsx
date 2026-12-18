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

interface VenueListRow {
  id: number;
  name: string;
  city?: string | null;
  country?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  coordinateSource?: string | null;
  totalMatches: number;
  availableFormats: string[];
  avgScore: number | null;
  highestScore: number | null;
}

type VenueTab =
  | 'overview'
  | 'batting'
  | 'bowling'
  | 'teams'
  | 'trends'
  | 'rankings'
  | 'ai';

const VENUE_TABS: Array<{ key: VenueTab; label: string }> = [
  { key: 'overview', label: 'Overview & Bat 1st vs Chase' },
  { key: 'batting', label: 'Batting & Pitch Tendencies' },
  { key: 'bowling', label: 'Bowling & Wickets' },
  { key: 'teams', label: 'Team Performance & H2H' },
  { key: 'trends', label: 'Trends & Match History' },
  { key: 'rankings', label: 'Venue Rankings' },
  { key: 'ai', label: 'AI Venue Insights' },
];

export function VenuesPage({ initialVenueId }: { initialVenueId?: number | null }) {
  const [viewMode, setViewMode] = useState<'directory' | 'profile'>(initialVenueId ? 'profile' : 'directory');
  const [selectedId, setSelectedId] = useState<number | null>(initialVenueId ?? null);

  // Directory filters
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [dirFormat, setDirFormat] = useState('all');
  const [dirSort, setDirSort] = useState('matches');
  const [dirPage, setDirPage] = useState(1);
  const [venues, setVenues] = useState<VenueListRow[]>([]);
  const [dirMeta, setDirMeta] = useState({ total: 0, totalPages: 1 });
  const [dirLoading, setDirLoading] = useState(true);
  const [dirError, setDirError] = useState<string | null>(null);

  // Profile filters & state
  const [activeTab, setActiveTab] = useState<VenueTab>('overview');
  const [format, setFormat] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [profileMeta, setProfileMeta] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [batting, setBatting] = useState<any>(null);
  const [bowling, setBowling] = useState<any>(null);
  const [teamPerf, setTeamPerf] = useState<any>(null);
  const [trends, setTrends] = useState<any>(null);
  const [matchesData, setMatchesData] = useState<any>(null);
  const [matchesPage, setMatchesPage] = useState(1);

  // H2H at venue
  const [h2hTeam1, setH2hTeam1] = useState<number | ''>('');
  const [h2hTeam2, setH2hTeam2] = useState<number | ''>('');
  const [h2hResult, setH2hResult] = useState<any>(null);

  // Rankings
  const [rankFormat, setRankFormat] = useState('T20');
  const [rankMetric, setRankMetric] = useState('avgScore');
  const [rankMinMatches, setRankMinMatches] = useState(5);
  const [rankings, setRankings] = useState<any>(null);

  // AI Venue Insights
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    if (initialVenueId) {
      setSelectedId(initialVenueId);
      setViewMode('profile');
    }
  }, [initialVenueId]);

  useEffect(() => {
    const params = {
      search: appliedSearch || undefined,
      format: dirFormat !== 'all' ? dirFormat : undefined,
      sort: dirSort,
      page: dirPage,
      limit: 20,
    };
    const cached = getCachedApi<{ data: VenueListRow[]; meta: any }>('/venues', params);
    if (cached) {
      setVenues(cached.data || []);
      setDirMeta(cached.meta || { total: 0, totalPages: 1 });
      setDirLoading(false);
    } else if (venues.length === 0) {
      setDirLoading(true);
    }
    setDirError(null);
    apiGet<{ data: VenueListRow[]; meta: any }>('/venues', params)
      .then((res) => {
        setVenues(res.data || []);
        setDirMeta(res.meta || { total: 0, totalPages: 1 });
        if (!selectedId && res.data?.length) {
          setSelectedId(res.data[0].id);
        }
      })
      .catch((e) => setDirError(e.message))
      .finally(() => setDirLoading(false));
  }, [appliedSearch, dirFormat, dirSort, dirPage]);

  useEffect(() => {
    if (viewMode !== 'profile' || !selectedId) return;
    const filterParams = {
      format: format !== 'all' ? format : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    };
    const cMeta = getCachedApi<any>(`/venues/${selectedId}`);
    const cStats = getCachedApi<any>(`/venues/${selectedId}/statistics`, filterParams);
    if (cMeta && cStats) {
      setProfileMeta(cMeta);
      setStats(cStats);
      setProfileLoading(false);
    } else if (!stats) {
      setProfileLoading(true);
    }
    setProfileError(null);

    Promise.all([
      apiGet<any>(`/venues/${selectedId}`),
      apiGet<any>(`/venues/${selectedId}/statistics`, filterParams),
      apiGet<any>(`/venues/${selectedId}/batting`, filterParams),
      apiGet<any>(`/venues/${selectedId}/bowling`, filterParams),
      apiGet<any>(`/venues/${selectedId}/team-performance`, filterParams),
      apiGet<any>(`/venues/${selectedId}/trends`, filterParams),
    ])
      .then(([metaRes, statsRes, batRes, bowlRes, tpRes, trRes]) => {
        setProfileMeta(metaRes);
        setStats(statsRes);
        setBatting(batRes);
        setBowling(bowlRes);
        setTeamPerf(tpRes);
        setTrends(trRes);
        const teams = tpRes?.teams || [];
        if (teams.length >= 2) {
          setH2hTeam1(teams[0].team.id);
          setH2hTeam2(teams[1].team.id);
        } else {
          setH2hTeam1('');
          setH2hTeam2('');
          setH2hResult(null);
        }
      })
      .catch((e) => setProfileError(e.message))
      .finally(() => setProfileLoading(false));
  }, [viewMode, selectedId, format, dateFrom, dateTo]);

  useEffect(() => {
    if (viewMode !== 'profile' || !selectedId) return;
    apiGet<any>(`/venues/${selectedId}/matches`, {
      format: format !== 'all' ? format : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page: matchesPage,
      limit: 12,
    })
      .then(setMatchesData)
      .catch(() => {});
  }, [viewMode, selectedId, format, dateFrom, dateTo, matchesPage]);

  useEffect(() => {
    if (activeTab !== 'rankings' && viewMode !== 'directory') return;
    apiGet<any>('/venues/rankings', {
      format: rankFormat,
      metric: rankMetric,
      minMatches: rankMinMatches,
      limit: 15,
    })
      .then(setRankings)
      .catch(() => {});
  }, [activeTab, viewMode, rankFormat, rankMetric, rankMinMatches]);

  const runVenueH2H = async () => {
    if (!selectedId || !h2hTeam1 || !h2hTeam2) return;
    const res = await apiGet<any>(`/venues/${selectedId}/head-to-head`, {
      team1Id: h2hTeam1,
      team2Id: h2hTeam2,
      format: format !== 'all' ? format : undefined,
    });
    setH2hResult(res);
  };

  const askVenueAi = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setAiQuestion(trimmed);
    setAiLoading(true);
    try {
      const res = await apiPost<any>('/ai/ask', { question: trimmed });
      setAiResult(res);
    } finally {
      setAiLoading(false);
    }
  };

  const openVenue = (id: number) => {
    setSelectedId(id);
    setMatchesPage(1);
    setActiveTab('overview');
    setViewMode('profile');
  };

  if (viewMode === 'directory') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-gray-900">Venues Directory &amp; Ground Analytics</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Select any stadium to view historical scoring, batting-first vs chasing splits, phase tendencies, team records, and trends.
            </p>
          </div>
          {selectedId && (
            <button
              onClick={() => setViewMode('profile')}
              className="text-xs bg-blue-700 text-white px-3 py-1.5 rounded hover:bg-blue-800"
            >
              Open Selected Venue Analytics →
            </button>
          )}
        </div>

        <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Search Stadium / City / Country</label>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setAppliedSearch(search);
                  setDirPage(1);
                }
              }}
              placeholder="e.g. Dubai, Mumbai, Lord's, Kirtipur"
              className="border rounded px-3 py-1.5 text-sm w-64"
            />
          </div>
          <button
            onClick={() => {
              setAppliedSearch(search);
              setDirPage(1);
            }}
            className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded"
          >
            Search
          </button>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Format</label>
            <select
              value={dirFormat}
              onChange={(e) => {
                setDirFormat(e.target.value);
                setDirPage(1);
              }}
              className="border rounded px-3 py-1.5 text-sm"
            >
              <option value="all">All Formats</option>
              <option value="T20">T20</option>
              <option value="ODI">ODI</option>
              <option value="Test">Test</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Sort By</label>
            <select
              value={dirSort}
              onChange={(e) => {
                setDirSort(e.target.value);
                setDirPage(1);
              }}
              className="border rounded px-3 py-1.5 text-sm"
            >
              <option value="matches">Most Matches</option>
              <option value="avgScore">Highest Avg Score</option>
              <option value="highestScore">Highest Team Total</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </div>
        </div>

        {dirError && <ErrorState message={dirError} />}
        {dirLoading ? (
          <LoadingState label="Loading venues directory..." />
        ) : venues.length === 0 ? (
          <EmptyState message="No venues match your filters." />
        ) : (
          <div className="bg-white border border-gray-200 rounded overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b text-xs text-gray-600">
                <tr>
                  <th className="text-left p-3">Venue</th>
                  <th className="text-left p-3">City / Country</th>
                  <th className="text-left p-3">Formats</th>
                  <th className="text-right p-3">Matches</th>
                  <th className="text-right p-3">Avg Score</th>
                  <th className="text-right p-3">Highest</th>
                  <th className="text-left p-3">Location</th>
                </tr>
              </thead>
              <tbody>
                {venues.map((v) => (
                  <tr
                    key={v.id}
                    onClick={() => openVenue(v.id)}
                    className="border-b hover:bg-blue-50/50 cursor-pointer"
                  >
                    <td className="p-3 font-medium text-blue-700">{v.name}</td>
                    <td className="p-3 text-gray-600">
                      {v.city || 'Not recorded'}
                      {v.country ? `, ${v.country}` : ''}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1">
                        {v.availableFormats.map((f) => (
                          <span key={f} className="text-[11px] bg-gray-100 border border-gray-200 px-1.5 py-0.5 rounded">
                            {f}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="p-3 text-right font-semibold">{v.totalMatches}</td>
                    <td className="p-3 text-right">{v.avgScore ?? '—'}</td>
                    <td className="p-3 text-right">{v.highestScore ?? '—'}</td>
                    <td className="p-3 text-xs text-gray-500">
                      {v.latitude && v.longitude ? `${v.latitude.toFixed(3)}, ${v.longitude.toFixed(3)}` : 'Coords unavailable'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="p-3 flex items-center justify-between text-xs text-gray-600 bg-gray-50">
              <span>
                Showing page {dirPage} of {dirMeta.totalPages} ({dirMeta.total} venues)
              </span>
              <div className="flex gap-2">
                <button
                  disabled={dirPage <= 1}
                  onClick={() => setDirPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 border rounded bg-white disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  disabled={dirPage >= dirMeta.totalPages}
                  onClick={() => setDirPage((p) => p + 1)}
                  className="px-2.5 py-1 border rounded bg-white disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setViewMode('directory')}
            className="text-xs bg-white border border-gray-300 hover:bg-gray-50 px-3 py-1.5 rounded font-medium text-gray-700"
          >
            ← All Venues ({dirMeta.total || venues.length})
          </button>
          <div>
            <h2 className="text-xl font-semibold text-gray-900">
              {profileMeta?.venue?.name || 'Venue Profile & Analytics'}
            </h2>
            <p className="text-xs text-gray-500">
              City: {profileMeta?.venue?.city || 'Not recorded'}
              {profileMeta?.venue?.country ? ` · Country: ${profileMeta.venue.country}` : ''}
              {profileMeta?.dateRange ? ` · Dataset Range: ${profileMeta.dateRange.earliest} to ${profileMeta.dateRange.latest}` : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center text-xs">
          <select
            value={selectedId ?? ''}
            onChange={(e) => {
              setSelectedId(Number(e.target.value));
              setMatchesPage(1);
            }}
            className="border rounded px-2.5 py-1.5 text-xs bg-white max-w-xs"
          >
            {venues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.totalMatches}M)
              </option>
            ))}
          </select>
          <select value={format} onChange={(e) => setFormat(e.target.value)} className="border rounded px-2.5 py-1.5 text-xs bg-white">
            <option value="all">All Formats</option>
            <option value="T20">T20</option>
            <option value="ODI">ODI</option>
            <option value="Test">Test</option>
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border rounded px-2 py-1 text-xs bg-white" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border rounded px-2 py-1 text-xs bg-white" />
        </div>
      </div>

      {/* Geo / Attribution Banner */}
      <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong>Source:</strong> Cricsheet (ODC-BY 1.0) historical records ·{' '}
          <strong>Geographic Coordinates:</strong>{' '}
          {profileMeta?.venue?.latitude && profileMeta?.venue?.longitude ? (
            <a
              href={`https://www.openstreetmap.org/?mlat=${profileMeta.venue.latitude}&mlon=${profileMeta.venue.longitude}#map=15/${profileMeta.venue.latitude}/${profileMeta.venue.longitude}`}
              target="_blank"
              rel="noreferrer"
              className="text-blue-700 underline"
            >
              {profileMeta.venue.latitude}, {profileMeta.venue.longitude} (OpenStreetMap)
            </a>
          ) : (
            'Not resolved in local database (no guessed coordinates)'
          )}
        </div>
        <div className="text-slate-500">
          Historical statistics only — official pitch reports &amp; boundary dimensions are not provided by free sources.
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-gray-200 pb-2">
        {VENUE_TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`text-xs px-3 py-1.5 rounded font-medium ${
              activeTab === t.key ? 'bg-blue-700 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {profileError && <ErrorState message={profileError} />}
      {profileLoading && <LoadingState label="Computing venue analytics from PostgreSQL..." />}

      {!profileLoading && stats && (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {stats.methodologyNote && (
                <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded p-2.5">
                  {stats.methodologyNote}
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Total Matches" value={stats.totalMatches} />
                <StatCard label="Completed" value={stats.completedMatches} />
                <StatCard label="Avg 1st Innings" value={stats.avgFirstInningsScore ?? '—'} />
                <StatCard label="Avg 2nd Innings" value={stats.avgSecondInningsScore ?? '—'} />
                <StatCard label="Highest Total" value={stats.highestTeamTotal ?? '—'} />
                <StatCard label="Lowest Total" value={stats.lowestTeamTotal ?? '—'} />
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Avg Run Rate" value={stats.avgRunRate ?? '—'} />
                <StatCard label="Avg Wickets/Inn" value={stats.avgWicketsPerInnings ?? '—'} />
                <StatCard label="Bat 1st Wins" value={`${stats.battingFirstWins} (${stats.battingFirstWinPct ?? 0}%)`} />
                <StatCard label="Chasing Wins" value={`${stats.chasingWins} (${stats.chasingWinPct ?? 0}%)`} />
                <StatCard label="Highest Chase" value={stats.highestSuccessfulChase ?? '—'} />
                <StatCard label="Ties / NR / Draws" value={`${stats.ties} / ${stats.noResults} / ${stats.draws}`} />
              </div>

              {/* Format-wise Breakdown */}
              <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                <h3 className="text-sm font-semibold mb-3">Format-wise Venue Breakdown (Separated by Format)</h3>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b text-xs text-gray-600">
                    <tr>
                      <th className="text-left p-2">Format</th>
                      <th className="text-right p-2">Matches</th>
                      <th className="text-right p-2">Avg 1st Inn</th>
                      <th className="text-right p-2">Avg 2nd Inn</th>
                      <th className="text-right p-2">High</th>
                      <th className="text-right p-2">Low</th>
                      <th className="text-right p-2">Avg RR</th>
                      <th className="text-right p-2">Bat 1st W%</th>
                      <th className="text-right p-2">Chase W%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(stats.formatBreakdown || []).map((f: any) => (
                      <tr key={f.format} className="border-b">
                        <td className="p-2 font-semibold">{f.format}</td>
                        <td className="p-2 text-right">{f.completedMatches}</td>
                        <td className="p-2 text-right">{f.avgFirstInningsScore ?? '—'}</td>
                        <td className="p-2 text-right">{f.avgSecondInningsScore ?? '—'}</td>
                        <td className="p-2 text-right">{f.highestTeamTotal ?? '—'}</td>
                        <td className="p-2 text-right">{f.lowestTeamTotal ?? '—'}</td>
                        <td className="p-2 text-right">{f.avgRunRate ?? '—'}</td>
                        <td className="p-2 text-right">{f.battingFirstWinPct !== null ? `${f.battingFirstWinPct}%` : '—'}</td>
                        <td className="p-2 text-right">{f.chasingWinPct !== null ? `${f.chasingWinPct}%` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'batting' && batting && (
            <div className="space-y-5">
              <div className="bg-blue-50 border border-blue-200 rounded p-4 text-xs space-y-1">
                <div className="font-semibold text-blue-900">
                  {batting.historicalTendency?.title}: {batting.historicalTendency?.classification}
                </div>
                <div className="text-blue-800">{batting.historicalTendency?.explanation}</div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Avg 1st Innings" value={batting.avgFirstInningsScore ?? '—'} />
                <StatCard label="Avg 2nd Innings" value={batting.avgSecondInningsScore ?? '—'} />
                <StatCard label="Highest Chase" value={batting.highestSuccessfulChase ?? '—'} />
                <StatCard label="4s / Innings" value={batting.foursPerInnings ?? '—'} />
                <StatCard label="6s / Innings" value={batting.sixesPerInnings ?? '—'} />
                <StatCard label="Dot Ball %" value={batting.dotBallPct !== null ? `${batting.dotBallPct}%` : '—'} />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-1">Phase-wise Scoring ({batting.phaseDefinitions?.format})</h3>
                  <p className="text-xs text-gray-500 mb-3">
                    PP: {batting.phaseDefinitions?.powerplay} · Mid: {batting.phaseDefinitions?.middle} · Death: {batting.phaseDefinitions?.death}
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={[
                          { phase: 'Powerplay', runRate: batting.phases.powerplay.runRate || 0, wickets: batting.phases.powerplay.wickets },
                          { phase: 'Middle', runRate: batting.phases.middle.runRate || 0, wickets: batting.phases.middle.wickets },
                          { phase: 'Death', runRate: batting.phases.death.runRate || 0, wickets: batting.phases.death.wickets },
                        ]}
                      >
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="phase" />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="runRate" fill="#1d4ed8" name="Run Rate" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Innings Score Distribution</h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={batting.scoringDistribution || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="range" />
                        <YAxis allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="inningsCount" fill="#0f766e" name="Innings" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'bowling' && bowling && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Total Wickets" value={bowling.totalWickets} />
                <StatCard label="Bowler Wickets" value={bowling.bowlerWickets ?? '—'} />
                <StatCard label="Avg Economy" value={bowling.avgEconomy ?? '—'} />
                <StatCard label="Bowling SR" value={bowling.avgStrikeRate ?? '—'} />
                <StatCard label="Dot Ball %" value={bowling.dotBallPct !== null ? `${bowling.dotBallPct}%` : '—'} />
                <StatCard label="Extras Conceded" value={bowling.extrasConceded ?? '—'} />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Phase-wise Bowling Economy &amp; Wickets</h3>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b text-xs text-gray-600">
                      <tr>
                        <th className="text-left p-2">Phase</th>
                        <th className="text-right p-2">Runs</th>
                        <th className="text-right p-2">Wickets</th>
                        <th className="text-right p-2">Economy</th>
                        <th className="text-right p-2">Dot %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(['powerplay', 'middle', 'death'] as const).map((p) => (
                        <tr key={p} className="border-b">
                          <td className="p-2 capitalize font-medium">{p}</td>
                          <td className="p-2 text-right">{bowling.phases[p].runsConceded}</td>
                          <td className="p-2 text-right">{bowling.phases[p].bowlerWickets}</td>
                          <td className="p-2 text-right">{bowling.phases[p].economy ?? '—'}</td>
                          <td className="p-2 text-right">{bowling.phases[p].dotBallPct !== null ? `${bowling.phases[p].dotBallPct}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-3">Dismissal-Type Distribution</h3>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b text-xs text-gray-600">
                      <tr>
                        <th className="text-left p-2">Dismissal Kind</th>
                        <th className="text-right p-2">Count</th>
                        <th className="text-left p-2">Bowler Credited</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(bowling.dismissalDistribution || []).map((d: any) => (
                        <tr key={d.kind} className="border-b">
                          <td className="p-2 capitalize">{d.kind}</td>
                          <td className="p-2 text-right font-semibold">{d.count}</td>
                          <td className="p-2 text-xs">{d.creditedToBowler ? 'Yes' : 'No (Team/Fielding)'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'teams' && teamPerf && (
            <div className="space-y-5">
              {/* Ground H2H */}
              <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
                <h3 className="text-sm font-semibold">Compare Two Teams at This Ground</h3>
                <div className="flex flex-wrap gap-3 items-center">
                  <select value={h2hTeam1} onChange={(e) => setH2hTeam1(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm">
                    {(teamPerf.teams || []).map((t: any) => (
                      <option key={t.team.id} value={t.team.id}>{t.team.name}</option>
                    ))}
                  </select>
                  <span className="text-xs text-gray-500">vs</span>
                  <select value={h2hTeam2} onChange={(e) => setH2hTeam2(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm">
                    {(teamPerf.teams || []).map((t: any) => (
                      <option key={t.team.id} value={t.team.id}>{t.team.name}</option>
                    ))}
                  </select>
                  <button onClick={runVenueH2H} className="bg-blue-700 text-white text-xs px-3 py-1.5 rounded">
                    Compare at Ground
                  </button>
                </div>
                {h2hResult && (
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2">
                    <StatCard label="H2H Matches" value={h2hResult.totalMatches} />
                    <StatCard label={`${h2hResult.team1.name} Wins`} value={h2hResult.team1Wins} />
                    <StatCard label={`${h2hResult.team2.name} Wins`} value={h2hResult.team2Wins} />
                    <StatCard label={`${h2hResult.team1.name} Avg`} value={h2hResult.team1AvgScore ?? '—'} />
                    <StatCard label={`${h2hResult.team2.name} Avg`} value={h2hResult.team2AvgScore ?? '—'} />
                  </div>
                )}
              </div>

              <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                <h3 className="text-sm font-semibold mb-3">Team Performance at {profileMeta?.venue?.name}</h3>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b text-xs text-gray-600">
                    <tr>
                      <th className="text-left p-2">Team</th>
                      <th className="text-right p-2">M</th>
                      <th className="text-right p-2">W</th>
                      <th className="text-right p-2">L</th>
                      <th className="text-right p-2">Win %</th>
                      <th className="text-right p-2">Avg Score</th>
                      <th className="text-right p-2">High</th>
                      <th className="text-right p-2">Bat 1st W</th>
                      <th className="text-right p-2">Chase W</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(teamPerf.teams || []).map((t: any) => (
                      <tr key={t.team.id} className="border-b">
                        <td className="p-2 font-medium">{t.team.name}</td>
                        <td className="p-2 text-right">{t.matchesPlayed}</td>
                        <td className="p-2 text-right font-semibold text-green-700">{t.wins}</td>
                        <td className="p-2 text-right">{t.losses}</td>
                        <td className="p-2 text-right">{t.winPct !== null ? `${t.winPct}%` : '—'}</td>
                        <td className="p-2 text-right">{t.avgScore ?? '—'}</td>
                        <td className="p-2 text-right">{t.highestScore ?? '—'}</td>
                        <td className="p-2 text-right">{t.battingFirstWins}</td>
                        <td className="p-2 text-right">{t.chasingWins}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'trends' && trends && (
            <div className="space-y-5">
              <div className="bg-white border border-gray-200 rounded p-4">
                <h3 className="text-sm font-semibold mb-3">
                  Scoring Trend by Season ({trends.totalCompletedMatches} completed matches)
                </h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trends.bySeason || []}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="label" />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="avgFirstInnings" stroke="#1d4ed8" name="Avg 1st Inn" />
                      <Line type="monotone" dataKey="avgSecondInnings" stroke="#0f766e" name="Avg 2nd Inn" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {matchesData && (
                <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                  <h3 className="text-sm font-semibold mb-3">Match History at Venue</h3>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b text-xs text-gray-600">
                      <tr>
                        <th className="text-left p-2">Date</th>
                        <th className="text-left p-2">Format</th>
                        <th className="text-left p-2">Match</th>
                        <th className="text-left p-2">Competition</th>
                        <th className="text-left p-2">Winner</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(matchesData.data || []).map((m: any) => (
                        <tr key={m.id} className="border-b">
                          <td className="p-2">{String(m.matchDate).slice(0, 10)}</td>
                          <td className="p-2">{m.format}</td>
                          <td className="p-2 font-medium">{m.team1?.name} vs {m.team2?.name}</td>
                          <td className="p-2 text-xs text-gray-600">{m.competition?.name || 'Bilateral'}</td>
                          <td className="p-2 text-xs font-semibold">{m.winner?.name || m.resultType || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'rankings' && (
            <div className="space-y-4">
              <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Format</label>
                  <select value={rankFormat} onChange={(e) => setRankFormat(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                    <option value="T20">T20</option>
                    <option value="ODI">ODI</option>
                    <option value="Test">Test</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Ranking Metric</label>
                  <select value={rankMetric} onChange={(e) => setRankMetric(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
                    <option value="avgScore">Highest Avg Score</option>
                    <option value="avgFirstInnings">Highest Avg 1st Innings</option>
                    <option value="matches">Most Matches Played</option>
                    <option value="runRate">Highest Avg Run Rate</option>
                    <option value="highestChase">Highest Successful Chase</option>
                    <option value="batFirstWinPct">Best Bat-First Win %</option>
                    <option value="chaseWinPct">Best Chasing Win %</option>
                    <option value="avgWickets">Highest Avg Wickets/Inn</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Min Matches</label>
                  <input
                    type="number"
                    min={1}
                    value={rankMinMatches}
                    onChange={(e) => setRankMinMatches(Math.max(1, Number(e.target.value)))}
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
                        <th className="text-left p-2">Venue</th>
                        <th className="text-right p-2">Matches</th>
                        <th className="text-right p-2">Avg Score</th>
                        <th className="text-right p-2">Avg 1st</th>
                        <th className="text-right p-2">RR</th>
                        <th className="text-right p-2">High Chase</th>
                        <th className="text-right p-2">Bat1st W%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(rankings.rankings || []).map((r: any, idx: number) => (
                        <tr key={r.venueId} onClick={() => openVenue(r.venueId)} className="border-b hover:bg-blue-50/40 cursor-pointer">
                          <td className="p-2">{idx + 1}</td>
                          <td className="p-2 font-medium text-blue-700">{r.name}</td>
                          <td className="p-2 text-right">{r.matchesPlayed}</td>
                          <td className="p-2 text-right">{r.avgScore ?? '—'}</td>
                          <td className="p-2 text-right">{r.avgFirstInnings ?? '—'}</td>
                          <td className="p-2 text-right">{r.avgRunRate ?? '—'}</td>
                          <td className="p-2 text-right">{r.highestChase ?? '—'}</td>
                          <td className="p-2 text-right">{r.batFirstWinPct !== null ? `${r.batFirstWinPct}%` : '—'}</td>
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
              <div>
                <h3 className="text-sm font-semibold">AI Venue Intelligence (Grounded in PostgreSQL)</h3>
                <p className="text-xs text-gray-500">
                  Answers use verified backend venue statistics only. Historical tendencies are never presented as official pitch reports.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  `Is batting first more successful at ${profileMeta?.venue?.name}?`,
                  `What is the average first-innings score at ${profileMeta?.venue?.name}?`,
                  `Which ground has the highest average T20 score?`,
                  `Which venue has the highest successful chase in T20?`,
                ].map((q) => (
                  <button
                    key={q}
                    onClick={() => askVenueAi(q)}
                    className="text-xs bg-slate-100 hover:bg-slate-200 border border-slate-200 px-2.5 py-1 rounded"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  placeholder="Ask a venue question..."
                  className="border rounded px-3 py-1.5 text-sm flex-1"
                />
                <button
                  onClick={() => askVenueAi(aiQuestion)}
                  disabled={aiLoading}
                  className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded disabled:opacity-50"
                >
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
        </>
      )}
    </div>
  );
}
