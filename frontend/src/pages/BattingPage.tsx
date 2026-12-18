import React, { useEffect, useState } from 'react';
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
import { apiGet, apiPost } from '../api/client';
import { PlayerAvatar } from '../components/Media';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

type SubTab = 'overview' | 'profile' | 'rankings' | 'compare' | 'phases' | 'ai';
type ProfileSection = 'matches' | 'formats' | 'phases' | 'opponents';

interface BattingLeaderRow {
  rank: number;
  playerId: number;
  playerName: string;
  imageUrl?: string | null;
  country?: string | null;
  battingStyle?: string | null;
  matches: number;
  innings: number;
  notOuts: number;
  dismissals: number;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  boundaryRuns: number;
  boundaryPct: number | null;
  hundreds: number;
  fifties: number;
  thirties: number;
  ducks: number;
  highestScore: number | null;
  highestScoreDisplay: string;
  average: number | null;
  strikeRate: number | null;
}

interface OverviewResponse {
  datasetScope: string;
  format: string;
  strikeRateMethod: string;
  summary: {
    totalBatters: number;
    totalInnings: number;
    totalMatches: number;
    totalRuns: number;
    totalBallsFaced: number;
    totalHundreds: number;
    totalFifties: number;
    totalFours: number;
    totalSixes: number;
    averageStrikeRate: number | null;
  };
  topRunScorers: BattingLeaderRow[];
  highestAverages: BattingLeaderRow[];
  highestStrikeRates: BattingLeaderRow[];
  qualification: { minBalls: number; minInnings: number };
  recentPerformances: Array<{
    scorecardId: number;
    playerId: number;
    playerName: string;
    matchId: number;
    matchDate: string;
    format: string;
    opponentName: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    scoreDisplay: string;
  }>;
}

interface BatterProfileResponse {
  datasetScope: string;
  player: {
    id: number;
    name: string;
    fullName: string | null;
    country: string | null;
    role: string | null;
    battingStyle: string | null;
    bowlingStyle: string | null;
    imageUrl: string | null;
  };
  imageAvailable: boolean;
  careerSummary: {
    matches: number;
    innings: number;
    notOuts: number;
    dismissals: number;
    runs: number;
    ballsFaced: number;
    average: number | null;
    strikeRate: number | null;
    highestScore: number | null;
    highestScoreDisplay: string | null;
    hundreds: number;
    fifties: number;
    thirties: number;
    fours: number;
    sixes: number;
    boundaryRuns: number;
    boundaryPct: number | null;
    dotBalls: number;
  };
  advancedSummary: {
    runsPerInnings: number | null;
    ballsPerBoundary: number | null;
    boundaryFrequencyPct: number | null;
    dotBallPct: number | null;
    singlePct: number | null;
    doublePct: number | null;
    triplePct: number | null;
    fourPct: number | null;
    sixPct: number | null;
    avgRunsPerOverWhileBatting: number | null;
    first10Balls: { balls: number; runs: number; strikeRate: number | null };
    consistencyStdDev: number | null;
  };
  milestones: {
    thirtyPlus: number;
    fiftyPlus: number;
    hundredPlus: number;
    oneFiftyPlus: number;
    twoHundredPlus: number;
    ducks: number;
    mostBoundariesInInnings: number;
  };
  chasingVsBattingFirst: {
    battingFirst: { innings: number; runs: number; average: number | null; strikeRate: number | null; winsInSplit: number };
    chasing: { innings: number; runs: number; average: number | null; strikeRate: number | null; winsInSplit: number };
  };
  byFormat: Array<{
    format: string;
    matches: number;
    innings: number;
    notOuts: number;
    runs: number;
    ballsFaced: number;
    average: number | null;
    strikeRate: number | null;
    highestScore: string | null;
    hundreds: number;
    fifties: number;
    fours: number;
    sixes: number;
  }>;
  bySeason: Array<{
    season: string;
    matches: number;
    innings: number;
    runs: number;
    average: number | null;
    strikeRate: number | null;
  }>;
  byCompetition: Array<{
    competitionName: string;
    innings: number;
    runs: number;
    average: number | null;
    strikeRate: number | null;
  }>;
  byTeam: Array<{
    teamName: string;
    innings: number;
    runs: number;
    average: number | null;
    strikeRate: number | null;
  }>;
  recentMatches: Array<{
    scorecardId: number;
    matchId: number;
    matchDate: string;
    format: string;
    opponent: string;
    venue: string | null;
    runs: number;
    scoreDisplay: string;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    isOut: boolean;
    dismissalKind: string | null;
    dismissedBy: string | null;
  }>;
}

interface PhaseRow {
  phase: string;
  label: string;
  overRangeLabel: string;
  runs: number;
  ballsFaced: number;
  strikeRate: number | null;
  avgRunsPerOver: number | null;
  boundaries: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  dotBallPct: number | null;
  wicketsLost: number;
}

