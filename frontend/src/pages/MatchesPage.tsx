import React, { useEffect, useState } from 'react';
import { apiGet, getCachedApi } from '../api/client';
import { TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

type MatchTab = 'live' | 'upcoming' | 'past';

interface MatchCardItem {
  id: number;
  matchDate: string;
  startDatetime?: string | null;
  format: string;
  round?: string | null;
  matchStatus?: string | null;
  resultType?: string | null;
  winMarginRuns?: number | null;
  winMarginWickets?: number | null;
  playerOfMatch?: string | null;
  competition?: { id: number; name: string } | null;
  season?: { label: string } | null;
  venue?: { name: string; city?: string | null } | null;
  team1: { id: number; name: string; logoUrl?: string | null };
  team2: { id: number; name: string; logoUrl?: string | null };
  winner?: { id: number; name: string } | null;
  innings?: Array<{
    inningsNumber: number;
    battingTeamId: number;
    totalRuns: number;
    totalWickets: number;
    oversBowled: number;
  }>;
}

interface LineupPlayer {
  id: number;
  isCaptain: boolean;
  isWicketkeeper: boolean;
  player: {
    id: number;
    name: string;
    fullName?: string | null;
    role?: string | null;
    battingStyle?: string | null;
    bowlingStyle?: string | null;
    imageUrl?: string | null;
  };
}

export function MatchesPage({ onSelectMatch }: { onSelectMatch: (id: number) => void }) {
  const [tab, setTab] = useState<MatchTab>('past');
  const initialCached = getCachedApi<{ data: MatchCardItem[]; meta: { total: number } }>('/matches/past', { page: 1, limit: 18 });
  const [matches, setMatches] = useState<MatchCardItem[]>(initialCached?.data || []);
  const [total, setTotal] = useState(initialCached?.meta?.total || 0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [predMap, setPredMap] = useState<
    Record<
      number,
      {
        predictionId?: number;
        modelVersion?: string;
        teamAWinProbability: number;
        teamBWinProbability: number;
        confidenceLevel: string;
        weatherAvailable: boolean;
        verifiedPitchAvailable: boolean;
      }
    >
  >({});
  const [loading, setLoading] = useState(!initialCached);
  const [error, setError] = useState<string | null>(null);

  const loadMatches = () => {
    const params = {
      page,
      limit: 18,
      search,
      format,
      startDate,
      endDate,
    };
    const cached = getCachedApi<{ data: MatchCardItem[]; meta: { total: number } }>(`/matches/${tab}`, params);
    if (cached) {
      setMatches(cached.data);
      setTotal(cached.meta.total);
      setLoading(false);
    } else if (matches.length === 0) {
      setLoading(true);
    }
    setError(null);
    apiGet<{ data: MatchCardItem[]; meta: { total: number } }>(`/matches/${tab}`, params)
      .then((res) => {
        setMatches(res.data);
        setTotal(res.meta.total);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadMatches();
    if (tab === 'upcoming') {
      apiGet<{ data: Array<{ matchId: number; predictionId?: number; modelVersion?: string; teamAWinProbability: number; teamBWinProbability: number; confidenceLevel: string; weatherAvailable: boolean; verifiedPitchAvailable: boolean }> }>('/predictions/upcoming')
        .then((res) => {
          const map: typeof predMap = {};
          res.data.forEach((p) => {
            map[p.matchId] = p;
          });
          setPredMap(map);
        })
        .catch(() => {});
    }
  }, [tab, page, format]);

  const formatResult = (m: MatchCardItem) => {
    if (m.winner) {
      if (m.winMarginRuns) return `${m.winner.name} won by ${m.winMarginRuns} runs`;
      if (m.winMarginWickets) return `${m.winner.name} won by ${m.winMarginWickets} wickets`;
      return `${m.winner.name} won`;
    }
    return m.resultType ?? m.matchStatus ?? 'Completed';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h2 className="text-xl font-semibold">Matches & Fixtures ({total.toLocaleString()})</h2>
        <div className="flex border rounded bg-white overflow-hidden">
          {(['live', 'upcoming', 'past'] as MatchTab[]).map((t) => (
            <button
              key={t}
              onClick={() => { setTab(t); setPage(1); }}
              className={`px-4 py-1.5 text-sm capitalize ${tab === t ? 'bg-blue-700 text-white font-medium' : 'text-gray-700 hover:bg-gray-50'}`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Search</label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Team, venue, competition..."
            className="border rounded px-3 py-1.5 text-sm w-56"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Format</label>
          <select value={format} onChange={(e) => { setPage(1); setFormat(e.target.value); }} className="border rounded px-3 py-1.5 text-sm">
            <option value="">All Formats</option>
            <option value="T20">T20</option>
            <option value="ODI">ODI</option>
            <option value="Test">Test</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Start Date</label>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="border rounded px-3 py-1.5 text-sm" />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">End Date</label>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="border rounded px-3 py-1.5 text-sm" />
        </div>
        <button onClick={() => { setPage(1); loadMatches(); }} className="bg-blue-700 text-white text-sm px-4 py-1.5 rounded">
          Apply
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {loading ? (
        <LoadingState />
      ) : matches.length === 0 ? (
        <EmptyState message={`No ${tab} matches found.`} />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {matches.map((m) => (
              <div
                key={m.id}
                onClick={() => onSelectMatch(m.id)}
                className="bg-white border border-gray-200 rounded p-4 cursor-pointer hover:border-blue-600 transition-colors"
              >
                <div className="flex justify-between text-xs text-gray-500 mb-2">
                  <span className="truncate">{m.competition?.name ?? 'International / Domestic'}</span>
                  <span className="font-medium">{m.format}</span>
                </div>

                <div className="space-y-2">
                  {[m.team1, m.team2].map((t) => {
                    const teamInn = m.innings?.filter((i) => i.battingTeamId === t.id) ?? [];
                    return (
                      <div key={t.id} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <TeamLogo name={t.name} logoUrl={t.logoUrl} size={24} />
                          <span className={`text-sm truncate ${m.winner?.id === t.id ? 'font-semibold' : ''}`}>{t.name}</span>
                        </div>
                        <div className="text-xs font-medium text-gray-700 flex-shrink-0">
                          {teamInn.map((i) => `${i.totalRuns}/${i.totalWickets} (${i.oversBowled})`).join(' & ')}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 pt-2 border-t text-xs text-gray-600 flex justify-between">
                  <span>{formatResult(m)}</span>
                  <span>{m.matchDate.slice(0, 10)}</span>
                </div>
                {tab === 'upcoming' && predMap[m.id] && (
                  <div className="mt-2 pt-2 border-t text-[11px] space-y-1">
                    <div className="flex justify-between font-medium text-blue-800">
                      <span>{m.team1.name}: {predMap[m.id].teamAWinProbability}%</span>
                      <span>{m.team2.name}: {predMap[m.id].teamBWinProbability}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-emerald-500 rounded overflow-hidden flex">
                      <div className="bg-blue-700 h-full" style={{ width: `${predMap[m.id].teamAWinProbability}%` }} />
                    </div>
                    <div className="flex justify-between text-gray-500">
                      <span>
                        Conf: {predMap[m.id].confidenceLevel}
                        {predMap[m.id].predictionId ? ` • #${predMap[m.id].predictionId}` : ''}
                        {predMap[m.id].modelVersion ? ` (${predMap[m.id].modelVersion})` : ''}
                      </span>
                      <span>{predMap[m.id].weatherAvailable ? 'Forecast OK' : 'No forecast'} • {predMap[m.id].verifiedPitchAvailable ? 'Pitch OK' : 'No pitch'}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-between items-center text-sm bg-white border rounded p-3">
            <span>Page {page} of {Math.max(1, Math.ceil(total / 18))}</span>
            <div className="space-x-2">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 border rounded disabled:opacity-40">Prev</button>
              <button disabled={page * 18 >= total} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border rounded disabled:opacity-40">Next</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
