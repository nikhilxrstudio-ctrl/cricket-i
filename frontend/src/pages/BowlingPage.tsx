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
type ProfileSection = 'matches' | 'formats' | 'phases' | 'opponents' | 'matchups';

interface BowlingLeaderRow {
  playerId: number;
  playerName: string;
  imageUrl?: string | null;
  country?: string | null;
  bowlingStyle?: string | null;
  matches: number;
  innings: number;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noballs: number;
  dotBalls: number;
  fourWicketHauls: number;
  fiveWicketHauls: number;
  bestBowling: string | null;
  economy: number | null;
  average: number | null;
  strikeRate: number | null;
  dotBallPct: number | null;
}

interface OverviewResponse {
  datasetScope: string;
  format: string;
  summary: {
    totalBowlers: number;
    totalInnings: number;
    totalMatches: number;
    legalBalls: number;
    totalOvers: number;
    oversDisplay: string;
    runsConceded: number;
    totalWickets: number;
    totalMaidens: number;
    averageEconomy: number | null;
  };
  topWicketTakers: BowlingLeaderRow[];
  bestEconomy: BowlingLeaderRow[];
  bestEconomyQualification: { minLegalBalls: number; minInnings: number };
  bestBowlingFigures: Array<{
    playerId: number;
    playerName: string;
    imageUrl?: string | null;
    matchId: number;
    matchDate: string;
    format: string;
    opponentName: string;
    figures: string;
    economy: number;
  }>;
  bestPhasePerformers: {
    powerplay: { qualification: { minLegalBalls: number; minInnings: number }; items: BowlingLeaderRow[] };
    middle: { qualification: { minLegalBalls: number; minInnings: number }; items: BowlingLeaderRow[] };
    death: { qualification: { minLegalBalls: number; minInnings: number }; items: BowlingLeaderRow[] };
  };
}

interface BowlerProfileResponse {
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
    overs: number;
    oversDisplay: string;
    legalBalls: number;
    runsConceded: number;
    wickets: number;
    average: number | null;
    economy: number | null;
    strikeRate: number | null;
    maidens: number;
    bestBowling: string | null;
    bestFigures: string | null;
    fourWicketHauls: number;
    fiveWicketHauls: number;
    dotBalls: number;
    dotBallPct: number | null;
    boundaryRunsConceded: number;
    wides: number;
    noballs: number;
    extrasConceded: number;
  };
  advancedSummary: {
    dotBallPct: number | null;
    boundaryPctConceded: number | null;
    singlesConceded: number;
    twosAndThreesConceded: number;
    foursConceded: number;
    sixesConceded: number;
    runsConcededPerOver: number | null;
    wicketsPerInnings: number | null;
    wicketsPerMatch: number | null;
    mostExpensiveOver: number | null;
    mostEconomicalOver: number | null;
    oversWithWickets: number;
    totalOversBowledCount: number;
    consecutiveWicketEvents: number;
    extrasPerInnings: number | null;
    economyConsistencyStdDev: number | null;
  };
  byFormat: Array<{
    format: string;
    matches: number;
    innings: number;
    overs: string;
    maidens: number;
    runsConceded: number;
    wickets: number;
    economy: number | null;
    average: number | null;
    strikeRate: number | null;
    bestBowling: string;
  }>;
  bySeason: Array<{
    season: string;
    matches: number;
    innings: number;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number | null;
    average: number | null;
  }>;
  byCompetition: Array<{
    competitionName: string;
    matches: number;
    innings: number;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number | null;
  }>;
  recentMatches: Array<{
    scorecardId: number;
    matchId: number;
    matchDate: string;
    format: string;
    competition: string | null;
    venue: string | null;
    opponent: string;
    overs: number;
    maidens: number;
    runsConceded: number;
    wickets: number;
    economy: number;
    wides: number;
    noballs: number;
    figures: string;
  }>;
}

interface PhaseRow {
  phase: string;
  label: string;
  overRangeLabel: string;
  isConfiguredRange: boolean;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number | null;
  average: number | null;
  strikeRate: number | null;
  dotBallPct: number | null;
  boundariesConceded: number;
  foursConceded: number;
  sixesConceded: number;
  extrasConceded: number;
}

interface OpponentRow {
  opponentId: number;
  opponentName: string;
  matches: number;
  innings: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number | null;
  average: number | null;
  strikeRate: number | null;
  bestBowling: string;
}

