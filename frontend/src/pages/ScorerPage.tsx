import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';

interface OptionItem {
  id: number;
  name: string;
  fullName?: string | null;
  city?: string | null;
}

export function ScorerPage() {
  const [scorerKey, setScorerKey] = useState('');
  const [teams, setTeams] = useState<OptionItem[]>([]);
  const [players, setPlayers] = useState<OptionItem[]>([]);
  const [venues, setVenues] = useState<OptionItem[]>([]);
  const [search, setSearch] = useState('');

  const [team1Id, setTeam1Id] = useState<number>(0);
  const [team2Id, setTeam2Id] = useState<number>(0);
  const [venueId, setVenueId] = useState<number>(0);
  const [competitionName, setCompetitionName] = useState('Local T20 Club League');

  const [activeMatch, setActiveMatch] = useState<any>(null);
  const [inningsNumber, setInningsNumber] = useState<number>(1);
  const [batterId, setBatterId] = useState<number>(0);
  const [nonStrikerId, setNonStrikerId] = useState<number>(0);
  const [bowlerId, setBowlerId] = useState<number>(0);
  const [lastSummary, setLastSummary] = useState<any>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOptions = (q?: string) => {
    apiGet<{ teams: OptionItem[]; players: OptionItem[]; venues: OptionItem[] }>('/scoring/options', {
      search: q || undefined,
    })
      .then((res) => {
        setTeams(res.teams || []);
        setPlayers(res.players || []);
        setVenues(res.venues || []);
        if (res.teams?.length >= 2 && !team1Id) {
          setTeam1Id(res.teams[0].id);
          setTeam2Id(res.teams[1].id);
        }
        if (res.players?.length >= 3 && !batterId) {
          setBatterId(res.players[0].id);
          setNonStrikerId(res.players[1].id);
          setBowlerId(res.players[2].id);
        }
        if (res.venues?.length && !venueId) {
          setVenueId(res.venues[0].id);
        }
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    loadOptions();
  }, []);

  const scorerPost = async (path: string, body: unknown) => {
    setError(null);
    setStatusMsg(null);
    const res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-scorer-key': scorerKey.trim(),
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    return text ? JSON.parse(text) : {};
  };

  const handleCreateMatch = async () => {
    try {
      const m = await scorerPost('/scoring/matches', {
        team1Id,
        team2Id,
        venueId: venueId || undefined,
        competitionName,
        oversLimit: 20,
      });
      await scorerPost(`/scoring/matches/${m.id}/innings`, {
        inningsNumber: 1,
        battingTeamId: team1Id,
        bowlingTeamId: team2Id,
      });
      setActiveMatch(m);
      setInningsNumber(1);
      setLastSummary({ inningsNumber: 1, totalRuns: 0, totalWickets: 0, oversBowled: 0 });
      setStatusMsg(`Created live T20 match #${m.id}: ${m.team1.name} vs ${m.team2.name} (Innings 1 active)`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create match');
    }
  };

  const handleScore = async (opts: {
    runsBatter?: number;
    wideRuns?: number;
    noballRuns?: number;
    byeRuns?: number;
    legbyeRuns?: number;
    isWicket?: boolean;
    wicketKind?: string;
  }) => {
    if (!activeMatch) return;
    try {
      const res = await scorerPost(`/scoring/matches/${activeMatch.id}/deliveries`, {
        inningsNumber,
        batterId,
        nonStrikerId,
        bowlerId,
        ...opts,
      });
      setLastSummary(res.summary);
      setStatusMsg(`Recorded ${res.overNumber}.${res.deliveryNumber} — Score: ${res.summary.totalRuns}/${res.summary.totalWickets} (${res.summary.oversBowled} ov)`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to score ball');
    }
  };

  const handleUndo = async () => {
    if (!activeMatch) return;
    try {
      const res = await scorerPost(`/scoring/matches/${activeMatch.id}/undo`, {});
      setLastSummary(res.summary);
      setStatusMsg(`Undid delivery #${res.undoneDeliveryId}. Score: ${res.summary.totalRuns}/${res.summary.totalWickets}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Undo failed');
    }
  };

  const handleStartInnings2 = async () => {
    if (!activeMatch) return;
    try {
      const targetRuns = (lastSummary?.totalRuns ?? 0) + 1;
      await scorerPost(`/scoring/matches/${activeMatch.id}/innings`, {
        inningsNumber: 2,
        battingTeamId: activeMatch.team2Id,
        bowlingTeamId: activeMatch.team1Id,
        targetRuns,
      });
      setInningsNumber(2);
      setLastSummary({ inningsNumber: 2, totalRuns: 0, totalWickets: 0, oversBowled: 0 });
      setStatusMsg(`Started Innings 2 — Target: ${targetRuns}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start Innings 2');
    }
  };

  const handleUpdateStatus = async (matchStatus: 'INNINGS_BREAK' | 'LIVE' | 'COMPLETED') => {
    if (!activeMatch) return;
    try {
      await scorerPost(`/scoring/matches/${activeMatch.id}/status`, { matchStatus });
      setStatusMsg(`Match #${activeMatch.id} status updated to ${matchStatus}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update status');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Self-Hosted Live T20 Scorer</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Authorized internal scoring console — writes directly to PostgreSQL and broadcasts live via SSE (clearly labelled as Self-Hosted Scorer, separate from official external feeds).
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-medium text-slate-700 mb-1">Scorer Auth Key (x-scorer-key)</label>
            <input
              type="password"
              value={scorerKey}
              onChange={(e) => setScorerKey(e.target.value)}
              placeholder="Enter SCORER_API_KEY from backend/.env"
              className="w-full border border-slate-300 rounded px-3 py-1.5 text-xs"
            />
          </div>
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-medium text-slate-700 mb-1">Filter Teams / Players / Venues</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                className="flex-1 border border-slate-300 rounded px-3 py-1.5 text-xs"
              />
              <button onClick={() => loadOptions(search)} className="bg-slate-800 text-white text-xs px-3 py-1.5 rounded">
                Filter
              </button>
            </div>
          </div>
        </div>
      </section>

      {error && <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded p-3">{error}</div>}
      {statusMsg && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded p-3">{statusMsg}</div>}

      {/* Match Setup */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-800">1. Create Live T20 Match</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-slate-600 mb-1">Team 1 (Bat First)</label>
            <select value={team1Id} onChange={(e) => setTeam1Id(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2 py-1.5">
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Team 2</label>
            <select value={team2Id} onChange={(e) => setTeam2Id(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2 py-1.5">
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Venue</label>
            <select value={venueId} onChange={(e) => setVenueId(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2 py-1.5">
              {venues.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Tournament</label>
            <input value={competitionName} onChange={(e) => setCompetitionName(e.target.value)} className="w-full border border-slate-300 rounded px-2 py-1.5" />
          </div>
        </div>
        <button onClick={handleCreateMatch} className="bg-blue-600 text-white text-xs font-medium px-4 py-2 rounded hover:bg-blue-700">
          Start Live Match &amp; Innings 1
        </button>
      </section>

      {/* Ball-by-Ball Scoring Pad */}
      {activeMatch && (
        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <h2 className="text-sm font-semibold text-slate-900">
              2. Live Scoring Pad — Match #{activeMatch.id} ({activeMatch.team1.name} vs {activeMatch.team2.name})
            </h2>
            {lastSummary && (
              <span className="text-sm font-bold text-blue-700">
                Inn {lastSummary.inningsNumber}: {lastSummary.totalRuns}/{lastSummary.totalWickets} ({lastSummary.oversBowled} ov)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-slate-600 mb-1">Striker</label>
              <select value={batterId} onChange={(e) => setBatterId(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2 py-1.5">
                {players.map((p) => (
                  <option key={p.id} value={p.id}>{p.fullName || p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Non-Striker</label>
              <select value={nonStrikerId} onChange={(e) => setNonStrikerId(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2 py-1.5">
                {players.map((p) => (
                  <option key={p.id} value={p.id}>{p.fullName || p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Bowler</label>
              <select value={bowlerId} onChange={(e) => setBowlerId(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2 py-1.5">
                {players.map((p) => (
                  <option key={p.id} value={p.id}>{p.fullName || p.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {[0, 1, 2, 3, 4, 6].map((r) => (
              <button
                key={r}
                onClick={() => handleScore({ runsBatter: r })}
                className="px-3.5 py-2 rounded border border-slate-300 bg-slate-50 hover:bg-blue-50 font-semibold"
              >
                {r === 0 ? 'Dot (0)' : r === 4 ? 'FOUR (4)' : r === 6 ? 'SIX (6)' : `${r} Run${r > 1 ? 's' : ''}`}
              </button>
            ))}
            <button onClick={() => handleScore({ wideRuns: 1 })} className="px-3 py-2 rounded border border-amber-300 bg-amber-50 font-semibold text-amber-800">
              Wide (+1)
            </button>
            <button onClick={() => handleScore({ noballRuns: 1 })} className="px-3 py-2 rounded border border-amber-300 bg-amber-50 font-semibold text-amber-800">
              No Ball (+1)
            </button>
            <button onClick={() => handleScore({ byeRuns: 1 })} className="px-3 py-2 rounded border border-slate-300 bg-slate-50 font-semibold">
              Bye (+1)
            </button>
            <button onClick={() => handleScore({ isWicket: true, wicketKind: 'bowled' })} className="px-3 py-2 rounded bg-red-600 text-white font-semibold">
              WICKET
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 text-xs">
            <button onClick={handleUndo} className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50">
              Undo Last Ball
            </button>
            <button onClick={() => handleUpdateStatus('INNINGS_BREAK')} className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50">
              Innings Break
            </button>
            <button onClick={handleStartInnings2} className="px-3 py-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700">
              Start Innings 2
            </button>
            <button onClick={() => handleUpdateStatus('COMPLETED')} className="px-3 py-1.5 rounded bg-slate-900 text-white hover:bg-black">
              Complete Match
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
