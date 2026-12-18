import { useEffect, useState } from 'react';
import { apiGet, apiPost, getCachedApi } from '../api/client';
import { TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { T20LiveCenterPage } from './T20LiveCenterPage';

type T20Tab = 'live' | 'upcoming' | 'recent' | 'completed' | 'all';
type T20Category = 'all' | 't20i' | 'ipl' | 'bbl' | 'psl' | 'cpl' | 'other';

const TABS: Array<{ key: T20Tab; label: string }> = [
  { key: 'live', label: 'Live' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'recent', label: 'Recent' },
  { key: 'completed', label: 'Completed' },
  { key: 'all', label: 'All Matches' },
];

const CATEGORIES: Array<{ key: T20Category; label: string }> = [
  { key: 'all', label: 'All T20' },
  { key: 't20i', label: 'T20I' },
  { key: 'ipl', label: 'IPL' },
  { key: 'bbl', label: 'BBL' },
  { key: 'psl', label: 'PSL' },
  { key: 'cpl', label: 'CPL' },
  { key: 'other', label: 'Domestic / Other' },
];

export function T20Page() {
  const [selectedMatchId, setSelectedMatchId] = useState<number | null>(null);
  const [tab, setTab] = useState<T20Tab>('all');
  const [category, setCategory] = useState<T20Category>('all');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);

  const initialMatchParams = { tab, category, search: appliedSearch || undefined, page, limit: 18 };
  const cachedSummary = getCachedApi<any>('/t20/summary');
  const cachedMatches = getCachedApi<any>('/t20/matches', initialMatchParams);

  const [summary, setSummary] = useState<any>(cachedSummary);
  const [matches, setMatches] = useState<any[]>(cachedMatches?.data || []);
  const [meta, setMeta] = useState<{ total: number; totalPages: number }>(cachedMatches?.meta || { total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(!cachedMatches);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loadSummaryAndMatches = () => {
    apiGet<any>('/t20/summary').then(setSummary).catch(() => {});
  };

  useEffect(() => {
    loadSummaryAndMatches();
  }, [refreshTick]);

  // Real-time SSE updates from backend whenever live provider syncs (no page refresh needed)
  useEffect(() => {
    const es = new EventSource('/api/live-matches/stream');
    es.onmessage = () => {
      setRefreshTick((t) => t + 1);
    };
    return () => es.close();
  }, []);

  const handleSyncLive = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await apiPost<any>('/live-matches/sync', {});
      setSyncMsg(res?.message || (res?.ok ? 'Live sync completed.' : 'Live provider not configured in backend/.env.'));
      loadSummaryAndMatches();
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : 'Live sync failed');
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    const params = {
      tab,
      category,
      search: appliedSearch || undefined,
      page,
      limit: 18,
    };
    const cached = getCachedApi<any>('/t20/matches', params);
    if (cached) {
      setMatches(cached.data || []);
      setMeta(cached.meta || { total: 0, totalPages: 1 });
      setLoading(false);
    } else if (matches.length === 0) {
      setLoading(true);
    }
    setError(null);
    apiGet<any>('/t20/matches', params)
      .then((res) => {
        setMatches(res.data || []);
        setMeta(res.meta || { total: 0, totalPages: 1 });
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [tab, category, appliedSearch, page, refreshTick]);

  if (selectedMatchId !== null) {
    return <T20LiveCenterPage matchId={selectedMatchId} onBack={() => setSelectedMatchId(null)} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">T20 Cricket &amp; Live Match Center</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            T20I, IPL, BBL, PSL, CPL &amp; domestic T20 matches with ball-by-ball commentary and AI predictions.
          </p>
        </div>
        {summary?.counts && (
          <div className="text-xs bg-slate-100 border border-slate-200 rounded px-3 py-1.5 text-slate-700">
            Total T20s: <strong>{summary.counts.all.toLocaleString()}</strong> · Live:{' '}
            <strong className="text-red-600">{summary.counts.live}</strong> · Upcoming:{' '}
            <strong>{summary.counts.upcoming}</strong>
          </div>
        )}
      </div>

      {/* Source Attribution & Live Sync Bar */}
      {summary?.dataSources && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div>
              <strong>Source Policy:</strong> {summary.dataSources.crexStatus?.reason}
            </div>
            <div className="text-slate-600">
              <strong>Historical Source:</strong> {summary.dataSources.historicalSource} ·{' '}
              <strong>Live Provider:</strong>{' '}
              <span className="font-medium">
                {summary.dataSources.liveProvider?.providerStatus?.displayName || 'CricketData.org (CricAPI)'}
              </span>{' '}
              · <strong>Connection Status:</strong>{' '}
              <span
                className={`font-semibold ${
                  summary.dataSources.liveProvider?.providerStatus?.configured ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {summary.dataSources.liveProvider?.providerStatus?.authStatus || 'NOT_CONFIGURED'}
              </span>{' '}
              · <strong>Last Successful Sync:</strong>{' '}
              <span>
                {summary.dataSources.liveProvider?.lastSuccessfulUpdateAt
                  ? new Date(summary.dataSources.liveProvider.lastSuccessfulUpdateAt).toLocaleString()
                  : 'Never'}
              </span>
            </div>
            {!summary.dataSources.liveProvider?.providerStatus?.configured && (
              <div className="text-amber-800 font-medium">
                Live provider not configured. No live data source available until a free CRICKETDATA_API_KEY is added in backend/.env.
              </div>
            )}
            {syncMsg && <div className="text-blue-700 font-medium">{syncMsg}</div>}
          </div>
          <button
            onClick={handleSyncLive}
            disabled={syncing}
            className="bg-blue-600 text-white px-3 py-1.5 rounded hover:bg-blue-700 disabled:opacity-50 font-medium whitespace-nowrap"
          >
            {syncing ? 'Syncing...' : 'Sync Live Matches'}
          </button>
        </div>
      )}

      {/* Tabs + Category Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setTab(t.key);
                  setPage(1);
                }}
                className={`text-xs px-3 py-1.5 rounded font-medium border ${
                  tab === t.key
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {t.label}
                {summary?.counts?.[t.key] !== undefined ? ` (${summary.counts[t.key]})` : ''}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setAppliedSearch(search);
                  setPage(1);
                }
              }}
              placeholder="Search team, league, venue..."
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs w-56"
            />
            <button
              onClick={() => {
                setAppliedSearch(search);
                setPage(1);
              }}
              className="bg-slate-800 text-white text-xs px-3 py-1.5 rounded hover:bg-slate-900"
            >
              Search
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              onClick={() => {
                setCategory(c.key);
                setPage(1);
              }}
              className={`text-xs px-2.5 py-1 rounded border ${
                category === c.key
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Match Cards */}
      {loading ? (
        <LoadingState label="Loading T20 matches..." />
      ) : error ? (
        <ErrorState message={error} />
      ) : matches.length === 0 ? (
        <EmptyState
          message={
            tab === 'live'
              ? 'No live T20 matches are currently active from the configured live provider. Switch to Completed or All Matches to inspect real ball-by-ball T20 matches & AI predictions.'
              : 'No T20 matches found for this filter. Try adjusting the category or search filter.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {matches.map((m) => {
            const inn1 = m.innings?.find((i: any) => i.battingTeamId === m.team1.id);
            const inn2 = m.innings?.find((i: any) => i.battingTeamId === m.team2.id);
            return (
              <button
                key={m.id}
                onClick={() => setSelectedMatchId(m.id)}
                className="text-left bg-white border border-slate-200 hover:border-blue-400 rounded-lg p-4 space-y-3 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-slate-600 truncate">{m.competition}</span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      m.isLive
                        ? 'bg-red-100 text-red-700'
                        : m.matchStatus === 'SCHEDULED'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {m.isLive ? (m.sourceName === 'Self-Hosted Scorer' ? 'LIVE · INTERNAL SCORER' : 'LIVE') : m.category}
                  </span>
                </div>

                <div className="space-y-2">
                  {(() => {
                    const activeInn = m.isLive && m.innings?.length ? m.innings[m.innings.length - 1] : null;
                    const battingId = activeInn?.battingTeamId ?? null;
                    return [
                      { team: m.team1, inn: inn1 },
                      { team: m.team2, inn: inn2 },
                    ].map(({ team, inn }) => {
                      const isBatting = m.isLive && battingId === team.id;
                      const isBowling = m.isLive && battingId && battingId !== team.id;
                      return (
                        <div
                          key={team.id}
                          className={`flex items-center justify-between rounded px-1.5 py-1 ${
                            isBatting ? 'bg-emerald-50/80 border border-emerald-200' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <TeamLogo name={team.name} logoUrl={team.logoUrl} size={22} />
                            <span className={`text-sm truncate ${m.winner?.id === team.id || isBatting ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
                              {team.name}
                            </span>
                            {isBatting && (
                              <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded" title="Batting">
                                BAT
                              </span>
                            )}
                            {isBowling && (
                              <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded" title="Bowling">
                                BOWL
                              </span>
                            )}
                          </div>
                          <span className="text-xs font-semibold text-slate-900 whitespace-nowrap ml-2">
                            {inn ? `${inn.totalRuns}/${inn.totalWickets} (${inn.oversBowled})` : '—'}
                          </span>
                        </div>
                      );
                    });
                  })()}
                </div>

                <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between gap-2">
                  <span className="truncate">
                    {m.venue?.name || 'Venue TBD'}
                    {m.currentRunRate ? ` · CRR ${m.currentRunRate}` : ''}
                    {m.requiredRunRate ? ` · RRR ${m.requiredRunRate}` : ''}
                  </span>
                  <span className="whitespace-nowrap">{m.matchDate}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {meta.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing page {page} of {meta.totalPages} ({meta.total.toLocaleString()} T20 matches)
          </span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1.5 border border-slate-300 rounded bg-white disabled:opacity-40"
            >
              Prev
            </button>
            <button
              disabled={page >= meta.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 border border-slate-300 rounded bg-white disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