interface OpponentRow {
  opponentId: number;
  opponentName: string;
  matches: number;
  innings: number;
  runs: number;
  average: number | null;
  strikeRate: number | null;
  highestScore: string;
  hundreds: number;
  fifties: number;
}

interface VenueRow {
  venueId: number;
  venueName: string;
  city: string | null;
  innings: number;
  runs: number;
  average: number | null;
  strikeRate: number | null;
  highestScore: string;
}

interface CompareResponse {
  datasetScope: string;
  format: string;
  batters: Array<{
    player: { id: number; name: string; fullName: string | null; imageUrl: string | null };
    basic: BatterProfileResponse['careerSummary'];
    advanced: BatterProfileResponse['advancedSummary'];
    milestones: BatterProfileResponse['milestones'];
  }>;
}

const fmtVal = (v: number | string | null | undefined, suffix = '') =>
  v === null || v === undefined ? '—' : `${v}${suffix}`;

export function BattingPage({
  initialPlayerId,
  onOpenMatch,
}: {
  initialPlayerId?: number | null;
  onOpenMatch?: (matchId: number) => void;
}) {
  const [subTab, setSubTab] = useState<SubTab>(initialPlayerId ? 'profile' : 'overview');
  const [format, setFormat] = useState('');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [leaderboard, setLeaderboard] = useState<BattingLeaderRow[]>([]);
  const [lbTotal, setLbTotal] = useState(0);
  const [lbPage, setLbPage] = useState(1);

  const [search, setSearch] = useState('');
  const [competitionId, setCompetitionId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [opponentId, setOpponentId] = useState('');
  const [venueId, setVenueId] = useState('');
  const [phaseFilter, setPhaseFilter] = useState('');
  const [minBalls, setMinBalls] = useState('0');
  const [sortBy, setSortBy] = useState('runs');

  const [competitions, setCompetitions] = useState<Array<{ id: number; name: string }>>([]);
  const [teams, setTeams] = useState<Array<{ id: number; name: string }>>([]);
  const [venues, setVenues] = useState<Array<{ id: number; name: string }>>([]);

  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(initialPlayerId ?? null);
  const [profileSection, setProfileSection] = useState<ProfileSection>('matches');
  const [profile, setProfile] = useState<BatterProfileResponse | null>(null);
  const [phaseAnalysis, setPhaseAnalysis] = useState<{ note: string; phases: PhaseRow[] } | null>(null);
  const [opponents, setOpponents] = useState<OpponentRow[]>([]);
  const [venuesList, setVenuesList] = useState<VenueRow[]>([]);

  const [rankings, setRankings] = useState<Record<
    string,
    { qualification: { minBalls: number; minInnings: number }; items: BattingLeaderRow[] }
  > | null>(null);
  const [rankingCat, setRankingCat] = useState('mostRuns');

  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareData, setCompareData] = useState<CompareResponse | null>(null);

  const [aiQuestion, setAiQuestion] = useState('Who scored the most runs in this dataset?');
  const [aiResult, setAiResult] = useState<{
    answer: string;
    providerUsed: string;
    dataCoverage?: { dateRange: { from: string | null; to: string | null }; matchCount: number };
  } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<Array<{ id: number; name: string }>>('/competitions').then(setCompetitions).catch(() => {});
    apiGet<{ data: Array<{ id: number; name: string }> }>('/teams', { limit: 100 })
      .then((r) => setTeams(r.data))
      .catch(() => {});
    apiGet<{ data: Array<{ id: number; name: string }> }>('/venues', { limit: 100 })
      .then((r) => setVenues(r.data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setError(null);
    apiGet<OverviewResponse>('/batting/overview', { format })
      .then((ov) => {
        setOverview(ov);
        if (!selectedPlayerId && ov.topRunScorers.length > 0) {
          setSelectedPlayerId(ov.topRunScorers[0].playerId);
        }
        if (compareIds.length === 0 && ov.topRunScorers.length >= 2) {
          setCompareIds([ov.topRunScorers[0].playerId, ov.topRunScorers[1].playerId]);
        }
      })
      .catch((e) => setError(e.message));
  }, [format]);

  useEffect(() => {
    if (subTab !== 'overview') return;
    setLoading(true);
    setError(null);
    apiGet<{ data: BattingLeaderRow[]; meta: { total: number } }>('/batting', {
      search,
      format,
      competitionId,
      teamId,
      opponentId,
      venueId,
      phase: phaseFilter,
      minBalls,
      sortBy,
      page: lbPage,
      limit: 20,
    })
      .then((res) => {
        setLeaderboard(res.data);
        setLbTotal(res.meta.total);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [subTab, search, format, competitionId, teamId, opponentId, venueId, phaseFilter, minBalls, sortBy, lbPage]);

  useEffect(() => {
    if (!selectedPlayerId || (subTab !== 'profile' && subTab !== 'phases')) return;
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet<BatterProfileResponse>(`/batting/${selectedPlayerId}`, { format }),
      apiGet<{ note: string; phases: PhaseRow[] }>(`/batting/${selectedPlayerId}/phase-analysis`, { format }),
      apiGet<{ opponents: OpponentRow[] }>(`/batting/${selectedPlayerId}/opponents`, { format }),
      apiGet<{ venues: VenueRow[] }>(`/batting/${selectedPlayerId}/venues`, { format }),
    ])
      .then(([prof, ph, opp, ven]) => {
        setProfile(prof);
        setPhaseAnalysis(ph);
        setOpponents(opp.opponents);
        setVenuesList(ven.venues);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [selectedPlayerId, format, subTab]);

  useEffect(() => {
    if (subTab !== 'rankings') return;
    setLoading(true);
    setError(null);
    apiGet<{ categories: typeof rankings }>('/batting/rankings', { format, limit: 15 })
      .then((r) => setRankings(r.categories))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [subTab, format]);

  useEffect(() => {
    if (subTab !== 'compare' || compareIds.length < 2) return;
    setLoading(true);
    setError(null);
    apiGet<CompareResponse>('/batting/compare', {
      playerIds: compareIds.join(','),
      format,
    })
      .then(setCompareData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [subTab, compareIds, format]);

  const openBatterProfile = (id: number) => {
    setSelectedPlayerId(id);
    setSubTab('profile');
  };

  const toggleCompareId = (id: number) => {
    setCompareIds((prev) =>
      prev.includes(id) ? (prev.length > 2 ? prev.filter((x) => x !== id) : prev) : [...prev.slice(-3), id],
    );
  };

  const runAiQuery = (qText?: string) => {
    const q = (qText ?? aiQuestion).trim();
    if (!q) return;
    if (qText) setAiQuestion(qText);
    setAiLoading(true);
    setError(null);
    apiPost<typeof aiResult>('/ai/ask', {
      question: q,
      format: format || undefined,
      context: {
        batterId: selectedPlayerId || undefined,
        format: format || undefined,
      },
    })
      .then(setAiResult)
      .catch((e) => setError(e.message))
      .finally(() => setAiLoading(false));
  };

  const batterChoices = overview?.topRunScorers ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Batting Analytics & Batter Intelligence</h2>
          <p className="text-xs text-gray-500">
            {overview?.datasetScope ?? 'Imported Cricsheet historical dataset'} • Ball-by-ball verified calculations
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-gray-500">Format:</label>
          <select
            value={format}
            onChange={(e) => {
              setFormat(e.target.value);
              setLbPage(1);
            }}
            className="border rounded px-2.5 py-1 text-sm bg-white"
          >
            <option value="">All Formats</option>
            <option value="T20">T20</option>
            <option value="ODI">ODI</option>
            <option value="Test">Test</option>
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2">
        {(
          [
            ['overview', 'Overview & Leaderboard'],
            ['profile', 'Batter Profile'],
            ['rankings', 'Rankings'],
            ['compare', 'Compare Batters'],
            ['phases', 'Phase Analytics'],
            ['ai', 'AI Batting Intelligence'],
          ] as Array<[SubTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setSubTab(key)}
            className={`px-3 py-1.5 rounded text-sm font-medium ${
              subTab === key ? 'bg-blue-700 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} />}

      {subTab === 'overview' && (
        <div className="space-y-4">
          {overview && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
                <StatCard label="Total Batters" value={overview.summary.totalBatters.toLocaleString()} />
                <StatCard label="Batting Innings" value={overview.summary.totalInnings.toLocaleString()} />
                <StatCard label="Total Runs" value={overview.summary.totalRuns.toLocaleString()} />
                <StatCard label="Balls Faced" value={overview.summary.totalBallsFaced.toLocaleString()} />
                <StatCard label="Hundreds" value={overview.summary.totalHundreds.toLocaleString()} />
                <StatCard label="Fifties" value={overview.summary.totalFifties.toLocaleString()} />
                <StatCard label="Aggregate SR" value={fmtVal(overview.summary.averageStrikeRate)} />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-2">Top Run Scorers</h3>
                  <div className="space-y-2">
                    {overview.topRunScorers.slice(0, 5).map((b) => (
                      <button
                        key={b.playerId}
                        onClick={() => openBatterProfile(b.playerId)}
                        className="w-full flex items-center justify-between text-left p-1.5 rounded hover:bg-gray-50 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerAvatar name={b.playerName} imageUrl={b.imageUrl} size={24} />
                          <span className="font-medium truncate text-blue-700">{b.playerName}</span>
                        </div>
                        <span className="font-semibold whitespace-nowrap">
                          {b.runs} runs (Avg {fmtVal(b.average)})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold">Highest Averages</h3>
                    <span className="text-[11px] text-gray-500">
                      Min {overview.qualification.minInnings} inn / {overview.qualification.minBalls} balls
                    </span>
                  </div>
                  <div className="space-y-2">
                    {overview.highestAverages.slice(0, 5).map((b) => (
                      <button
                        key={b.playerId}
                        onClick={() => openBatterProfile(b.playerId)}
                        className="w-full flex items-center justify-between text-left p-1.5 rounded hover:bg-gray-50 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerAvatar name={b.playerName} imageUrl={b.imageUrl} size={24} />
                          <span className="font-medium truncate text-blue-700">{b.playerName}</span>
                        </div>
                        <span className="font-semibold whitespace-nowrap">
                          {fmtVal(b.average)} ({b.runs} runs)
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold">Highest Strike Rates</h3>
                    <span className="text-[11px] text-gray-500">
                      Min {overview.qualification.minInnings} inn / {overview.qualification.minBalls} balls
                    </span>
                  </div>
                  <div className="space-y-2">
                    {overview.highestStrikeRates.slice(0, 5).map((b) => (
                      <button
                        key={b.playerId}
                        onClick={() => openBatterProfile(b.playerId)}
                        className="w-full flex items-center justify-between text-left p-1.5 rounded hover:bg-gray-50 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerAvatar name={b.playerName} imageUrl={b.imageUrl} size={24} />
                          <span className="font-medium truncate text-blue-700">{b.playerName}</span>
                        </div>
                        <span className="font-semibold whitespace-nowrap">
                          SR {fmtVal(b.strikeRate)} ({b.runs} runs)
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {overview.topRunScorers.length > 0 && (
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-2">Top Run Scorers Chart</h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.topRunScorers.slice(0, 8)}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="playerName" tick={{ fontSize: 10 }} />
                        <YAxis />
                        <Tooltip />
                        <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </>
          )}

          <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
            <h3 className="text-sm font-semibold">Batting Leaderboard & Filters</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLbPage(1);
                }}
                placeholder="Search batter..."
                className="border rounded px-2.5 py-1.5 text-xs"
              />
              <select
                value={competitionId}
                onChange={(e) => {
                  setCompetitionId(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1.5 text-xs"
              >
                <option value="">All Competitions</option>
                {competitions.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <select
                value={teamId}
                onChange={(e) => {
                  setTeamId(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1.5 text-xs"
              >
                <option value="">All Teams</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <select
                value={opponentId}
                onChange={(e) => {
                  setOpponentId(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1.5 text-xs"
              >
                <option value="">All Opponents</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>vs {t.name}</option>
                ))}
              </select>
              <select
                value={venueId}
                onChange={(e) => {
                  setVenueId(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1.5 text-xs"
              >
                <option value="">All Venues</option>
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
              <select
                value={phaseFilter}
                onChange={(e) => {
                  setPhaseFilter(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1.5 text-xs"
              >
                <option value="">All Phases</option>
                <option value="powerplay">Powerplay</option>
                <option value="middle">Middle Overs</option>
                <option value="death">Death Overs</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1.5 text-xs"
              >
                <option value="runs">Sort: Runs</option>
                <option value="average">Sort: Average</option>
                <option value="strikeRate">Sort: Strike Rate</option>
                <option value="hundreds">Sort: Hundreds</option>
                <option value="fifties">Sort: Fifties</option>
                <option value="fours">Sort: Fours</option>
                <option value="sixes">Sort: Sixes</option>
                <option value="highestScore">Sort: Highest Score</option>
              </select>
            </div>
            <div className="flex items-center gap-3 text-xs text-gray-600">
              <span>Min Balls Faced:</span>
              <input
                type="number"
                min={0}
                value={minBalls}
                onChange={(e) => {
                  setMinBalls(e.target.value);
                  setLbPage(1);
                }}
                className="border rounded px-2 py-1 w-20 text-xs"
              />
              <span className="text-gray-400">Showing {leaderboard.length} of {lbTotal} batters</span>
            </div>

            {loading ? (
              <LoadingState />
            ) : leaderboard.length === 0 ? (
              <EmptyState message="No batters matched the selected filters." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b bg-gray-50 text-gray-600">
                    <tr>
                      <th className="p-2">Rank</th>
                      <th className="p-2">Batter</th>
                      <th className="p-2 text-right">Matches</th>
                      <th className="p-2 text-right">Innings</th>
                      <th className="p-2 text-right">Runs</th>
                      <th className="p-2 text-right">Average</th>
                      <th className="p-2 text-right">Strike Rate</th>
                      <th className="p-2 text-right">Hundreds</th>
                      <th className="p-2 text-right">Fifties</th>
                      <th className="p-2 text-right">HS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((row) => (
                      <tr key={row.playerId} className="border-b hover:bg-gray-50">
                        <td className="p-2">{row.rank}</td>
                        <td className="p-2">
                          <button
                            onClick={() => openBatterProfile(row.playerId)}
                            className="flex items-center gap-2 text-blue-700 hover:underline font-medium"
                          >
                            <PlayerAvatar name={row.playerName} imageUrl={row.imageUrl} size={22} />
                            <span>{row.playerName}</span>
                          </button>
                        </td>
                        <td className="p-2 text-right">{row.matches}</td>
                        <td className="p-2 text-right">{row.innings}</td>
                        <td className="p-2 text-right font-semibold">{row.runs}</td>
                        <td className="p-2 text-right">{fmtVal(row.average)}</td>
                        <td className="p-2 text-right">{fmtVal(row.strikeRate)}</td>
                        <td className="p-2 text-right">{row.hundreds}</td>
                        <td className="p-2 text-right">{row.fifties}</td>
                        <td className="p-2 text-right">{row.highestScoreDisplay}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {lbTotal > 20 && (
              <div className="flex justify-between items-center pt-2 text-xs">
                <button
                  disabled={lbPage <= 1}
                  onClick={() => setLbPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 border rounded disabled:opacity-40"
                >
                  Previous
                </button>
                <span>Page {lbPage}</span>
                <button
                  disabled={lbPage * 20 >= lbTotal}
                  onClick={() => setLbPage((p) => p + 1)}
                  className="px-3 py-1 border rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'profile' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-3 flex flex-wrap gap-2 items-center">
            <span className="text-xs font-semibold text-gray-500">Quick Select Batter:</span>
            {batterChoices.slice(0, 8).map((b) => (
              <button
                key={b.playerId}
                onClick={() => setSelectedPlayerId(b.playerId)}
                className={`px-2.5 py-1 rounded border text-xs ${
                  selectedPlayerId === b.playerId ? 'bg-blue-50 border-blue-700 font-semibold' : 'border-gray-200 hover:bg-gray-50'
                }`}
              >
                {b.playerName} ({b.runs})
              </button>
            ))}
          </div>

          {loading && <LoadingState />}
          {!loading && profile && (
            <div className="space-y-4">
              <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <PlayerAvatar
                    name={profile.player.fullName || profile.player.name}
                    imageUrl={profile.player.imageUrl}
                    size={56}
                  />
                  <div>
                    <h3 className="text-lg font-semibold">{profile.player.fullName || profile.player.name}</h3>
                    <div className="text-xs text-gray-500">
                      {profile.player.country ?? 'Country not specified'} •{' '}
                      {profile.player.battingStyle ?? 'Batting style unavailable in source'} •{' '}
                      {profile.imageAvailable ? 'Verified image' : 'No verified image available'}
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      {profile.datasetScope} (not complete all-time career)
                    </div>
                  </div>
                </div>
                <div className="text-right text-xs">
                  <div className="text-gray-500">Highest Score</div>
                  <div className="text-base font-bold text-blue-700">{profile.careerSummary.highestScoreDisplay ?? '—'}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Matches / Inn" value={`${profile.careerSummary.matches} / ${profile.careerSummary.innings}`} />
                <StatCard label="Runs" value={profile.careerSummary.runs.toLocaleString()} />
                <StatCard label="Average" value={fmtVal(profile.careerSummary.average)} />
                <StatCard label="Strike Rate" value={fmtVal(profile.careerSummary.strikeRate)} />
                <StatCard label="100s / 50s / 30s" value={`${profile.careerSummary.hundreds} / ${profile.careerSummary.fifties} / ${profile.careerSummary.thirties}`} />
                <StatCard label="Not Outs" value={profile.careerSummary.notOuts} />
                <StatCard label="Balls Faced" value={profile.careerSummary.ballsFaced.toLocaleString()} />
                <StatCard label="4s / 6s" value={`${profile.careerSummary.fours} / ${profile.careerSummary.sixes}`} />
                <StatCard label="Boundary %" value={fmtVal(profile.careerSummary.boundaryPct, '%')} />
                <StatCard label="Dot Ball %" value={fmtVal(profile.advancedSummary.dotBallPct, '%')} />
                <StatCard label="First 10 Balls SR" value={fmtVal(profile.advancedSummary.first10Balls.strikeRate)} />
                <StatCard label="Ducks / 150+" value={`${profile.milestones.ducks} / ${profile.milestones.oneFiftyPlus}`} />
              </div>

              <div className="bg-white border border-gray-200 rounded p-3 grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                <div><strong>Runs/Inn:</strong> {fmtVal(profile.advancedSummary.runsPerInnings)}</div>
                <div><strong>Balls/Boundary:</strong> {fmtVal(profile.advancedSummary.ballsPerBoundary)}</div>
                <div><strong>Consistency (SD):</strong> {fmtVal(profile.advancedSummary.consistencyStdDev)}</div>
                <div>
                  <strong>Bat First:</strong> {profile.chasingVsBattingFirst.battingFirst.runs} runs (Avg {fmtVal(profile.chasingVsBattingFirst.battingFirst.average)})
                </div>
                <div>
                  <strong>Chasing:</strong> {profile.chasingVsBattingFirst.chasing.runs} runs (Avg {fmtVal(profile.chasingVsBattingFirst.chasing.average)})
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['matches', 'Recent Innings & Form'],
                    ['formats', 'Formats, Seasons & Teams'],
                    ['phases', 'Phase Analysis'],
                    ['opponents', 'Opponents & Venues'],
                  ] as Array<[ProfileSection, string]>
                ).map(([sec, lbl]) => (
                  <button
                    key={sec}
                    onClick={() => setProfileSection(sec)}
                    className={`px-3 py-1 rounded text-xs font-medium ${
                      profileSection === sec ? 'bg-gray-900 text-white' : 'bg-white border text-gray-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {profileSection === 'matches' && (
                <div className="space-y-4">
                  {profile.recentMatches.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded p-4">
                      <h4 className="text-sm font-semibold mb-2">Recent Innings Runs & Strike Rate</h4>
                      <div className="h-56">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={[...profile.recentMatches].reverse()}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis dataKey="matchDate" tick={{ fontSize: 10 }} />
                            <YAxis />
                            <Tooltip />
                            <Legend />
                            <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                            <Bar dataKey="strikeRate" fill="#0f766e" name="Strike Rate" />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Innings History</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Date</th>
                          <th className="p-2">Format</th>
                          <th className="p-2">Opponent</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Balls</th>
                          <th className="p-2 text-right">4s / 6s</th>
                          <th className="p-2 text-right">SR</th>
                          <th className="p-2">Dismissal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profile.recentMatches.map((m) => (
                          <tr key={m.scorecardId} className="border-b">
                            <td className="p-2">
                              {onOpenMatch ? (
                                <button onClick={() => onOpenMatch(m.matchId)} className="text-blue-700 hover:underline">
                                  {m.matchDate}
                                </button>
                              ) : (
                                m.matchDate
                              )}
                            </td>
                            <td className="p-2">{m.format}</td>
                            <td className="p-2">{m.opponent}</td>
                            <td className="p-2 text-right font-semibold">{m.scoreDisplay}</td>
                            <td className="p-2 text-right">{m.ballsFaced}</td>
                            <td className="p-2 text-right">{m.fours} / {m.sixes}</td>
                            <td className="p-2 text-right">{m.strikeRate}</td>
                            <td className="p-2 text-gray-600">
                              {m.isOut
                                ? `${m.dismissalKind ?? 'out'}${m.dismissedBy ? ` b ${m.dismissedBy}` : ''}`
                                : m.dismissalKind
                                  ? `${m.dismissalKind} (not out)`
                                  : 'not out'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {profileSection === 'formats' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Format-wise Performance (Separated by Format / IPL / T20I)</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Format</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Avg</th>
                          <th className="p-2 text-right">SR</th>
                          <th className="p-2 text-right">HS</th>
                          <th className="p-2 text-right">100/50</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profile.byFormat.map((f) => (
                          <tr key={f.format} className="border-b">
                            <td className="p-2 font-medium">{f.format}</td>
                            <td className="p-2 text-right">{f.innings}</td>
                            <td className="p-2 text-right font-semibold">{f.runs}</td>
                            <td className="p-2 text-right">{fmtVal(f.average)}</td>
                            <td className="p-2 text-right">{fmtVal(f.strikeRate)}</td>
                            <td className="p-2 text-right">{f.highestScore ?? '—'}</td>
                            <td className="p-2 text-right">{f.hundreds} / {f.fifties}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Teams & Seasons</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Team</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Avg</th>
                          <th className="p-2 text-right">SR</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profile.byTeam.map((t) => (
                          <tr key={t.teamName} className="border-b">
                            <td className="p-2 font-medium">{t.teamName}</td>
                            <td className="p-2 text-right">{t.innings}</td>
                            <td className="p-2 text-right font-semibold">{t.runs}</td>
                            <td className="p-2 text-right">{fmtVal(t.average)}</td>
                            <td className="p-2 text-right">{fmtVal(t.strikeRate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {profileSection === 'phases' && phaseAnalysis && (
                <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
                  <div className="text-xs text-gray-500">{phaseAnalysis.note}</div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Phase</th>
                          <th className="p-2">Overs</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Balls</th>
                          <th className="p-2 text-right">SR</th>
                          <th className="p-2 text-right">4s / 6s</th>
                          <th className="p-2 text-right">Dot %</th>
                          <th className="p-2 text-right">Outs</th>
                        </tr>
                      </thead>
                      <tbody>
                        {phaseAnalysis.phases.map((p) => (
                          <tr key={p.phase} className="border-b">
                            <td className="p-2 font-medium">{p.label}</td>
                            <td className="p-2">{p.overRangeLabel}</td>
                            <td className="p-2 text-right font-semibold">{p.runs}</td>
                            <td className="p-2 text-right">{p.ballsFaced}</td>
                            <td className="p-2 text-right">{fmtVal(p.strikeRate)}</td>
                            <td className="p-2 text-right">{p.fours} / {p.sixes}</td>
                            <td className="p-2 text-right">{fmtVal(p.dotBallPct, '%')}</td>
                            <td className="p-2 text-right">{p.wicketsLost}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {profileSection === 'opponents' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Opponent-wise Batting</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Opponent</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Avg</th>
                          <th className="p-2 text-right">SR</th>
                          <th className="p-2 text-right">HS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opponents.map((o) => (
                          <tr key={o.opponentId} className="border-b">
                            <td className="p-2 font-medium">{o.opponentName}</td>
                            <td className="p-2 text-right">{o.innings}</td>
                            <td className="p-2 text-right font-semibold">{o.runs}</td>
                            <td className="p-2 text-right">{fmtVal(o.average)}</td>
                            <td className="p-2 text-right">{fmtVal(o.strikeRate)}</td>
                            <td className="p-2 text-right">{o.highestScore}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Venue-wise Batting</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Venue</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Avg</th>
                          <th className="p-2 text-right">SR</th>
                          <th className="p-2 text-right">HS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {venuesList.map((v) => (
                          <tr key={v.venueId} className="border-b">
                            <td className="p-2">{v.venueName}</td>
                            <td className="p-2 text-right">{v.innings}</td>
                            <td className="p-2 text-right font-semibold">{v.runs}</td>
                            <td className="p-2 text-right">{fmtVal(v.average)}</td>
                            <td className="p-2 text-right">{fmtVal(v.strikeRate)}</td>
                            <td className="p-2 text-right">{v.highestScore}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'rankings' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['mostRuns', 'Most Runs'],
                ['bestAverage', 'Best Average'],
                ['bestStrikeRate', 'Best Strike Rate'],
                ['mostHundreds', 'Most Hundreds'],
                ['mostFifties', 'Most Fifties'],
                ['mostFours', 'Most Fours'],
                ['mostSixes', 'Most Sixes'],
                ['bestPowerplay', 'Best Powerplay'],
                ['bestMiddle', 'Best Middle Overs'],
                ['bestDeath', 'Best Death Overs'],
                ['mostConsistent', 'Most Consistent'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setRankingCat(k)}
                className={`px-3 py-1 rounded text-xs font-medium ${
                  rankingCat === k ? 'bg-blue-700 text-white' : 'bg-white border text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {loading && <LoadingState />}
          {!loading && rankings && rankings[rankingCat] && (
            <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
              <div className="text-xs text-gray-600">
                <strong>Qualification:</strong> Min {rankings[rankingCat].qualification.minInnings} innings,{' '}
                {rankings[rankingCat].qualification.minBalls} balls faced • Format: {format || 'ALL'}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b bg-gray-50">
                    <tr>
                      <th className="p-2">#</th>
                      <th className="p-2">Batter</th>
                      <th className="p-2 text-right">Inn</th>
                      <th className="p-2 text-right">Runs</th>
                      <th className="p-2 text-right">Balls</th>
                      <th className="p-2 text-right">Avg</th>
                      <th className="p-2 text-right">SR</th>
                      <th className="p-2 text-right">100/50</th>
                      <th className="p-2 text-right">4s/6s</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rankings[rankingCat].items.map((r, i) => (
                      <tr key={r.playerId} className="border-b">
                        <td className="p-2">{i + 1}</td>
                        <td className="p-2">
                          <button onClick={() => openBatterProfile(r.playerId)} className="text-blue-700 hover:underline font-medium">
                            {r.playerName}
                          </button>
                        </td>
                        <td className="p-2 text-right">{r.innings}</td>
                        <td className="p-2 text-right font-semibold">{r.runs}</td>
                        <td className="p-2 text-right">{r.ballsFaced}</td>
                        <td className="p-2 text-right">{fmtVal(r.average)}</td>
                        <td className="p-2 text-right">{fmtVal(r.strikeRate)}</td>
                        <td className="p-2 text-right">{r.hundreds} / {r.fifties}</td>
                        <td className="p-2 text-right">{r.fours} / {r.sixes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'compare' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-3">
            <div className="text-xs font-semibold text-gray-500 mb-2">Select 2 to 4 Batters to Compare:</div>
            <div className="flex flex-wrap gap-2">
              {batterChoices.slice(0, 10).map((b) => {
                const active = compareIds.includes(b.playerId);
                return (
                  <button
                    key={b.playerId}
                    onClick={() => toggleCompareId(b.playerId)}
                    className={`px-2.5 py-1 rounded border text-xs ${
                      active ? 'bg-blue-700 text-white border-blue-700' : 'bg-white border-gray-200 text-gray-700'
                    }`}
                  >
                    {b.playerName} ({b.runs})
                  </button>
                );
              })}
            </div>
          </div>

          {loading && <LoadingState />}
          {!loading && compareData && (
            <div className="space-y-4">
              <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                <h4 className="text-sm font-semibold mb-2">Side-by-Side Comparison</h4>
                <table className="w-full text-xs text-left">
                  <thead className="border-b bg-gray-50">
                    <tr>
                      <th className="p-2">Metric</th>
                      {compareData.batters.map((b) => (
                        <th key={b.player.id} className="p-2 text-right">
                          {b.player.fullName || b.player.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ['Matches / Innings', (b: CompareResponse['batters'][0]) => `${b.basic.matches} / ${b.basic.innings}`],
                      ['Runs (Balls Faced)', (b: CompareResponse['batters'][0]) => `${b.basic.runs} (${b.basic.ballsFaced})`],
                      ['Average', (b: CompareResponse['batters'][0]) => fmtVal(b.basic.average)],
                      ['Strike Rate', (b: CompareResponse['batters'][0]) => fmtVal(b.basic.strikeRate)],
                      ['Highest Score', (b: CompareResponse['batters'][0]) => b.basic.highestScoreDisplay ?? '—'],
                      ['100s / 50s', (b: CompareResponse['batters'][0]) => `${b.basic.hundreds} / ${b.basic.fifties}`],
                      ['4s / 6s', (b: CompareResponse['batters'][0]) => `${b.basic.fours} / ${b.basic.sixes}`],
                      ['Boundary %', (b: CompareResponse['batters'][0]) => fmtVal(b.basic.boundaryPct, '%')],
                      ['Dot Ball %', (b: CompareResponse['batters'][0]) => fmtVal(b.advanced.dotBallPct, '%')],
                    ].map(([label, getter]) => (
                      <tr key={String(label)} className="border-b">
                        <td className="p-2 font-medium">{String(label)}</td>
                        {compareData.batters.map((b) => (
                          <td key={b.player.id} className="p-2 text-right">
                            {(getter as (x: CompareResponse['batters'][0]) => string | number)(b)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-gray-200 rounded p-4">
                <h4 className="text-sm font-semibold mb-2">Average & Strike Rate Comparison</h4>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={compareData.batters.map((b) => ({
                        name: b.player.name,
                        average: b.basic.average ?? 0,
                        strikeRate: b.basic.strikeRate ?? 0,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="average" fill="#1d4ed8" name="Average" />
                      <Bar dataKey="strikeRate" fill="#0f766e" name="Strike Rate" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'phases' && (
        <div className="space-y-4">
          {phaseAnalysis && profile && (
            <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Phase Scoring — {profile.player.fullName || profile.player.name} ({format || 'All Formats'})
                </h3>
                <span className="text-xs text-gray-500">{phaseAnalysis.note}</span>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={phaseAnalysis.phases}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                    <Bar dataKey="strikeRate" fill="#059669" name="Strike Rate" />
                    <Bar dataKey="dotBallPct" fill="#64748b" name="Dot Ball %" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'ai' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
            <h3 className="text-sm font-semibold">AI Batting Intelligence (Backend Statistics Grounded)</h3>
            <div className="flex flex-wrap gap-2">
              {[
                'Who scored the most runs in this dataset?',
                'Which batter has the best average in T20?',
                'Who has the best strike rate among qualified players?',
                'Which batter performs best in death overs?',
                'How has this player performed in recent matches?',
                'Which venues show the strongest historical batting records?',
              ].map((preset) => (
                <button
                  key={preset}
                  onClick={() => runAiQuery(preset)}
                  className="px-2.5 py-1 rounded border border-gray-200 text-xs hover:bg-gray-50 text-left"
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && runAiQuery()}
                className="border rounded px-3 py-1.5 text-sm flex-1"
                placeholder="Ask about run scorers, averages, strike rates, death overs, venues..."
              />
              <button
                onClick={() => runAiQuery()}
                disabled={aiLoading}
                className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded disabled:opacity-50"
              >
                {aiLoading ? 'Analyzing...' : 'Ask AI'}
              </button>
            </div>
          </div>

          {aiResult && (
            <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
              <div className="text-xs text-gray-500">
                Engine: <strong>{aiResult.providerUsed}</strong>
                {aiResult.dataCoverage && (
                  <>
                    {' '}
                    • Period: {aiResult.dataCoverage.dateRange.from} to {aiResult.dataCoverage.dateRange.to} (
                    {aiResult.dataCoverage.matchCount} matches)
                  </>
                )}
              </div>
              <div className="text-sm text-gray-900">{aiResult.answer}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
