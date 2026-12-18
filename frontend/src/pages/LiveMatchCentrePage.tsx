import React, { useEffect, useRef, useState } from 'react';
import { apiGet, getCachedApi } from '../api/client';
import { TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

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
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<LiveMatchDetail | null>(null);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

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
    ])
      .then(([res, diag, caps]) => {
        setProviderStatus(res.providerStatus);
        setAvailableProviders(res.availableProviders ?? []);
        setPollIntervalSec(res.pollIntervalSeconds || 30);
        setMatches(res.matches);
        setDiagnostics(diag);
        setCapabilitiesData(caps);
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

  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (!providerStatus?.configured || matches.length === 0) {
      return;
    }
    pollTimerRef.current = window.setInterval(() => {
      loadLiveMatches(true);
      if (selectedId) {
        apiGet<LiveMatchDetail>(`/live-matches/${selectedId}`).then(setDetail).catch(() => {});
      }
    }, pollIntervalSec * 1000);

    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [providerStatus?.configured, matches.length, pollIntervalSec, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    apiGet<LiveMatchDetail>(`/live-matches/${selectedId}`)
      .then(setDetail)
      .catch((e) => setError(e.message));
  }, [selectedId]);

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
        <button
          onClick={triggerSync}
          disabled={syncing}
          className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded disabled:opacity-50"
        >
          {syncing ? 'Syncing...' : 'Sync Live Provider'}
        </button>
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

      {matches.length === 0 ? (
        <EmptyState
          message={
            providerStatus?.configured
              ? 'No live matches are currently available.'
              : 'No live data provider is configured. Connect a supported provider to enable live scores.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {matches.map((m) => (
            <div
              key={m.id}
              onClick={() => setSelectedId(m.id)}
              className={`bg-white border rounded p-4 cursor-pointer ${selectedId === m.id ? 'border-blue-700' : 'border-gray-200'}`}
            >
              <div className="flex justify-between text-xs text-gray-500">
                <span>{m.competition?.name ?? 'Tournament'} • {m.format}</span>
                <span>{m.isStale ? 'STALE DATA' : m.matchStatus ?? 'LIVE'}</span>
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
            </div>
          ))}
        </div>
      )}

      {detail && (
        <div className="bg-white border border-gray-300 rounded p-5 space-y-5">
          <div className="flex justify-between items-start">
            <div>
              <h3 className="text-lg font-semibold">{detail.match.team1.name} vs {detail.match.team2.name}</h3>
              <p className="text-xs text-gray-500">
                {detail.match.venue?.name ?? 'Venue N/A'} • Last update: {detail.lastSuccessfulSyncAt ?? 'Never'}
              </p>
            </div>
            {detail.isStale && (
              <span className="text-xs px-2 py-1 bg-amber-100 text-amber-800 rounded">Stale Data</span>
            )}
          </div>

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

          {detail.currentOverDeliveries.length > 0 ? (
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
          )}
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