interface VenueRow {
  venueId: number;
  venueName: string;
  city: string | null;
  matches: number;
  innings: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number | null;
  average: number | null;
  wicketsPerInnings: number | null;
}

interface MatchupRow {
  batterId: number;
  batterName: string;
  batterImageUrl?: string | null;
  deliveriesFaced: number;
  runsConceded: number;
  batterRuns: number;
  dismissals: number;
  strikeRate: number | null;
  dotBalls: number;
  dotBallPct: number | null;
  fours: number;
  sixes: number;
}

interface CompareResponse {
  datasetScope: string;
  format: string;
  bowlers: Array<{
    player: { id: number; name: string; fullName: string | null; imageUrl: string | null };
    basic: BowlerProfileResponse['careerSummary'];
    advanced: BowlerProfileResponse['advancedSummary'];
    phases: PhaseRow[];
    byFormat: BowlerProfileResponse['byFormat'];
  }>;
}

const fmtVal = (v: number | string | null | undefined, suffix = '') =>
  v === null || v === undefined ? '—' : `${v}${suffix}`;

export function BowlingPage({
  initialPlayerId,
  onOpenMatch,
  onOpenPvp,
}: {
  initialPlayerId?: number | null;
  onOpenMatch?: (matchId: number) => void;
  onOpenPvp?: (batterId: number, bowlerId: number) => void;
}) {
  const [subTab, setSubTab] = useState<SubTab>(initialPlayerId ? 'profile' : 'overview');
  const [format, setFormat] = useState('');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [leaderboard, setLeaderboard] = useState<BowlingLeaderRow[]>([]);
  const [lbTotal, setLbTotal] = useState(0);
  const [lbPage, setLbPage] = useState(1);

  const [search, setSearch] = useState('');
  const [competitionId, setCompetitionId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [opponentId, setOpponentId] = useState('');
  const [venueId, setVenueId] = useState('');
  const [phaseFilter, setPhaseFilter] = useState('');
  const [minBalls, setMinBalls] = useState('0');
  const [sortBy, setSortBy] = useState('wickets');

  const [competitions, setCompetitions] = useState<Array<{ id: number; name: string }>>([]);
  const [teams, setTeams] = useState<Array<{ id: number; name: string }>>([]);
  const [venues, setVenues] = useState<Array<{ id: number; name: string }>>([]);

  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(initialPlayerId ?? null);
  const [profileSection, setProfileSection] = useState<ProfileSection>('matches');
  const [profile, setProfile] = useState<BowlerProfileResponse | null>(null);
  const [phaseAnalysis, setPhaseAnalysis] = useState<{ note: string; phases: PhaseRow[] } | null>(null);
  const [opponents, setOpponents] = useState<OpponentRow[]>([]);
  const [venuesList, setVenuesList] = useState<VenueRow[]>([]);
  const [matchups, setMatchups] = useState<MatchupRow[]>([]);

  const [rankings, setRankings] = useState<Record<
    string,
    { qualification: { minLegalBalls: number; minInnings: number }; items: BowlingLeaderRow[] }
  > | null>(null);
  const [rankingCat, setRankingCat] = useState('mostWickets');

  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareData, setCompareData] = useState<CompareResponse | null>(null);

  const [aiQuestion, setAiQuestion] = useState('Who are the top wicket-taking bowlers in this dataset?');
  const [aiResult, setAiResult] = useState<{
    answer: string;
    providerUsed: string;
    supportingStats?: unknown[];
    dataCoverage?: { dateRange: { from: string | null; to: string | null }; matchCount: number; source: string };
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
    apiGet<OverviewResponse>('/bowling/overview', { format })
      .then((ov) => {
        setOverview(ov);
        if (!selectedPlayerId && ov.topWicketTakers.length > 0) {
          setSelectedPlayerId(ov.topWicketTakers[0].playerId);
        }
        if (compareIds.length === 0 && ov.topWicketTakers.length >= 2) {
          setCompareIds([ov.topWicketTakers[0].playerId, ov.topWicketTakers[1].playerId]);
        }
      })
      .catch((e) => setError(e.message));
  }, [format]);

  useEffect(() => {
    if (subTab !== 'overview') return;
    setLoading(true);
    setError(null);
    apiGet<{ data: BowlingLeaderRow[]; meta: { total: number } }>('/bowling', {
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
      apiGet<BowlerProfileResponse>(`/bowling/${selectedPlayerId}`, { format }),
      apiGet<{ note: string; phases: PhaseRow[] }>(`/bowling/${selectedPlayerId}/phase-analysis`, { format }),
      apiGet<{ opponents: OpponentRow[] }>(`/bowling/${selectedPlayerId}/opponents`, { format }),
      apiGet<{ venues: VenueRow[] }>(`/bowling/${selectedPlayerId}/venues`, { format }),
      apiGet<{ matchups: MatchupRow[] }>(`/bowling/${selectedPlayerId}/matchups`, { format }),
    ])
      .then(([prof, ph, opp, ven, mu]) => {
        setProfile(prof);
        setPhaseAnalysis(ph);
        setOpponents(opp.opponents);
        setVenuesList(ven.venues);
        setMatchups(mu.matchups);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [selectedPlayerId, format, subTab]);

  useEffect(() => {
    if (subTab !== 'rankings') return;
    setLoading(true);
    setError(null);
    apiGet<{ categories: typeof rankings }>('/bowling/rankings', { format, limit: 15 })
      .then((r) => setRankings(r.categories))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [subTab, format]);

  useEffect(() => {
    if (subTab !== 'compare' || compareIds.length < 2) return;
    setLoading(true);
    setError(null);
    apiGet<CompareResponse>('/bowling/compare', {
      playerIds: compareIds.join(','),
      format,
    })
      .then(setCompareData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [subTab, compareIds, format]);

  const openBowlerProfile = (id: number) => {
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
        bowlerId: selectedPlayerId || undefined,
        format: format || undefined,
      },
    })
      .then(setAiResult)
      .catch((e) => setError(e.message))
      .finally(() => setAiLoading(false));
  };

  const bowlerChoices = overview?.topWicketTakers ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Bowling Analytics & Bowler Intelligence</h2>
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
            ['profile', 'Bowler Profile'],
            ['rankings', 'Rankings'],
            ['compare', 'Compare Bowlers'],
            ['phases', 'Phase Analytics'],
            ['ai', 'AI Bowling Intelligence'],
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
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <StatCard label="Total Bowlers" value={overview.summary.totalBowlers.toLocaleString()} />
                <StatCard label="Bowling Innings" value={overview.summary.totalInnings.toLocaleString()} />
                <StatCard label="Total Overs" value={overview.summary.totalOvers.toLocaleString()} />
                <StatCard label="Total Wickets" value={overview.summary.totalWickets.toLocaleString()} />
                <StatCard label="Average Economy" value={fmtVal(overview.summary.averageEconomy)} />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-2">Top Wicket-Takers</h3>
                  <div className="space-y-2">
                    {overview.topWicketTakers.slice(0, 5).map((b) => (
                      <button
                        key={b.playerId}
                        onClick={() => openBowlerProfile(b.playerId)}
                        className="w-full flex items-center justify-between text-left p-1.5 rounded hover:bg-gray-50 border border-transparent hover:border-gray-200 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerAvatar name={b.playerName} imageUrl={b.imageUrl} size={24} />
                          <span className="font-medium truncate text-blue-700">{b.playerName}</span>
                        </div>
                        <span className="font-semibold whitespace-nowrap">
                          {b.wickets} wkts ({fmtVal(b.economy)} RPO)
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold">Best Economy</h3>
                    <span className="text-[11px] text-gray-500">
                      Min {overview.bestEconomyQualification.minLegalBalls} balls
                    </span>
                  </div>
                  <div className="space-y-2">
                    {overview.bestEconomy.slice(0, 5).map((b) => (
                      <button
                        key={b.playerId}
                        onClick={() => openBowlerProfile(b.playerId)}
                        className="w-full flex items-center justify-between text-left p-1.5 rounded hover:bg-gray-50 border border-transparent hover:border-gray-200 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <PlayerAvatar name={b.playerName} imageUrl={b.imageUrl} size={24} />
                          <span className="font-medium truncate text-blue-700">{b.playerName}</span>
                        </div>
                        <span className="font-semibold whitespace-nowrap">
                          {fmtVal(b.economy)} RPO ({b.overs} ov)
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded p-4">
                  <h3 className="text-sm font-semibold mb-2">Best Bowling Figures (O-M-R-W)</h3>
                  <div className="space-y-2">
                    {overview.bestBowlingFigures.slice(0, 5).map((b, idx) => (
                      <button
                        key={`${b.matchId}-${b.playerId}-${idx}`}
                        onClick={() => openBowlerProfile(b.playerId)}
                        className="w-full flex items-center justify-between text-left p-1.5 rounded hover:bg-gray-50 border border-transparent hover:border-gray-200 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate text-blue-700">{b.playerName}</div>
                          <div className="text-[11px] text-gray-500 truncate">
                            vs {b.opponentName} ({b.format})
                          </div>
                        </div>
                        <span className="font-semibold whitespace-nowrap">{b.figures}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(
                  [
                    ['powerplay', 'Best Powerplay Bowlers'],
                    ['middle', 'Best Middle-Over Bowlers'],
                    ['death', 'Best Death-Over Bowlers'],
                  ] as const
                ).map(([key, title]) => {
                  const group = overview.bestPhasePerformers[key];
                  return (
                    <div key={key} className="bg-white border border-gray-200 rounded p-4">
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-sm font-semibold">{title}</h3>
                        <span className="text-[11px] text-gray-500">Min {group.qualification.minLegalBalls} balls</span>
                      </div>
                      {group.items.length === 0 ? (
                        <div className="text-xs text-gray-500">No qualifiers in this filter.</div>
                      ) : (
                        <div className="space-y-1.5">
                          {group.items.slice(0, 4).map((b) => (
                            <div key={b.playerId} className="flex justify-between text-xs">
                              <button onClick={() => openBowlerProfile(b.playerId)} className="text-blue-700 hover:underline truncate">
                                {b.playerName}
                              </button>
                              <span className="text-gray-700 whitespace-nowrap">
                                {fmtVal(b.economy)} RPO • {b.wickets} wkts
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
            <h3 className="text-sm font-semibold">Bowling Leaderboard & Filters</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLbPage(1);
                }}
                placeholder="Search bowler..."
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
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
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
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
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
                  <option key={t.id} value={t.id}>
                    vs {t.name}
                  </option>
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
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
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
                <option value="wickets">Sort: Wickets</option>
                <option value="economy">Sort: Economy</option>
                <option value="average">Sort: Average</option>
                <option value="strikeRate">Sort: Strike Rate</option>
                <option value="maidens">Sort: Maidens</option>
                <option value="overs">Sort: Overs</option>
              </select>
            </div>
            <div className="flex items-center gap-3 text-xs text-gray-600">
              <span>Min Legal Balls:</span>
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
              <span className="text-gray-400">Showing {leaderboard.length} of {lbTotal} bowlers</span>
            </div>

            {loading ? (
              <LoadingState />
            ) : leaderboard.length === 0 ? (
              <EmptyState message="No bowlers matched the selected filters." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b bg-gray-50 text-gray-600">
                    <tr>
                      <th className="p-2">Bowler</th>
                      <th className="p-2 text-right">Matches</th>
                      <th className="p-2 text-right">Overs</th>
                      <th className="p-2 text-right">Runs</th>
                      <th className="p-2 text-right">Wickets</th>
                      <th className="p-2 text-right">Average</th>
                      <th className="p-2 text-right">Economy</th>
                      <th className="p-2 text-right">Strike Rate</th>
                      <th className="p-2 text-right">Maidens</th>
                      <th className="p-2 text-right">Best</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((row) => (
                      <tr key={row.playerId} className="border-b hover:bg-gray-50">
                        <td className="p-2">
                          <button
                            onClick={() => openBowlerProfile(row.playerId)}
                            className="flex items-center gap-2 text-blue-700 hover:underline font-medium"
                          >
                            <PlayerAvatar name={row.playerName} imageUrl={row.imageUrl} size={22} />
                            <span>{row.playerName}</span>
                          </button>
                        </td>
                        <td className="p-2 text-right">{row.matches}</td>
                        <td className="p-2 text-right">{row.overs}</td>
                        <td className="p-2 text-right">{row.runsConceded}</td>
                        <td className="p-2 text-right font-semibold">{row.wickets}</td>
                        <td className="p-2 text-right">{fmtVal(row.average)}</td>
                        <td className="p-2 text-right">{fmtVal(row.economy)}</td>
                        <td className="p-2 text-right">{fmtVal(row.strikeRate)}</td>
                        <td className="p-2 text-right">{row.maidens}</td>
                        <td className="p-2 text-right">{row.bestBowling ?? '—'}</td>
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
          <div className="bg-white border border-gray-200 rounded p-3 flex flex-wrap gap-3 items-center">
            <span className="text-xs font-semibold text-gray-500">Quick Select Bowler:</span>
            {bowlerChoices.slice(0, 8).map((b) => (
              <button
                key={b.playerId}
                onClick={() => setSelectedPlayerId(b.playerId)}
                className={`px-2.5 py-1 rounded border text-xs ${
                  selectedPlayerId === b.playerId ? 'bg-blue-50 border-blue-700 font-semibold' : 'border-gray-200 hover:bg-gray-50'
                }`}
              >
                {b.playerName} ({b.wickets})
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
                      {profile.player.bowlingStyle ?? 'Bowling style unavailable in source'} •{' '}
                      {profile.imageAvailable ? 'Verified image' : 'No verified image available'}
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      {profile.datasetScope} (not complete all-time career)
                    </div>
                  </div>
                </div>
                <div className="text-right text-xs">
                  <div className="text-gray-500">Best Figures (O-M-R-W)</div>
                  <div className="text-base font-bold text-blue-700">{profile.careerSummary.bestFigures ?? '—'}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <StatCard label="Matches / Inn" value={`${profile.careerSummary.matches} / ${profile.careerSummary.innings}`} />
                <StatCard label="Overs" value={profile.careerSummary.oversDisplay} />
                <StatCard label="Wickets" value={profile.careerSummary.wickets} />
                <StatCard label="Average" value={fmtVal(profile.careerSummary.average)} />
                <StatCard label="Economy" value={fmtVal(profile.careerSummary.economy)} />
                <StatCard label="Strike Rate" value={fmtVal(profile.careerSummary.strikeRate)} />
                <StatCard label="Maidens" value={profile.careerSummary.maidens} />
                <StatCard label="4W / 5W Hauls" value={`${profile.careerSummary.fourWicketHauls} / ${profile.careerSummary.fiveWicketHauls}`} />
                <StatCard label="Dot Ball %" value={fmtVal(profile.careerSummary.dotBallPct, '%')} />
                <StatCard label="Boundary %" value={fmtVal(profile.advancedSummary.boundaryPctConceded, '%')} />
                <StatCard label="Wides / NB" value={`${profile.careerSummary.wides} / ${profile.careerSummary.noballs}`} />
                <StatCard label="Max / Min Over" value={`${profile.advancedSummary.mostExpensiveOver ?? '—'} / ${profile.advancedSummary.mostEconomicalOver ?? '—'}`} />
              </div>

              <div className="bg-white border border-gray-200 rounded p-3 grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                <div><strong>Singles:</strong> {profile.advancedSummary.singlesConceded}</div>
                <div><strong>2s & 3s:</strong> {profile.advancedSummary.twosAndThreesConceded}</div>
                <div><strong>4s / 6s Conceded:</strong> {profile.advancedSummary.foursConceded} / {profile.advancedSummary.sixesConceded}</div>
                <div><strong>Consecutive Wickets:</strong> {profile.advancedSummary.consecutiveWicketEvents}</div>
                <div><strong>Econ Consistency (SD):</strong> {fmtVal(profile.advancedSummary.economyConsistencyStdDev)}</div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['matches', 'Scorecards & Recent Matches'],
                    ['formats', 'Formats, Seasons & Competitions'],
                    ['phases', 'Phase Analysis'],
                    ['opponents', 'Opponents & Venues'],
                    ['matchups', 'Batter Matchups'],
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
                      <h4 className="text-sm font-semibold mb-2">Recent Bowling Spells (Wickets & Runs)</h4>
                      <div className="h-56">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={[...profile.recentMatches].reverse()}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis dataKey="matchDate" tick={{ fontSize: 10 }} />
                            <YAxis />
                            <Tooltip />
                            <Legend />
                            <Bar dataKey="wickets" fill="#1d4ed8" name="Wickets" />
                            <Bar dataKey="runsConceded" fill="#94a3b8" name="Runs Conceded" />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Match-by-Match Bowling Scorecards</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Date</th>
                          <th className="p-2">Format</th>
                          <th className="p-2">Opponent</th>
                          <th className="p-2">Venue</th>
                          <th className="p-2">Figures (O-M-R-W)</th>
                          <th className="p-2 text-right">Economy</th>
                          <th className="p-2 text-right">WD / NB</th>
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
                            <td className="p-2">{m.venue ?? '—'}</td>
                            <td className="p-2 font-semibold">{m.figures}</td>
                            <td className="p-2 text-right">{m.economy}</td>
                            <td className="p-2 text-right">{m.wides} / {m.noballs}</td>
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
                    <h4 className="text-sm font-semibold mb-2">Format-wise Performance</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Format</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Overs</th>
                          <th className="p-2 text-right">Wkts</th>
                          <th className="p-2 text-right">Avg</th>
                          <th className="p-2 text-right">Econ</th>
                          <th className="p-2 text-right">Best</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profile.byFormat.map((f) => (
                          <tr key={f.format} className="border-b">
                            <td className="p-2 font-medium">{f.format}</td>
                            <td className="p-2 text-right">{f.innings}</td>
                            <td className="p-2 text-right">{f.overs}</td>
                            <td className="p-2 text-right font-semibold">{f.wickets}</td>
                            <td className="p-2 text-right">{fmtVal(f.average)}</td>
                            <td className="p-2 text-right">{fmtVal(f.economy)}</td>
                            <td className="p-2 text-right">{f.bestBowling}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Tournament / Competition Performance</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Competition</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Overs</th>
                          <th className="p-2 text-right">Wkts</th>
                          <th className="p-2 text-right">Econ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profile.byCompetition.map((c) => (
                          <tr key={c.competitionName} className="border-b">
                            <td className="p-2">{c.competitionName}</td>
                            <td className="p-2 text-right">{c.innings}</td>
                            <td className="p-2 text-right">{c.overs}</td>
                            <td className="p-2 text-right font-semibold">{c.wickets}</td>
                            <td className="p-2 text-right">{fmtVal(c.economy)}</td>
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
                          <th className="p-2">Overs Range</th>
                          <th className="p-2 text-right">Overs</th>
                          <th className="p-2 text-right">Runs</th>
                          <th className="p-2 text-right">Wkts</th>
                          <th className="p-2 text-right">Econ</th>
                          <th className="p-2 text-right">Avg</th>
                          <th className="p-2 text-right">SR</th>
                          <th className="p-2 text-right">Dot %</th>
                          <th className="p-2 text-right">Bnd</th>
                        </tr>
                      </thead>
                      <tbody>
                        {phaseAnalysis.phases.map((p) => (
                          <tr key={p.phase} className="border-b">
                            <td className="p-2 font-medium">{p.label}</td>
                            <td className="p-2">{p.overRangeLabel}</td>
                            <td className="p-2 text-right">{p.overs}</td>
                            <td className="p-2 text-right">{p.runsConceded}</td>
                            <td className="p-2 text-right font-semibold">{p.wickets}</td>
                            <td className="p-2 text-right">{fmtVal(p.economy)}</td>
                            <td className="p-2 text-right">{fmtVal(p.average)}</td>
                            <td className="p-2 text-right">{fmtVal(p.strikeRate)}</td>
                            <td className="p-2 text-right">{fmtVal(p.dotBallPct, '%')}</td>
                            <td className="p-2 text-right">{p.boundariesConceded}</td>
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
                    <h4 className="text-sm font-semibold mb-2">Opponent-wise Performance</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Opponent</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Overs</th>
                          <th className="p-2 text-right">Wkts</th>
                          <th className="p-2 text-right">Econ</th>
                          <th className="p-2 text-right">Best</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opponents.map((o) => (
                          <tr key={o.opponentId} className="border-b">
                            <td className="p-2 font-medium">{o.opponentName}</td>
                            <td className="p-2 text-right">{o.innings}</td>
                            <td className="p-2 text-right">{o.overs}</td>
                            <td className="p-2 text-right font-semibold">{o.wickets}</td>
                            <td className="p-2 text-right">{fmtVal(o.economy)}</td>
                            <td className="p-2 text-right">{o.bestBowling}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                    <h4 className="text-sm font-semibold mb-2">Venue-wise Performance</h4>
                    <table className="w-full text-xs text-left">
                      <thead className="border-b bg-gray-50">
                        <tr>
                          <th className="p-2">Venue</th>
                          <th className="p-2 text-right">Inn</th>
                          <th className="p-2 text-right">Overs</th>
                          <th className="p-2 text-right">Wkts</th>
                          <th className="p-2 text-right">Econ</th>
                          <th className="p-2 text-right">Wkt/Inn</th>
                        </tr>
                      </thead>
                      <tbody>
                        {venuesList.map((v) => (
                          <tr key={v.venueId} className="border-b">
                            <td className="p-2">{v.venueName}</td>
                            <td className="p-2 text-right">{v.innings}</td>
                            <td className="p-2 text-right">{v.overs}</td>
                            <td className="p-2 text-right font-semibold">{v.wickets}</td>
                            <td className="p-2 text-right">{fmtVal(v.economy)}</td>
                            <td className="p-2 text-right">{fmtVal(v.wicketsPerInnings)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {profileSection === 'matchups' && (
                <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
                  <h4 className="text-sm font-semibold mb-2">Batter Matchups (Connected to Player vs Player Rules)</h4>
                  <table className="w-full text-xs text-left">
                    <thead className="border-b bg-gray-50">
                      <tr>
                        <th className="p-2">Batter</th>
                        <th className="p-2 text-right">Balls</th>
                        <th className="p-2 text-right">Runs</th>
                        <th className="p-2 text-right">Dismissals</th>
                        <th className="p-2 text-right">Batter SR</th>
                        <th className="p-2 text-right">Dot %</th>
                        <th className="p-2 text-right">4s / 6s</th>
                      </tr>
                    </thead>
                    <tbody>
                      {matchups.map((m) => (
                        <tr key={m.batterId} className="border-b">
                          <td className="p-2 font-medium">
                            {onOpenPvp && selectedPlayerId ? (
                              <button
                                onClick={() => onOpenPvp(m.batterId, selectedPlayerId)}
                                className="text-blue-700 hover:underline"
                              >
                                {m.batterName}
                              </button>
                            ) : (
                              m.batterName
                            )}
                          </td>
                          <td className="p-2 text-right">{m.deliveriesFaced}</td>
                          <td className="p-2 text-right">{m.batterRuns}</td>
                          <td className="p-2 text-right font-semibold">{m.dismissals}</td>
                          <td className="p-2 text-right">{fmtVal(m.strikeRate)}</td>
                          <td className="p-2 text-right">{fmtVal(m.dotBallPct, '%')}</td>
                          <td className="p-2 text-right">{m.fours} / {m.sixes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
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
                ['mostWickets', 'Most Wickets'],
                ['bestEconomy', 'Best Economy'],
                ['bestAverage', 'Best Average'],
                ['bestStrikeRate', 'Best Strike Rate'],
                ['mostMaidens', 'Most Maidens'],
                ['mostFiveWickets', 'Most 5W Hauls'],
                ['bestPowerplay', 'Best Powerplay'],
                ['bestMiddle', 'Best Middle Overs'],
                ['bestDeath', 'Best Death Overs'],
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
                <strong>Qualification Criteria:</strong> Minimum {rankings[rankingCat].qualification.minLegalBalls} legal balls and{' '}
                {rankings[rankingCat].qualification.minInnings} innings.
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b bg-gray-50">
                    <tr>
                      <th className="p-2">#</th>
                      <th className="p-2">Bowler</th>
                      <th className="p-2 text-right">Inn</th>
                      <th className="p-2 text-right">Balls</th>
                      <th className="p-2 text-right">Overs</th>
                      <th className="p-2 text-right">Runs</th>
                      <th className="p-2 text-right">Wkts</th>
                      <th className="p-2 text-right">Avg</th>
                      <th className="p-2 text-right">Econ</th>
                      <th className="p-2 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rankings[rankingCat].items.map((r, i) => (
                      <tr key={r.playerId} className="border-b">
                        <td className="p-2">{i + 1}</td>
                        <td className="p-2">
                          <button onClick={() => openBowlerProfile(r.playerId)} className="text-blue-700 hover:underline font-medium">
                            {r.playerName}
                          </button>
                        </td>
                        <td className="p-2 text-right">{r.innings}</td>
                        <td className="p-2 text-right">{r.legalBalls}</td>
                        <td className="p-2 text-right">{r.overs}</td>
                        <td className="p-2 text-right">{r.runsConceded}</td>
                        <td className="p-2 text-right font-semibold">{r.wickets}</td>
                        <td className="p-2 text-right">{fmtVal(r.average)}</td>
                        <td className="p-2 text-right">{fmtVal(r.economy)}</td>
                        <td className="p-2 text-right">{fmtVal(r.strikeRate)}</td>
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
            <div className="text-xs font-semibold text-gray-500 mb-2">Select 2 to 4 Bowlers to Compare:</div>
            <div className="flex flex-wrap gap-2">
              {bowlerChoices.slice(0, 10).map((b) => {
                const active = compareIds.includes(b.playerId);
                return (
                  <button
                    key={b.playerId}
                    onClick={() => toggleCompareId(b.playerId)}
                    className={`px-2.5 py-1 rounded border text-xs ${
                      active ? 'bg-blue-700 text-white border-blue-700' : 'bg-white border-gray-200 text-gray-700'
                    }`}
                  >
                    {b.playerName} ({b.wickets} wkts)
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
                      {compareData.bowlers.map((b) => (
                        <th key={b.player.id} className="p-2 text-right">
                          {b.player.fullName || b.player.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ['Matches / Innings', (b: CompareResponse['bowlers'][0]) => `${b.basic.matches} / ${b.basic.innings}`],
                      ['Overs (Legal Balls)', (b: CompareResponse['bowlers'][0]) => `${b.basic.oversDisplay} (${b.basic.legalBalls})`],
                      ['Runs Conceded', (b: CompareResponse['bowlers'][0]) => b.basic.runsConceded],
                      ['Wickets', (b: CompareResponse['bowlers'][0]) => b.basic.wickets],
                      ['Bowling Average', (b: CompareResponse['bowlers'][0]) => fmtVal(b.basic.average)],
                      ['Economy', (b: CompareResponse['bowlers'][0]) => fmtVal(b.basic.economy)],
                      ['Strike Rate', (b: CompareResponse['bowlers'][0]) => fmtVal(b.basic.strikeRate)],
                      ['Maidens', (b: CompareResponse['bowlers'][0]) => b.basic.maidens],
                      ['Best Figures', (b: CompareResponse['bowlers'][0]) => b.basic.bestFigures ?? '—'],
                      ['4W / 5W Hauls', (b: CompareResponse['bowlers'][0]) => `${b.basic.fourWicketHauls} / ${b.basic.fiveWicketHauls}`],
                      ['Dot Ball %', (b: CompareResponse['bowlers'][0]) => fmtVal(b.basic.dotBallPct, '%')],
                      ['Boundary % Conceded', (b: CompareResponse['bowlers'][0]) => fmtVal(b.advanced.boundaryPctConceded, '%')],
                    ].map(([label, getter]) => (
                      <tr key={String(label)} className="border-b">
                        <td className="p-2 font-medium">{String(label)}</td>
                        {compareData.bowlers.map((b) => (
                          <td key={b.player.id} className="p-2 text-right">
                            {(getter as (x: CompareResponse['bowlers'][0]) => string | number)(b)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-gray-200 rounded p-4">
                <h4 className="text-sm font-semibold mb-2">Wickets & Economy Comparison</h4>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={compareData.bowlers.map((b) => ({
                        name: b.player.name,
                        wickets: b.basic.wickets,
                        economy: b.basic.economy ?? 0,
                        dotBallPct: b.basic.dotBallPct ?? 0,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="wickets" fill="#1d4ed8" name="Wickets" />
                      <Bar dataKey="economy" fill="#0f766e" name="Economy" />
                      <Bar dataKey="dotBallPct" fill="#64748b" name="Dot Ball %" />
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
                  Phase Breakdown — {profile.player.fullName || profile.player.name} ({format || 'All Formats'})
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
                    <Bar dataKey="economy" fill="#1d4ed8" name="Economy" />
                    <Bar dataKey="wickets" fill="#059669" name="Wickets" />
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
            <h3 className="text-sm font-semibold">AI Bowling Intelligence (Backend Statistics Grounded)</h3>
            <div className="flex flex-wrap gap-2">
              {[
                'Who are the top wicket-taking bowlers in this dataset?',
                'Which bowler has the best economy in T20?',
                'Which bowlers perform best in death overs?',
                'How has this bowler performed in recent matches?',
                'Which bowler has the best record against this opponent?',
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
                placeholder="Ask about bowling leaders, economy, death overs, recent form..."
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
