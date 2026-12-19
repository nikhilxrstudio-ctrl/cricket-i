import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, getCachedApi } from '../api/client';
import { TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

interface OverviewResponse {
  totals: {
    matches: number;
    teams: number;
    players: number;
    venues: number;
    deliveries: number;
  };
  matchesByFormat: { format: string; count: number }[];
  liveMatches?: Array<{
    id: number;
    format: string;
    matchStatus?: string | null;
    targetRuns?: number | null;
    currentRunRate?: number | null;
    requiredRunRate?: number | null;
    lastSuccessfulSyncAt?: string | null;
    team1: { name: string; logoUrl?: string | null };
    team2: { name: string; logoUrl?: string | null };
    competition?: { name: string } | null;
    venue?: { name: string } | null;
    currentInnings?: { totalRuns: number; totalWickets: number; oversBowled: number } | null;
  }>;
  upcomingMatches?: Array<{
    id: number;
    matchDate: string;
    startDatetime?: string | null;
    format: string;
    team1: { name: string; logoUrl?: string | null };
    team2: { name: string; logoUrl?: string | null };
    competition?: { name: string } | null;
    venue?: { name: string } | null;
    source?: { name: string } | null;
  }>;
  upcomingTotal?: number;
  providerStatus?: {
    liveConfigured: boolean;
    upcomingConfigured: boolean;
    activeLiveProvider: string;
  };
  dataFreshness?: {
    liveLastUpdated: string | null;
    fixturesLastUpdated: string | null;
    summaryUpdatedAt?: string | null;
  };
  _timing?: {
    totalMs: number;
    fastDbMs: number;
    snapshotHit: boolean;
  };
  featuredMatch?: {
    id: number;
    matchDate: string;
    format: string;
    team1: { name: string; logoUrl?: string | null };
    team2: { name: string; logoUrl?: string | null };
    competition?: { name: string } | null;
    venue?: { name: string; city?: string | null } | null;
    winner?: { name: string } | null;
  } | null;
  topVenuesByMatches?: Array<{ id: number; name: string; city?: string | null; matches: number }>;
  highestScoringVenuesByFormat?: {
    T20?: Array<{ id: number; name: string; city?: string | null; matches: number; avg_score: number }>;
    ODI?: Array<{ id: number; name: string; city?: string | null; matches: number; avg_score: number }>;
  };
  pvpHighlights?: {
    topMatchupRuns?: Array<{ batter_id: number; batter_name: string; bowler_id: number; bowler_name: string; runs: number; balls: number; dismissals: number }>;
    topMatchupDismissals?: Array<{ batter_id: number; batter_name: string; bowler_id: number; bowler_name: string; runs: number; balls: number; dismissals: number }>;
  };
  recentMatches: Array<{
    id: number;
    matchDate: string;
    format: string;
    competition?: { name: string } | null;
    team1: { name: string };
    team2: { name: string };
    winner?: { name: string } | null;
    venue?: { id?: number; name: string; city?: string | null } | null;
  }>;
  highestTeamScores: Array<{
    id: number;
    totalRuns: number;
    totalWickets: number;
    oversBowled: number;
    battingTeam: { name: string };
    bowlingTeam: { name: string };
    match: { matchDate: string; format: string };
  }>;
  highestIndividualScores: Array<{
    id: number;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    player: { name: string };
    match: { matchDate: string; format: string };
  }>;
  topRunScorers: Array<{ playerId: number; playerName: string; innings: number; runs: number; ballsFaced: number }>;
  topWicketTakers: Array<{ playerId: number; playerName: string; innings: number; wickets: number; runsConceded: number }>;
}

export function OverviewPage({
  onSelectMatch,
  onSelectVenue,
  onSelectPvp,
}: {
  onSelectMatch: (id: number) => void;
  onSelectVenue?: (id: number) => void;
  onSelectPvp?: (batterId?: number, bowlerId?: number) => void;
}) {
  const cachedOverview = getCachedApi<OverviewResponse>('/dashboard/overview');
  const [data, setData] = useState<OverviewResponse | null>(cachedOverview);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!cachedOverview);

  const loadOverview = (forceRefresh = false) => {
    if (!data) setLoading(true);
    setError(null);
    apiGet<OverviewResponse>('/dashboard/overview', undefined, { timeoutMs: 15_000, forceRefresh })
      .then(setData)
      .catch((e) => {
        if (!data) setError(e.message);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadOverview(false);
    const timer = setInterval(() => loadOverview(true), 60_000);
    const baseUrl = import.meta.env.VITE_API_BASE_URL || '';
    const wsUrl = baseUrl ? `${baseUrl.replace(/\/api\/?$/, '')}/live` : '/live';
    const socket = io(wsUrl, { transports: ['websocket', 'polling'], reconnection: true });
    socket.on('live:global_update', () => loadOverview(true));
    return () => {
      clearInterval(timer);
      socket.disconnect();
    };
  }, []);

  if (loading && !data) return <LoadingState label="Loading dashboard overview..." />;
  if (error && !data) {
    return (
      <div className="space-y-3">
        <ErrorState message={error} />
        <button
          onClick={() => loadOverview(true)}
          className="px-4 py-1.5 rounded bg-blue-700 text-white text-xs font-medium"
        >
          Retry Overview
        </button>
      </div>
    );
  }
  if (!data) return null;

  const formatIST = (iso?: string | null) => {
    if (!iso) return 'Time TBA';
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso)) + ' IST';
  };

  const formatCountdown = (iso?: string | null) => {
    if (!iso) return '';
    const diffMs = new Date(iso).getTime() - Date.now();
    if (diffMs <= 0) return 'Starting soon';
    const hrs = Math.floor(diffMs / 3600000);
    const days = Math.floor(hrs / 24);
    if (days > 0) return `in ${days}d ${hrs % 24}h`;
    const mins = Math.floor((diffMs % 3600000) / 60000);
    return `in ${hrs}h ${mins}m`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Database Overview</h2>
        <div className="flex items-center gap-3 text-xs text-gray-500">
          {data.dataFreshness?.summaryUpdatedAt && (
            <span>Summary updated: {String(data.dataFreshness.summaryUpdatedAt).slice(0, 16).replace('T', ' ')}</span>
          )}
          <button
            onClick={() => loadOverview(true)}
            className="px-2.5 py-1 rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
          >
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <StatCard label="Total Matches" value={data.totals.matches.toLocaleString()} />
        <StatCard label="Total Teams" value={data.totals.teams.toLocaleString()} />
        <StatCard label="Total Players" value={data.totals.players.toLocaleString()} />
        <StatCard label="Total Venues" value={data.totals.venues.toLocaleString()} />
        <StatCard label="Total Deliveries" value={data.totals.deliveries.toLocaleString()} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-gray-200 rounded p-4">
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-sm font-semibold">Live Now</h3>
            <span className="text-[11px] text-gray-500">{data.providerStatus?.activeLiveProvider ?? 'Live Provider'}</span>
          </div>
          {!data.liveMatches || data.liveMatches.length === 0 ? (
            <EmptyState
              message={
                data.providerStatus?.liveConfigured
                  ? 'No live matches are currently available.'
                  : 'Live match data is unavailable. Configure a supported live provider.'
              }
            />
          ) : (
            <div className="space-y-2 text-xs">
              {data.liveMatches.map((m) => (
                <div key={m.id} onClick={() => onSelectMatch(m.id)} className="border rounded p-2.5 cursor-pointer hover:border-blue-600 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <TeamLogo name={m.team1.name} logoUrl={m.team1.logoUrl} size={20} />
                      <span className="font-medium">{m.team1.name} vs {m.team2.name}</span>
                      <TeamLogo name={m.team2.name} logoUrl={m.team2.logoUrl} size={20} />
                    </div>
                    <span className="text-[11px] bg-red-50 text-red-700 border border-red-200 px-1.5 py-0.5 rounded font-semibold">
                      LIVE
                    </span>
                  </div>
                  <div className="text-[11px] text-gray-800 font-medium">{m.matchStatus ?? 'In Progress'}</div>
                  {m.currentInnings && (
                    <div className="font-semibold text-gray-900">
                      {m.currentInnings.totalRuns}/{m.currentInnings.totalWickets} ({m.currentInnings.oversBowled} ov)
                      {m.targetRuns ? ` • Target ${m.targetRuns}` : ''}
                      {m.currentRunRate ? ` • CRR ${m.currentRunRate}` : ''}
                      {m.requiredRunRate ? ` • RRR ${m.requiredRunRate}` : ''}
                    </div>
                  )}
                  <div className="text-[11px] text-gray-500 flex justify-between gap-2">
                    <span>{m.competition?.name ?? m.format} • {m.venue?.name ?? 'Venue N/A'}</span>
                    {m.lastSuccessfulSyncAt && (
                      <span>Updated {new Date(m.lastSuccessfulSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-gray-200 rounded p-4">
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-sm font-semibold">Upcoming Matches</h3>
            <span className="text-[11px] text-gray-500">Asia/Kolkata (IST)</span>
          </div>
          {!data.upcomingMatches || data.upcomingMatches.length === 0 ? (
            <EmptyState message="No upcoming fixture source is currently connected." />
          ) : (
            <div className="space-y-2 text-xs">
              {data.upcomingMatches.map((m) => (
                <div key={m.id} onClick={() => onSelectMatch(m.id)} className="border rounded p-2.5 cursor-pointer hover:border-blue-600 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <TeamLogo name={m.team1.name} logoUrl={m.team1.logoUrl} size={20} />
                      <span className="font-medium">{m.team1.name} vs {m.team2.name}</span>
                      <TeamLogo name={m.team2.name} logoUrl={m.team2.logoUrl} size={20} />
                    </div>
                    <span className="text-[11px] text-blue-700">{formatCountdown(m.startDatetime ?? m.matchDate)}</span>
                  </div>
                  <div className="text-gray-600">{formatIST(m.startDatetime ?? m.matchDate)} • {m.format}</div>
                  <div className="text-[11px] text-gray-500">{m.competition?.name ?? 'Fixture'} • {m.venue?.name ?? 'Venue TBA'}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-gray-200 rounded p-4">
          <h3 className="text-sm font-semibold mb-2">Featured Completed Match</h3>
          {!data.featuredMatch ? (
            <EmptyState message="No featured match available." />
          ) : (
            <div onClick={() => onSelectMatch(data.featuredMatch!.id)} className="space-y-2 text-sm cursor-pointer hover:text-blue-700">
              <div className="flex items-center gap-2">
                <TeamLogo name={data.featuredMatch.team1.name} logoUrl={data.featuredMatch.team1.logoUrl} size={24} />
                <span className="font-semibold">{data.featuredMatch.team1.name} vs {data.featuredMatch.team2.name}</span>
                <TeamLogo name={data.featuredMatch.team2.name} logoUrl={data.featuredMatch.team2.logoUrl} size={24} />
              </div>
              <div className="text-xs text-gray-500">
                {data.featuredMatch.matchDate.slice(0, 10)} • {data.featuredMatch.format} • {data.featuredMatch.competition?.name ?? 'N/A'}
              </div>
              {data.featuredMatch.winner && (
                <div className="text-xs text-gray-700">Winner: <strong>{data.featuredMatch.winner.name}</strong></div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-gray-200 rounded p-4">
          <h3 className="text-sm font-semibold mb-3">Matches by Format</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.matchesByFormat}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="format" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="count" fill="#1d4ed8" name="Matches" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded p-4">
          <h3 className="text-sm font-semibold mb-3">Top Run Scorers</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.topRunScorers.slice(0, 8)} layout="vertical" margin={{ left: 40 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" />
                <YAxis type="category" dataKey="playerName" width={110} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="runs" fill="#0f766e" name="Runs" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
          <h3 className="text-sm font-semibold mb-3">Top Wicket Takers</h3>
          <table className="w-full text-sm text-left">
            <thead className="border-b text-xs text-gray-500">
              <tr>
                <th className="py-2">Player</th>
                <th className="py-2">Innings</th>
                <th className="py-2">Wickets</th>
                <th className="py-2">Runs</th>
              </tr>
            </thead>
            <tbody>
              {data.topWicketTakers.map((w) => (
                <tr key={w.playerId} className="border-b last:border-0">
                  <td className="py-1.5 font-medium">{w.playerName}</td>
                  <td className="py-1.5">{w.innings}</td>
                  <td className="py-1.5">{w.wickets}</td>
                  <td className="py-1.5">{w.runsConceded}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
          <h3 className="text-sm font-semibold mb-3">Highest Team Scores</h3>
          <table className="w-full text-sm text-left">
            <thead className="border-b text-xs text-gray-500">
              <tr>
                <th className="py-2">Team</th>
                <th className="py-2">Against</th>
                <th className="py-2">Score</th>
                <th className="py-2">Format</th>
              </tr>
            </thead>
            <tbody>
              {data.highestTeamScores.map((s) => (
                <tr key={s.id} className="border-b last:border-0">
                  <td className="py-1.5 font-medium">{s.battingTeam.name}</td>
                  <td className="py-1.5">{s.bowlingTeam.name}</td>
                  <td className="py-1.5">{s.totalRuns}/{s.totalWickets} ({s.oversBowled})</td>
                  <td className="py-1.5">{s.match.format}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {(data.topVenuesByMatches?.length || data.highestScoringVenuesByFormat?.T20?.length) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-gray-200 rounded p-4">
            <h3 className="text-sm font-semibold mb-3">Top Venues by Match Count</h3>
            <div className="space-y-2 text-sm">
              {(data.topVenuesByMatches || []).map((v) => (
                <div
                  key={v.id}
                  onClick={() => onSelectVenue?.(v.id)}
                  className="flex items-center justify-between border-b last:border-0 pb-1.5 cursor-pointer hover:text-blue-700"
                >
                  <span className="truncate font-medium">{v.name}</span>
                  <span className="text-xs bg-gray-100 px-2 py-0.5 rounded font-semibold">{v.matches} matches</span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white border border-gray-200 rounded p-4">
            <h3 className="text-sm font-semibold mb-3">Highest Avg Scoring T20 Venues (min 5 matches)</h3>
            <div className="space-y-2 text-sm">
              {(data.highestScoringVenuesByFormat?.T20 || []).map((v) => (
                <div
                  key={v.id}
                  onClick={() => onSelectVenue?.(v.id)}
                  className="flex items-center justify-between border-b last:border-0 pb-1.5 cursor-pointer hover:text-blue-700"
                >
                  <span className="truncate font-medium">{v.name}</span>
                  <span className="text-xs bg-blue-50 text-blue-800 px-2 py-0.5 rounded font-semibold">
                    Avg {v.avg_score} ({v.matches}M)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {(data.pvpHighlights?.topMatchupRuns?.length || data.pvpHighlights?.topMatchupDismissals?.length) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-gray-200 rounded p-4">
            <h3 className="text-sm font-semibold mb-3">Player vs Player: Most Runs in Matchups</h3>
            <div className="space-y-2 text-sm">
              {(data.pvpHighlights?.topMatchupRuns || []).map((m) => (
                <div
                  key={`${m.batter_id}-${m.bowler_id}`}
                  onClick={() => onSelectPvp?.(m.batter_id, m.bowler_id)}
                  className="flex items-center justify-between border-b last:border-0 pb-1.5 cursor-pointer hover:text-blue-700"
                >
                  <span className="truncate font-medium">{m.batter_name} vs {m.bowler_name}</span>
                  <span className="text-xs bg-blue-50 text-blue-800 px-2 py-0.5 rounded font-semibold">
                    {m.runs} runs ({m.balls}b, {m.dismissals}W)
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white border border-gray-200 rounded p-4">
            <h3 className="text-sm font-semibold mb-3">Player vs Player: Most Frequent Dismissals</h3>
            <div className="space-y-2 text-sm">
              {(data.pvpHighlights?.topMatchupDismissals || []).map((m) => (
                <div
                  key={`${m.batter_id}-${m.bowler_id}`}
                  onClick={() => onSelectPvp?.(m.batter_id, m.bowler_id)}
                  className="flex items-center justify-between border-b last:border-0 pb-1.5 cursor-pointer hover:text-blue-700"
                >
                  <span className="truncate font-medium">{m.batter_name} vs {m.bowler_name}</span>
                  <span className="text-xs bg-red-50 text-red-800 px-2 py-0.5 rounded font-semibold">
                    {m.dismissals} dismissals ({m.runs} runs, {m.balls}b)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
        <h3 className="text-sm font-semibold mb-3">Recent Matches</h3>
        <table className="w-full text-sm text-left">
          <thead className="border-b text-xs text-gray-500">
            <tr>
              <th className="py-2">Date</th>
              <th className="py-2">Format</th>
              <th className="py-2">Match</th>
              <th className="py-2">Competition</th>
              <th className="py-2">Venue</th>
              <th className="py-2">Winner</th>
            </tr>
          </thead>
          <tbody>
            {data.recentMatches.map((m) => (
              <tr key={m.id} onClick={() => onSelectMatch(m.id)} className="border-b last:border-0 cursor-pointer hover:bg-blue-50">
                <td className="py-1.5">{m.matchDate.slice(0, 10)}</td>
                <td className="py-1.5">{m.format}</td>
                <td className="py-1.5 font-medium text-blue-700">{m.team1.name} vs {m.team2.name}</td>
                <td className="py-1.5">{m.competition?.name ?? '—'}</td>
                <td className="py-1.5">{m.venue?.name ?? '—'}</td>
                <td className="py-1.5">{m.winner?.name ?? 'No Result / Draw'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
