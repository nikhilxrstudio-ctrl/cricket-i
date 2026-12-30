import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api/client';

interface FormEntry {
  matchId: number;
  date: string;
  outcome: string;
}

interface UpcomingItem {
  match: {
    id: number;
    externalMatchId: string;
    source: { code: string; name: string } | null;
    format: string;
    matchDate: string;
    startDatetime: string | null;
    lifecycleStatus: string;
    competition: { id: number; name: string; format: string } | null;
    season: { id: number; name: string } | null;
    venue: {
      id: number;
      name: string;
      city: string | null;
      country: string | null;
      coordinateVerified: boolean;
      timezone: string | null;
    } | null;
  };
  teams: {
    team1: { id: number; name: string; shortName: string | null; formatRecentForm: FormEntry[]; historicalSquadPlayers: number };
    team2: { id: number; name: string; shortName: string | null; formatRecentForm: FormEntry[]; historicalSquadPlayers: number };
  };
  playingXi: {
    status: string;
    isConfirmed: boolean;
    historicalLineupRows: number;
    note: string;
  };
  news: {
    linkedCount: number;
  };
  weather: {
    status: string;
    in16dHorizon: boolean;
    ageHours: number | null;
    commercialPermission: string;
    snapshot: {
      temperatureC: number | null;
      precipProbPct: number | null;
      relativeHumidityPct: number | null;
      sourceName: string;
      retrievedAt: string;
    } | null;
  };
  venueHistoricalContext: {
    format: string;
    finalizedMatchesBeforeDate: number;
    avgInnings1Runs: number | null;
    avgInnings2Runs: number | null;
    physicalPitchReportAvailable: boolean;
  };
  intelligenceSummary: {
    completenessScorePct: number;
    predictionsCount: number;
    gaps: string[];
  };
}

function outcomeBadge(o: string) {
  if (o === 'W') return 'bg-emerald-100 text-emerald-800';
  if (o === 'L') return 'bg-rose-100 text-rose-800';
  return 'bg-slate-100 text-slate-700';
}

