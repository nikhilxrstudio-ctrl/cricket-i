import React, { useEffect, useRef, useState } from 'react';
import { apiGet, getCachedApi } from '../api/client';
import { LiveEventBanner, LiveEventNotification } from '../components/LiveEventBanner';
import { TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { useMatchWebSocket } from '../hooks/useMatchWebSocket';

interface ProviderStatus {
  provider: string;
  displayName: string;
  configured: boolean;
  authStatus: string;
  baseUrl: string;
  docsUrl: string;
  coverageNotes: string;
  capabilities: {
    liveScores: boolean;
    scorecards: boolean;
    ballByBall: boolean;
  };
  remainingRequests?: number | null;
  hitsLimit?: number | null;
  reason?: string;
}

interface LiveMatchSummary {
  id: number;
  format: string;
  matchStatus?: string | null;
  targetRuns?: number | null;
  currentRunRate: number | null;
  requiredRunRate: number | null;
  isStale: boolean;
  lastSuccessfulSyncAt?: string | null;
  competition?: { name: string } | null;
  venue?: { name: string; city?: string | null } | null;
  team1: { name: string; logoUrl?: string | null };
  team2: { name: string; logoUrl?: string | null };
  currentInnings?: {
    inningsNumber: number;
    totalRuns: number;
    totalWickets: number;
    oversBowled: number;
    battingTeam: { name: string };
  } | null;
}

interface LiveMatchDetail {
  match: LiveMatchSummary;
  currentInnings: LiveMatchSummary['currentInnings'];
  currentRunRate: number | null;
  requiredRunRate: number | null;
  isStale: boolean;
  lastSuccessfulSyncAt?: string | null;
  striker: {
    player: { name: string };
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    isOnStrike: boolean;
  } | null;
  nonStriker: {
    player: { name: string };
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    isOnStrike: boolean;
  } | null;
  activeBowler: {
    player: { name: string };
    overs: number;
    maidens: number;
    runsConceded: number;
    wickets: number;
    economy: number;
  } | null;
  currentOverNumber: number | null;
  currentOverDeliveries: Array<{
    id: string;
    badge: string;
    formattedCommentary: string;
  }>;
}

export function LiveMatchCentrePage() {
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [availableProviders, setAvailableProviders] = useState<ProviderStatus[]>([]);
  const [capabilitiesData, setCapabilitiesData] = useState<any>(null);
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(30);
  const [matches, setMatches] = useState<LiveMatchSummary[]>([]);
  const [activeGroups, setActiveGroups] = useState<{
    live: any[];
    inningsBreak: any[];
    upcoming: any[];
    completedRecent: any[];
  }>({ live: [], inningsBreak: [], upcoming: [], completedRecent: [] });
  const [groupFilter, setGroupFilter] = useState<'live' | 'inningsBreak' | 'upcoming' | 'completedRecent'>('live');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<LiveMatchDetail | null>(null);
  const [detailTab, setDetailTab] = useState<
    'summary' | 'balls' | 'batting' | 'bowling' | 'overs' | 'partnerships' | 'analytics' | 'insights' | 'winprob'
  >('summary');
  const [scorecard, setScorecard] = useState<any[]>([]);
  const [oversData, setOversData] = useState<any[]>([]);
  const [partnershipsData, setPartnershipsData] = useState<any>(null);
  const [analyticsData, setAnalyticsData] = useState<any>(null);
  const [predictionData, setPredictionData] = useState<any>(null);
  const [usageData, setUsageData] = useState<any>(null);
  const [healthData, setHealthData] = useState<any>(null);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const [liveEvent, setLiveEvent] = useState<LiveEventNotification | null>(null);
  const lastLiveKeyRef = useRef<string | null>(null);

  const loadLiveMatches = (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    Promise.all([
      apiGet<{
        providerStatus: ProviderStatus;
        availableProviders?: ProviderStatus[];
        pollIntervalSeconds: number;
        matches: LiveMatchSummary[];
      }>('/live-matches'),
      apiGet<any>('/live-matches/diagnostics'),
      apiGet<any>('/providers/capabilities'),
      apiGet<any>('/live-matches/active').catch(() => null),
      apiGet<any>('/live-matches/providers/usage').catch(() => null),
      apiGet<any>('/live-matches/providers/health').catch(() => null),
    ])
      .then(([res, diag, caps, active, usage, health]) => {
        setProviderStatus(res.providerStatus);
        setAvailableProviders(res.availableProviders ?? []);
        setPollIntervalSec(res.pollIntervalSeconds || 30);
        setMatches(res.matches);
        setDiagnostics(diag);
        setCapabilitiesData(caps);
        if (active?.groups) setActiveGroups(active.groups);
        if (usage) setUsageData(usage);
        if (health) setHealthData(health);
        if (res.matches.length > 0 && !selectedId) {
          setSelectedId(res.matches[0].id);
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    const cLive = getCachedApi<any>('/live-matches');
    if (cLive) {
      setProviderStatus(cLive.providerStatus);
      setAvailableProviders(cLive.availableProviders ?? []);
      setPollIntervalSec(cLive.pollIntervalSeconds || 30);
      setMatches(cLive.matches || []);
      setLoading(false);
      loadLiveMatches(true);
    } else {
      loadLiveMatches(false);
    }
  }, []);

  const { wsConnected } = useMatchWebSocket(selectedId, matches.length > 0, () => {
    loadLiveMatches(true);
    if (selectedId) {
      apiGet<LiveMatchDetail>(`/live-matches/${selectedId}`, undefined, { forceRefresh: true })
        .then(setDetail)
        .catch(() => {});
    }
  });

  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (matches.length === 0) {
      return;
    }
    const refreshLive = () => {
      loadLiveMatches(true);
      if (selectedId) {
        apiGet<LiveMatchDetail>(`/live-matches/${selectedId}`, undefined, { forceRefresh: true })
          .then((det) => {
            setDetail(det);
            const inn = det.currentInnings;
            const key = inn ? `${det.match.id}:${inn.inningsNumber}:${inn.totalRuns}/${inn.totalWickets}:${inn.oversBowled}` : null;
            if (key && lastLiveKeyRef.current && key !== lastLiveKeyRef.current) {
              setLiveEvent({
                key,
                kind: 'SCORE_UPDATE',
                title: `${inn?.battingTeam?.name ?? 'Live'}: ${inn?.totalRuns}/${inn?.totalWickets} (${inn?.oversBowled} ov)`,
                detail: det.match.matchStatus ?? undefined,
              });
            }
            if (key) lastLiveKeyRef.current = key;
          })
          .catch(() => {});
      }
    };
    const es = new EventSource('/api/live-matches/stream');
    es.onmessage = refreshLive;
    pollTimerRef.current = window.setInterval(refreshLive, pollIntervalSec * 1000);

    return () => {
      es.close();
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [matches.length, pollIntervalSec, selectedId]);

  useEffect(() => {
    if (!liveEvent) return;
    const t = window.setTimeout(() => setLiveEvent(null), 3000);
    return () => window.clearTimeout(t);
  }, [liveEvent]);

  useEffect(() => {
    if (!selectedId) return;
    Promise.all([
      apiGet<LiveMatchDetail>(`/live-matches/${selectedId}`),
      apiGet<any[]>(`/live-matches/${selectedId}/scorecard`).catch(() => []),
      apiGet<any[]>(`/live-matches/${selectedId}/overs`).catch(() => []),
      apiGet<any>(`/live-matches/${selectedId}/partnerships`).catch(() => null),
      apiGet<any>(`/live-matches/${selectedId}/analytics`).catch(() => null),
      apiGet<any>(`/live-matches/${selectedId}/prediction`).catch(() => null),
    ])
      .then(([det, sc, ov, part, ana, pred]) => {
        setDetail(det);
        setScorecard(Array.isArray(sc) ? sc : []);
        setOversData(Array.isArray(ov) ? ov : []);
        setPartnershipsData(part);
        setAnalyticsData(ana);
        setPredictionData(pred);
      })
      .catch((e) => setError(e.message));
  }, [selectedId]);

  const testProvider = async () => {
    if (testingConn) return;
    setTestingConn(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/live-matches/providers/test', { method: 'POST' });
      const json = await res.json();
      setSyncMessage(json.message ?? (json.ok ? 'Provider connection OK' : 'Provider test failed'));
      loadLiveMatches(true);
    } catch (e) {
      setSyncMessage(e instanceof Error ? e.message : 'Network error testing provider');
    } finally {
      setTestingConn(false);
    }
  };

  const triggerSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/live-matches/sync', { method: 'POST' });
      const json = await res.json();
      setSyncMessage(json.message ?? `Synced (${json.fixturesReturned ?? 0} fixtures)`);
      loadLiveMatches(true);
    } catch (e) {
      setSyncMessage(e instanceof Error ? e.message : 'Network error during sync');
    } finally {
      setSyncing(false);
    }
  };

  if (loading) return <LoadingState label="Checking Live Match Centre..." />;
  if (error) return <ErrorState message={error} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-xl font-semibold">Live Match Centre</h2>
          <p className="text-xs text-gray-500">
            Active Provider: <strong>{providerStatus?.displayName ?? providerStatus?.provider ?? 'cricketdata'}</strong> •{' '}
            {providerStatus?.configured ? 'Connected' : 'Not Configured'}
            {providerStatus?.remainingRequests !== null && providerStatus?.remainingRequests !== undefined
              ? ` • Remaining Today: ${providerStatus.remainingRequests}/${providerStatus.hitsLimit ?? 100}`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={testProvider}
            disabled={testingConn}
            className="border border-gray-300 bg-white text-gray-800 text-sm px-3 py-1.5 rounded disabled:opacity-50"
          >
            {testingConn ? 'Testing...' : 'Test Connection'}
          </button>
          <button
            onClick={triggerSync}
            disabled={syncing}
            className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded disabled:opacity-50"
          >
            {syncing ? 'Syncing...' : 'Sync Live Provider'}
          </button>
        </div>
      </div>

      {providerStatus && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-2 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <strong>Provider Status:</strong> {providerStatus.displayName} ({providerStatus.authStatus})
            </div>
            <div>
              Capabilities: Live Scores ({providerStatus.capabilities.liveScores ? 'Yes' : 'No'}) • Ball-by-Ball (
              {providerStatus.capabilities.ballByBall ? 'Yes' : 'No'})
            </div>
          </div>
          <div className="text-gray-600">{providerStatus.coverageNotes}</div>
          {diagnostics?.lastSuccessfulUpdateAt && (
            <div className="text-gray-600">
              Last Successful Update: {String(diagnostics.lastSuccessfulUpdateAt).slice(0, 19).replace('T', ' ')}
            </div>
          )}
        </div>
      )}

      {capabilitiesData?.capabilityMatrix && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
          <div className="text-xs font-semibold uppercase text-gray-500">
            System Capabilities ({capabilitiesData.mode})
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {[
              ['Historical Data (Cricsheet / TIGZIG)', capabilitiesData.capabilityMatrix.historicalData],
              ['Scorecards', capabilitiesData.capabilityMatrix.scorecards],
              ['Player Profiles', capabilitiesData.capabilityMatrix.playerInfo],
              ['Live Scores', capabilitiesData.capabilityMatrix.liveScores],
              ['Live Ball-by-Ball', capabilitiesData.capabilityMatrix.liveBallByBall],
            ].map(([label, status]) => (
              <span
                key={label}
                className={`px-2.5 py-1 rounded border font-medium ${
                  status === 'CONNECTED'
                    ? 'bg-green-50 text-green-800 border-green-200'
                    : 'bg-gray-50 text-gray-700 border-gray-200'
                }`}
              >
                {label}: {status}
              </span>
            ))}
          </div>
        </div>
      )}

      {providerStatus && !providerStatus.configured && (
        <div className="p-4 bg-blue-50 border border-blue-200 rounded text-sm text-blue-950 space-y-2">
          <div>
            <strong>HISTORICAL ONLY:</strong> Historical cricket analytics (Cricsheet &amp; TIGZIG, ODC-BY 1.0) are{' '}
            <strong>CONNECTED</strong> with no API key required. Add a free live key to enable real-time live scores:
          </div>
          <div className="text-xs space-y-1">
            <div>
              • <strong>CricketData.org (Free 100 hits/day):</strong> Set{' '}
              <code className="bg-blue-100 px-1 rounded">CRICKETDATA_API_KEY=YOUR_KEY</code> in{' '}
              <code className="bg-blue-100 px-1 rounded">backend/.env</code>.
            </div>
            <div>
              • <strong>SportStatsAPI (Free 100 req/day until Dec 2026):</strong> Set{' '}
              <code className="bg-blue-100 px-1 rounded">CRICKET_DATA_PROVIDER=sportstats</code> +{' '}
              <code className="bg-blue-100 px-1 rounded">SPORTSTATS_API_KEY=YOUR_KEY</code>.
            </div>
          </div>
        </div>
      )}

      {syncMessage && (
        <div className="p-3 bg-gray-100 border border-gray-300 rounded text-xs text-gray-800">{syncMessage}</div>
      )}

      {/* Match Status Group Selector (Live / Innings Break / Upcoming / Recent Completed) */}
      <div className="flex flex-wrap gap-2 border-b pb-2">
        {[
          { key: 'live', label: `Live (${activeGroups.live.length})` },
          { key: 'inningsBreak', label: `Innings Break (${activeGroups.inningsBreak.length})` },
          { key: 'upcoming', label: `Upcoming (${activeGroups.upcoming.length})` },
          { key: 'completedRecent', label: `Recent Completed (${activeGroups.completedRecent.length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setGroupFilter(tab.key as any)}
            className={`px-3 py-1.5 text-xs font-medium rounded ${
              groupFilter === tab.key ? 'bg-blue-700 text-white' : 'bg-white border border-gray-200 text-gray-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {groupFilter === 'live' && matches.length === 0 ? (
        <EmptyState
          message={
            providerStatus?.configured
              ? 'No live matches are currently available.'
              : 'No live data provider is configured. Connect a supported provider to enable live scores.'
          }
        />
      ) : groupFilter !== 'live' && activeGroups[groupFilter].length === 0 ? (
        <EmptyState message={`No matches in ${groupFilter} category right now.`} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(groupFilter === 'live' ? matches : activeGroups[groupFilter]).map((m: any) => (
            <div
              key={m.id}
              onClick={() => setSelectedId(m.id)}
              className={`bg-white border rounded p-4 cursor-pointer ${selectedId === m.id ? 'border-blue-700' : 'border-gray-200'}`}
            >
              <div className="flex justify-between text-xs text-gray-500">
                <span>{m.competition?.name ?? 'Tournament'} • {m.format}</span>
                <span>
                  {groupFilter === 'live'
                    ? m.freshnessStatus ?? (m.isStale ? 'STALE' : m.matchStatus ?? 'LIVE')
                    : String(m.matchDate ?? '').slice(0, 10)}
                </span>
              </div>
              <div className="flex items-center gap-2 font-semibold mt-1">
                <TeamLogo name={m.team1.name} logoUrl={m.team1.logoUrl} size={22} />
                <span>{m.team1.name} vs {m.team2.name}</span>
                <TeamLogo name={m.team2.name} logoUrl={m.team2.logoUrl} size={22} />
              </div>
              {m.currentInnings && (
                <div className="text-sm mt-1">
                  {m.currentInnings.battingTeam.name}: <strong>{m.currentInnings.totalRuns}/{m.currentInnings.totalWickets}</strong> ({m.currentInnings.oversBowled} ov)
                  {m.currentRunRate !== null && ` • CRR ${m.currentRunRate}`}
                  {m.requiredRunRate !== null && ` • RRR ${m.requiredRunRate}`}
                </div>
              )}
              {m.winner && (
                <div className="text-xs text-green-700 mt-1">Winner: {m.winner.name}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {detail && (
        <div className="bg-white border border-gray-300 rounded p-5 space-y-5">
          <div className="flex flex-wrap justify-between items-start gap-2">
            <div>
              <h3 className="text-lg font-semibold">{detail.match.team1.name} vs {detail.match.team2.name}</h3>
              <p className="text-xs text-gray-500">
                {detail.match.venue?.name ?? 'Venue N/A'} • Last update: {detail.lastSuccessfulSyncAt ?? 'Never'}
              </p>
            </div>
            <div className="flex gap-2 items-center">
              {(detail as any).freshnessStatus && (
                <span className="text-xs px-2 py-1 bg-gray-100 text-gray-800 rounded border">
                  Freshness: {(detail as any).freshnessStatus}
                </span>
              )}
              {detail.isStale && (
                <span className="text-xs px-2 py-1 bg-amber-100 text-amber-800 rounded">Stale Data</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 border-b pb-2">
            {[
              ['summary', 'Summary'],
              ['balls', 'Balls / Over'],
              ['batting', 'Batting'],
              ['bowling', 'Bowling'],
              ['overs', 'Overs'],
              ['partnerships', 'Partnerships'],
              ['analytics', 'Analytics'],
              ['insights', 'Insights'],
              ['winprob', 'Win Prob'],
            ].map(([k, label]) => (
              <button
                key={k}
                onClick={() => setDetailTab(k as any)}
                className={`px-2.5 py-1 text-xs rounded ${
                  detailTab === k ? 'bg-blue-700 text-white' : 'bg-gray-100 text-gray-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {detailTab === 'summary' && (
            <div className="space-y-3">
              <LiveEventBanner event={liveEvent} />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="border rounded p-3">
                <div className="text-xs font-semibold text-blue-700 uppercase">Striker *</div>
                {detail.striker ? (
                  <div className="mt-1 text-sm">
                    <div className="font-semibold">{detail.striker.player.name}</div>
                    <div>{detail.striker.runs} ({detail.striker.ballsFaced}) • 4s: {detail.striker.fours} • 6s: {detail.striker.sixes} • SR: {detail.striker.strikeRate}</div>
                  </div>
                ) : <div className="text-xs text-gray-500 mt-1">Unavailable</div>}
              </div>

              <div className="border rounded p-3">
                <div className="text-xs font-semibold text-gray-500 uppercase">Non-Striker</div>
                {detail.nonStriker ? (
                  <div className="mt-1 text-sm">
                    <div className="font-semibold">{detail.nonStriker.player.name}</div>
                    <div>{detail.nonStriker.runs} ({detail.nonStriker.ballsFaced}) • 4s: {detail.nonStriker.fours} • 6s: {detail.nonStriker.sixes} • SR: {detail.nonStriker.strikeRate}</div>
                  </div>
                ) : <div className="text-xs text-gray-500 mt-1">Unavailable</div>}
              </div>

              <div className="border rounded p-3">
                <div className="text-xs font-semibold text-gray-500 uppercase">Current Bowler</div>
                {detail.activeBowler ? (
                  <div className="mt-1 text-sm">
                    <div className="font-semibold">{detail.activeBowler.player.name}</div>
                    <div>{detail.activeBowler.overs}-{detail.activeBowler.maidens}-{detail.activeBowler.runsConceded}-{detail.activeBowler.wickets} (Econ {detail.activeBowler.economy})</div>
                  </div>
                ) : <div className="text-xs text-gray-500 mt-1">Unavailable</div>}
              </div>
              </div>
            </div>
          )}

          {detailTab === 'balls' && (
            detail.currentOverDeliveries.length > 0 ? (
              <div>
                <div className="text-xs font-semibold text-gray-600 mb-2">
                  Current Over ({(detail.currentOverNumber ?? 0) + 1})
                </div>
                <div className="flex flex-wrap gap-2 mb-3">
                  {detail.currentOverDeliveries.map((b) => (
                    <span key={b.id} className="px-2.5 py-1 text-xs font-semibold border rounded bg-gray-50">
                      {b.badge}
                    </span>
                  ))}
                </div>
                <div className="space-y-1 text-xs text-gray-700">
                  {detail.currentOverDeliveries.map((b) => (
                    <div key={b.id} className="border-b py-1">{b.formattedCommentary}</div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-3 bg-gray-50 border rounded text-xs text-gray-600">
                Detailed live ball-by-ball deliveries are unavailable from {providerStatus?.displayName ?? 'the active provider'}.
              </div>
            )
          )}

          {detailTab === 'batting' && (
            <div className="space-y-3 text-xs">
              {scorecard.length === 0 ? (
                <div className="text-gray-500">No batting scorecard available for this match.</div>
              ) : (
                scorecard.map((inn: any) => (
                  <div key={inn.id} className="overflow-x-auto">
                    <div className="font-semibold mb-1">{inn.battingTeam?.name} — {inn.totalRuns}/{inn.totalWickets} ({inn.oversBowled} ov)</div>
                    <table className="w-full text-left border-t">
                      <thead><tr className="border-b text-gray-500"><th className="py-1">Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
                      <tbody>
                        {(inn.battingCards ?? []).map((b: any) => (
                          <tr key={b.id} className="border-b last:border-0">
                            <td className="py-1 font-medium">{b.player?.name}</td>
                            <td>{b.runs}</td><td>{b.ballsFaced}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))
              )}
            </div>
          )}

          {detailTab === 'bowling' && (
            <div className="space-y-3 text-xs">
              {scorecard.length === 0 ? (
                <div className="text-gray-500">No bowling scorecard available for this match.</div>
              ) : (
                scorecard.map((inn: any) => (
                  <div key={inn.id} className="overflow-x-auto">
                    <div className="font-semibold mb-1">{inn.bowlingTeam?.name} Bowling</div>
                    <table className="w-full text-left border-t">
                      <thead><tr className="border-b text-gray-500"><th className="py-1">Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
                      <tbody>
                        {(inn.bowlingCards ?? []).map((bw: any) => (
                          <tr key={bw.id} className="border-b last:border-0">
                            <td className="py-1 font-medium">{bw.player?.name}</td>
                            <td>{bw.overs}</td><td>{bw.maidens}</td><td>{bw.runsConceded}</td><td>{bw.wickets}</td><td>{bw.economy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))
              )}
            </div>
          )}

          {detailTab === 'overs' && (
            <div className="text-xs overflow-x-auto">
              {oversData.length === 0 ? (
                <div className="text-gray-500">No over-by-over records available.</div>
              ) : (
                <table className="w-full text-left">
                  <thead><tr className="border-b text-gray-500"><th className="py-1">Over</th><th>Runs</th><th>Wickets</th><th>Cumulative</th></tr></thead>
                  <tbody>
                    {oversData.slice(0, 20).map((o: any, idx: number) => (
                      <tr key={idx} className="border-b last:border-0">
                        <td className="py-1">{(o.overNumber ?? 0) + 1}</td>
                        <td>{o.runs}</td><td>{o.wickets}</td><td>{o.cumulativeRuns}/{o.cumulativeWickets}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {detailTab === 'partnerships' && (
            <div className="text-xs space-y-2">
              {partnershipsData?.partnerships?.length ? (
                partnershipsData.partnerships.map((p: any) => (
                  <div key={p.wicketNumber} className="flex justify-between border-b py-1">
                    <span>Wkt {p.wicketNumber}: {p.batter1Name} &amp; {p.batter2Name}</span>
                    <span className="font-semibold">{p.runs} ({p.legalBalls}b){p.isUnbroken ? '*' : ` • FOW ${p.fallOfWicketScore} (${p.fallOfWicketOver})`}</span>
                  </div>
                ))
              ) : (
                <div className="text-gray-500">Partnership data unavailable (requires ball-by-ball deliveries).</div>
              )}
            </div>
          )}

          {detailTab === 'analytics' && (
            <div className="text-xs space-y-3">
              {analyticsData?.phases ? (
                <>
                  <div className="flex gap-4">
                    <span>Dot %: <strong>{analyticsData.dotBallPct ?? 'N/A'}</strong></span>
                    <span>Boundary %: <strong>{analyticsData.boundaryPct ?? 'N/A'}</strong></span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {analyticsData.phases.map((ph: any) => (
                      <div key={ph.phase} className="border rounded p-2">
                        <div className="font-semibold">{ph.phase}</div>
                        <div>{ph.runs}/{ph.wickets} ({ph.overs} ov) • RR {ph.runRate ?? '—'}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="text-gray-500">Analytics unavailable.</div>
              )}
            </div>
          )}

          {detailTab === 'insights' && (
            <div className="text-xs space-y-1">
              {analyticsData?.insights?.length ? (
                analyticsData.insights.map((ins: string, idx: number) => (
                  <div key={idx} className="p-2 bg-gray-50 border rounded">{ins}</div>
                ))
              ) : (
                <div className="text-gray-500">No evidence-based insights available yet.</div>
              )}
            </div>
          )}

          {detailTab === 'winprob' && (
            <div className="text-xs space-y-2">
              {predictionData?.liveWinProbability ? (
                <div className="p-3 border rounded bg-gray-50 space-y-1">
                  <div className="font-semibold">{predictionData.liveWinProbability.modelLabel}</div>
                  <div>{predictionData.liveWinProbability.reason}</div>
                  {predictionData.liveWinProbability.available && (
                    <div className="font-semibold text-blue-800">
                      Batting: {predictionData.liveWinProbability.battingTeamWinProb}% • Bowling: {predictionData.liveWinProbability.bowlingTeamWinProb}%
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-gray-500">Live win probability unavailable.</div>
              )}
            </div>
          )}
        </div>
      )}

      {(usageData || healthData) && (
        <div className="bg-white border border-gray-200 rounded p-4 text-xs space-y-2">
          <h3 className="font-semibold uppercase text-gray-500">Provider Health &amp; API Usage</h3>
          <div className="flex flex-wrap gap-4">
            <span>Status: <strong>{healthData?.authStatus ?? providerStatus?.authStatus}</strong></span>
            <span>Freshness: <strong>{healthData?.freshnessDefault ?? 'UNAVAILABLE'}</strong></span>
            <span>Logged Calls Today: <strong>{usageData?.hitsTodayLogged ?? 0}</strong></span>
            <span>Daily Limit: <strong>{usageData?.hitsLimit ?? 100}</strong></span>
            <span>24h Failures: <strong>{healthData?.recentFailures24h ?? 0}</strong></span>
          </div>
        </div>
      )}

      {availableProviders.length > 0 && (
        <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
          <h3 className="text-xs font-semibold uppercase text-gray-500 mb-2">Supported Live Providers</h3>
          <table className="w-full text-xs text-left">
            <thead className="border-b text-gray-500">
              <tr>
                <th className="py-1.5">Provider</th>
                <th className="py-1.5">Status</th>
                <th className="py-1.5">Live Scores</th>
                <th className="py-1.5">Ball-by-Ball</th>
                <th className="py-1.5">Notes</th>
              </tr>
            </thead>
            <tbody>
              {availableProviders.map((p) => (
                <tr key={p.provider} className="border-b last:border-0">
                  <td className="py-1.5 font-medium">{p.displayName}</td>
                  <td className="py-1.5">{p.configured ? 'Configured' : 'Not Configured'}</td>
                  <td className="py-1.5">{p.capabilities.liveScores ? 'Yes' : 'No'}</td>
                  <td className="py-1.5">{p.capabilities.ballByBall ? 'Yes' : 'No'}</td>
                  <td className="py-1.5 text-gray-600">{p.coverageNotes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {diagnostics?.recentSyncs?.length > 0 && (
        <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
          <h3 className="text-xs font-semibold uppercase text-gray-500 mb-2">Live Sync Diagnostics</h3>
          <table className="w-full text-xs text-left">
            <thead className="border-b text-gray-500">
              <tr>
                <th className="py-1.5">Time</th>
                <th className="py-1.5">Endpoint</th>
                <th className="py-1.5">Result</th>
                <th className="py-1.5">Category</th>
                <th className="py-1.5">HTTP</th>
                <th className="py-1.5">Duration</th>
                <th className="py-1.5">Message</th>
              </tr>
            </thead>
            <tbody>
              {diagnostics.recentSyncs.slice(0, 5).map((d: any, idx: number) => (
                <tr key={idx} className="border-b last:border-0">
                  <td className="py-1">{d.requestedAt.slice(0, 19).replace('T', ' ')}</td>
                  <td className="py-1">{d.endpoint}</td>
                  <td className="py-1 font-medium">{d.result}</td>
                  <td className="py-1">{d.errorCategory}</td>
                  <td className="py-1">{d.httpStatus ?? '—'}</td>
                  <td className="py-1">{d.durationMs}ms</td>
                  <td className="py-1 text-gray-600">{d.errorMessage ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