function weatherBadge(status: string) {
  if (status === 'FRESH') return 'bg-teal-100 text-teal-800 border-teal-200';
  if (status === 'STALE') return 'bg-amber-100 text-amber-800 border-amber-200';
  if (status === 'MISSING_ELIGIBLE') return 'bg-rose-100 text-rose-800 border-rose-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export function UpcomingMatchIntelligencePanel() {
  const [items, setItems] = useState<UpcomingItem[]>([]);
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<{ capturedAt: string; count: number; items: UpcomingItem[] }>(
        '/cricket-intelligence/upcoming-matches',
        { limit: 25 },
        { forceRefresh: true },
      );
      setItems(res.items || []);
      setCapturedAt(res.capturedAt || null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load upcoming match intelligence');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleWeatherRefresh = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      const res = await apiPost<{ summary?: { checked?: number; synced?: number; failed?: number } }>(
        '/cricket-intelligence/jobs/run-weather-refresh',
        {},
      );
      const s = res.summary;
      setNotice(
        `Weather refresh complete: checked=${s?.checked ?? 0}, synced=${s?.synced ?? 0}, failed=${s?.failed ?? 0} (Open-Meteo Free, NON_COMMERCIAL).`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Weather refresh failed');
    } finally {
      setRefreshing(false);
    }
  };

  const freshCount = items.filter((i) => i.weather.status === 'FRESH').length;
  const confirmedXiCount = items.filter((i) => i.playingXi.isConfirmed).length;
  const avgCompleteness = items.length
    ? Math.round(items.reduce((acc, i) => acc + i.intelligenceSummary.completenessScorePct, 0) / items.length)
    : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border rounded-lg p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Unified Upcoming Match Intelligence</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live database view excluding past-dated scheduled fixtures. Format-isolated historical form &amp; honest lineup/weather states.
            {capturedAt ? ` Updated: ${new Date(capturedAt).toLocaleString()}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={load}
            disabled={loading || refreshing}
            className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50 disabled:opacity-50"
          >
            Reload
          </button>
          <button
            onClick={handleWeatherRefresh}
            disabled={refreshing}
            className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded hover:bg-teal-800 disabled:opacity-50"
          >
            {refreshing ? 'Refreshing Forecasts…' : 'Refresh 16d Forecasts'}
          </button>
        </div>
      </div>

      {notice && <div className="text-xs px-3 py-2 rounded border border-teal-200 bg-teal-50 text-teal-900">{notice}</div>}
      {error && <div className="text-xs px-3 py-2 rounded border border-rose-200 bg-rose-50 text-rose-800">{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Upcoming Matches Loaded</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">{items.length}</div>
        </div>
        <div className="bg-teal-50/70 border border-teal-200 rounded-lg p-3">
          <div className="text-teal-700">Fresh Forecasts (&le;24h)</div>
          <div className="text-lg font-semibold text-teal-900 mt-0.5">{freshCount} / {items.length}</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Confirmed Playing XI</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">{confirmedXiCount} / {items.length}</div>
          <div className="text-[11px] text-slate-400">Never inferred</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Avg Completeness</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">{avgCompleteness}%</div>
        </div>
      </div>

      <div className="bg-white border rounded-lg overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="px-3 py-2">Match</th>
              <th className="px-3 py-2">Recent Form (Same Format)</th>
              <th className="px-3 py-2">Playing XI</th>
              <th className="px-3 py-2">Weather Forecast</th>
              <th className="px-3 py-2">Venue Avg (1st / 2nd)</th>
              <th className="px-3 py-2">News</th>
              <th className="px-3 py-2">Completeness</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">Loading upcoming match intelligence…</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">No future scheduled matches found.</td>
              </tr>
            ) : (
              items.map((it) => (
                <tr key={it.match.id} className="hover:bg-slate-50/60 align-top">
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-slate-900">
                      {it.teams.team1.name} vs {it.teams.team2.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      #{it.match.id} · {it.match.matchDate} · {it.match.format} · {it.match.competition?.name ?? 'Unmapped'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {it.match.venue?.name ?? 'Venue TBD'} · Source: {it.match.source?.code ?? 'unknown'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 space-y-1">
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-slate-500 w-10 truncate">{it.teams.team1.shortName || 'T1'}</span>
                      {it.teams.team1.formatRecentForm.length ? (
                        it.teams.team1.formatRecentForm.map((f) => (
                          <span key={f.matchId} className={`px-1 py-0.5 rounded text-[10px] font-medium ${outcomeBadge(f.outcome)}`}>
                            {f.outcome}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-400">No history</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-slate-500 w-10 truncate">{it.teams.team2.shortName || 'T2'}</span>
                      {it.teams.team2.formatRecentForm.length ? (
                        it.teams.team2.formatRecentForm.map((f) => (
                          <span key={f.matchId} className={`px-1 py-0.5 rounded text-[10px] font-medium ${outcomeBadge(f.outcome)}`}>
                            {f.outcome}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-400">No history</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="inline-block px-2 py-0.5 rounded border text-[11px] font-medium bg-slate-100 text-slate-700 border-slate-200">
                      {it.playingXi.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-medium ${weatherBadge(it.weather.status)}`}>
                      {it.weather.status}
                    </span>
                    {it.weather.snapshot && (
                      <div className="text-[11px] text-slate-600 mt-1">
                        {it.weather.snapshot.temperatureC ?? '—'}°C · {it.weather.snapshot.precipProbPct ?? '—'}% rain
                        {it.weather.ageHours !== null ? ` · ${it.weather.ageHours}h old` : ''}
                      </div>
                    )}
                    <div className="text-[10px] text-amber-700 mt-0.5">{it.weather.commercialPermission}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">
                    {it.venueHistoricalContext.avgInnings1Runs ?? '—'} / {it.venueHistoricalContext.avgInnings2Runs ?? '—'}
                    <div className="text-[10px] text-slate-400">
                      n={it.venueHistoricalContext.finalizedMatchesBeforeDate} ({it.venueHistoricalContext.format})
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">{it.news.linkedCount}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900">{it.intelligenceSummary.completenessScorePct}%</div>
                    {it.intelligenceSummary.gaps.length > 0 && (
                      <div className="text-[10px] text-slate-400 max-w-[180px] truncate" title={it.intelligenceSummary.gaps.join(', ')}>
                        {it.intelligenceSummary.gaps.join(', ')}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
