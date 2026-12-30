import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api/client';

interface PlayerOverview {
  totalCanonicalPlayers: number;
  profileCoverage: {
    withFullName: number;
    withDateOfBirth: number;
    withCountry: number;
    withBattingStyle: number;
    withBowlingStyle: number;
    withRole: number;
  };
  performanceRecords: {
    battingScorecards: number;
    bowlingScorecards: number;
    approxDeliveriesIndexed: number;
    exactDeliveriesIndexed?: number;
    derivedIntelligenceFacts: number;
    distinctPlayersWithDerivedFacts?: number;
    storedMatchupsCount?: number;
  };
  automation?: {
    lastEnrichmentAt: string | null;
    lastMatchupSyncAt: string | null;
  };
  note: string;
}

interface PlayerListRow {
  id: number;
  name: string;
  fullName: string | null;
  country: string | null;
  role: string | null;
  battingStyle: string | null;
  bowlingStyle: string | null;
  _count: { battingScorecards: number; bowlingScorecards: number };
}

interface PlayerDossier {
  player: { id: number; name: string; fullName: string | null; country: string | null; role: string | null; battingStyle: string | null; bowlingStyle: string | null };
  formatFilter?: string;
  phaseDefinition?: string;
  batting: { innings: number; runs: number; ballsFaced: number; average: number | null; strikeRate: number | null; fours: number; sixes: number; hundreds?: number; fifties?: number };
  bowling: { innings: number; overs: string; runsConceded: number; wickets: number; economy: number | null; average: number | null; dotBallPct: number | null };
  battingPhases: Array<{ phase: string; balls: number; runs: number; strikeRate: number | null; dotPct: number | null; boundaryPct: number | null }>;
  bowlingPhases: Array<{ phase: string; legalBalls: number; runsConceded: number; wickets: number; economy: number | null; dotPct: number | null }>;
  derivedCharacteristics: Array<{ key: string; value: string; origin: string; sampleSize: number }>;
  storedFacts: Array<{ id: number; factKey: string; factValue: string; factOrigin: string; sourceCode: string; sampleSize: number; verificationStatus: string }>;
}

interface MatchupResponse {
  batter: { id: number; name: string; fullName: string | null };
  bowler: { id: number; name: string; fullName: string | null };
  formatFilter: string;
  totals: { balls: number; runs: number; dismissals: number; dots: number; fours: number; sixes: number; matches: number; strikeRate: number | null; average: number | null; boundaryPct: number | null; dotBallPct: number | null };
  reliability: string;
  smallSampleWarning: string | null;
  byPhase: Array<{ phase: string; matches: number; balls: number; runs: number; dismissals: number; strikeRate: number | null; dotBallPct: number | null }>;
}

interface MatchupLeader {
  id: number;
  batterId: number;
  bowlerId: number;
  batterName: string;
  bowlerName: string;
  format: string;
  matches: number;
  balls: number;
  runs: number;
  dismissals: number;
  strikeRate: number | null;
  dotBallPct: number | null;
  reliability: string;
}

interface CompareResponse {
  mode: 'batter' | 'bowler';
  formatFilter: string;
  phaseDefinition?: string;
  player1: { player: { id: number; name: string; fullName: string | null }; batting: PlayerDossier['batting']; bowling: PlayerDossier['bowling']; derivedCharacteristics: PlayerDossier['derivedCharacteristics'] };
  player2: { player: { id: number; name: string; fullName: string | null }; batting: PlayerDossier['batting']; bowling: PlayerDossier['bowling']; derivedCharacteristics: PlayerDossier['derivedCharacteristics'] };
  edgeSummary: Array<{ metric: string; leader: string; player1Value: number | null; player2Value: number | null }>;
  sampleWarning: string | null;
}

interface ResearchMonitorResponse {
  sources: Array<{
    id: number;
    code: string;
    name: string;
    category: string;
    licenseName: string;
    commercialPermission: string;
    attributionRequired: boolean;
    reliabilityStatus: string;
    enabled: boolean;
    lastSuccessAt: string | null;
    lastErrorMessage: string | null;
    jobsCount: number;
    recordsCount: number;
  }>;
  playersResearchedViaWikipedia: number;
  factsByOrigin: {
    OFFICIAL_VERIFIED: number;
    INDEPENDENTLY_CORROBORATED?: number;
    SOURCE_REPORTED?: number;
    STATISTICALLY_DERIVED: number;
    AI_SUGGESTED: number;
  };
  conflictingFacts: number;
  profileCompleteness: {
    totalPlayers: number;
    withFullName: number;
    withDateOfBirth: number;
    withCountry: number;
    withBattingStyle: number;
    withBowlingStyle: number;
    withRole: number;
  };
  matchupReconciliation: {
    totalPairsChecked: number;
    matchedPairs: number;
    mismatchedPairs: number;
    reconciled: boolean;
    breakdown: Array<{ format: string; phase: string; rows: number }>;
  };
}

export function PlayerIntelligencePanel() {
  const [subView, setSubView] = useState<'dossier' | 'matchups' | 'compare' | 'monitor'>('dossier');
  const [format, setFormat] = useState<'ALL' | 'T20' | 'ODI' | 'Test'>('ALL');
  const [overview, setOverview] = useState<PlayerOverview | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerListRow[]>([]);
  const [dossier, setDossier] = useState<PlayerDossier | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Matchup Explorer state
  const [leaders, setLeaders] = useState<MatchupLeader[]>([]);
  const [leaderFormat, setLeaderFormat] = useState<'T20' | 'ODI' | 'ALL'>('T20');
  const [leaderPhase, setLeaderPhase] = useState<'ALL' | 'POWERPLAY' | 'MIDDLE' | 'DEATH'>('ALL');
  const [batterId, setBatterId] = useState('');
  const [bowlerId, setBowlerId] = useState('');
  const [matchup, setMatchup] = useState<MatchupResponse | null>(null);

  // Comparison state
  const [cmpMode, setCmpMode] = useState<'batter' | 'bowler'>('batter');
  const [cmpP1, setCmpP1] = useState('');
  const [cmpP2, setCmpP2] = useState('');
  const [comparison, setComparison] = useState<CompareResponse | null>(null);

  // Multi-source monitor & experiment state
  const [monitor, setMonitor] = useState<ResearchMonitorResponse | null>(null);
  const [experiment, setExperiment] = useState<{ status: string; report: Record<string, any> | null } | null>(null);
  const [last5Audit, setLast5Audit] = useState<{ status: string; report: Record<string, any> | null } | null>(null);
  const [audit300, setAudit300] = useState<{ status: string; report: Record<string, any> | null } | null>(null);

  const loadOverviewAndList = async (q = '') => {
    const [ov, ls] = await Promise.all([
      apiGet<PlayerOverview>('/cricket-intelligence/players/overview', undefined, { forceRefresh: true }),
      apiGet<PlayerListRow[]>('/cricket-intelligence/players/search', { q, limit: 15 }, { forceRefresh: true }),
    ]);
    setOverview(ov);
    setResults(ls);
    if (!batterId && ls.length > 0) setBatterId(String(ls[0].id));
    if (!bowlerId && ls.length > 1) setBowlerId(String(ls[1].id));
    if (!cmpP1 && ls.length > 0) setCmpP1(String(ls[0].id));
    if (!cmpP2 && ls.length > 1) setCmpP2(String(ls[1].id));
  };

  const loadLeaders = async (fmt = leaderFormat, ph = leaderPhase) => {
    try {
      const minB = ph === 'ALL' ? 24 : 6;
      const rows = await apiGet<MatchupLeader[]>('/cricket-intelligence/players/matchup-leaders', { format: fmt, phase: ph, minBalls: minB, limit: 20 }, { forceRefresh: true });
      setLeaders(rows);
    } catch {
      setLeaders([]);
    }
  };

  const loadMonitor = async () => {
    try {
      const [m, exp, l5, a300] = await Promise.all([
        apiGet<ResearchMonitorResponse>('/cricket-intelligence/players/research-monitor', undefined, { forceRefresh: true }),
        apiGet<{ status: string; report: Record<string, any> | null }>('/cricket-intelligence/players/experiment-status', undefined, { forceRefresh: true }),
        apiGet<{ status: string; report: Record<string, any> | null }>('/cricket-intelligence/players/v18-last5-audit', undefined, { forceRefresh: true }),
        apiGet<{ status: string; report: Record<string, any> | null }>('/cricket-intelligence/players/v18-vs-ensemble-300', undefined, { forceRefresh: true }),
      ]);
      setMonitor(m);
      setExperiment(exp);
      setLast5Audit(l5);
      setAudit300(a300);
    } catch {
      setMonitor(null);
    }
  };

  useEffect(() => {
    loadOverviewAndList('').catch(() => {});
    loadLeaders('T20', 'ALL').catch(() => {});
    loadMonitor().catch(() => {});
  }, []);

  const handleSelectPlayer = async (id: number, fmt = format) => {
    setBusy(true);
    try {
      const d = await apiGet<PlayerDossier>(`/cricket-intelligence/players/${id}/dossier`, { format: fmt }, { forceRefresh: true });
      setDossier(d);
    } finally {
      setBusy(false);
    }
  };

  const handleFormatChange = (nextFmt: 'ALL' | 'T20' | 'ODI' | 'Test') => {
    setFormat(nextFmt);
    if (dossier) handleSelectPlayer(dossier.player.id, nextFmt).catch(() => {});
  };

  const handleEnrich = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await apiPost<{ processed: number; factsUpserted: number; remainingPlayersEstimate: number }>('/cricket-intelligence/players/enrich-derived', { limit: 50 });
      setMsg(`Checkpointed enrichment OK: ${r.processed} new players processed, ${r.factsUpserted} facts upserted (${r.remainingPlayersEstimate.toLocaleString()} players remaining).`);
      await loadOverviewAndList(query);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Enrichment failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncMatchups = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await apiPost<{ upserted: number }>('/cricket-intelligence/players/sync-matchups', { limitPerFormat: 100 });
      setMsg(`Persisted matchup sync OK: ${r.upserted} T20/ODI matchup rows upserted.`);
      await Promise.all([loadOverviewAndList(query), loadLeaders(leaderFormat)]);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Matchup sync failed');
    } finally {
      setBusy(false);
    }
  };

  const handleInspectMatchup = async (bId = batterId, bwId = bowlerId, fmt: string = format) => {
    if (!bId || !bwId) return;
    setBusy(true);
    setMsg(null);
    try {
      const m = await apiGet<MatchupResponse>('/cricket-intelligence/players/matchup', { batterId: Number(bId), bowlerId: Number(bwId), format: fmt }, { forceRefresh: true });
      setMatchup(m);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Matchup lookup failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCompare = async () => {
    if (!cmpP1 || !cmpP2) return;
    setBusy(true);
    setMsg(null);
    try {
      const c = await apiGet<CompareResponse>('/cricket-intelligence/players/compare', { p1: Number(cmpP1), p2: Number(cmpP2), mode: cmpMode, format }, { forceRefresh: true });
      setComparison(c);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Comparison failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-600">
          Format-aware analytics over Cricsheet <strong>scorecards</strong> &amp; <strong>deliveries</strong>. Official unknowns stay <code>UNKNOWN</code>; derived traits are labeled <code>STATISTICALLY_DERIVED</code>.
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={handleEnrich}
            disabled={busy}
            className="px-2.5 py-1.5 text-xs font-medium bg-indigo-700 text-white rounded hover:bg-indigo-800 disabled:opacity-50"
          >
            Expand Derived Facts (+50)
          </button>
          <button
            onClick={handleSyncMatchups}
            disabled={busy}
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-800 text-white rounded hover:bg-slate-900 disabled:opacity-50"
          >
            Refresh Matchup Map
          </button>
        </div>
      </div>

      {msg && <div className="text-xs px-3 py-2 rounded border border-indigo-200 bg-indigo-50 text-indigo-900">{msg}</div>}

      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-white border rounded-lg p-3">
            <div className="text-slate-500">Canonical Players</div>
            <div className="text-lg font-semibold text-slate-900">{overview.totalCanonicalPlayers.toLocaleString()}</div>
            <div className="text-[10px] text-slate-500">Full name: {overview.profileCoverage.withFullName.toLocaleString()} · DOB: {overview.profileCoverage.withDateOfBirth}</div>
          </div>
          <div className="bg-white border rounded-lg p-3">
            <div className="text-slate-500">Deliveries (Exact)</div>
            <div className="text-lg font-semibold text-slate-900">
              {(overview.performanceRecords.exactDeliveriesIndexed ?? overview.performanceRecords.approxDeliveriesIndexed).toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">reltuples est: {overview.performanceRecords.approxDeliveriesIndexed.toLocaleString()}</div>
          </div>
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3">
            <div className="text-indigo-700">Derived Profile Facts</div>
            <div className="text-lg font-semibold text-indigo-900">{overview.performanceRecords.derivedIntelligenceFacts.toLocaleString()}</div>
            <div className="text-[10px] text-indigo-700">Players covered: {(overview.performanceRecords.distinctPlayersWithDerivedFacts ?? 0).toLocaleString()}</div>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
            <div className="text-emerald-700">Persisted Matchups</div>
            <div className="text-lg font-semibold text-emerald-900">{(overview.performanceRecords.storedMatchupsCount ?? 0).toLocaleString()}</div>
            <div className="text-[10px] text-emerald-700">
              Style cov: Bat {overview.profileCoverage.withBattingStyle} · Bowl {overview.profileCoverage.withBowlingStyle}
            </div>
          </div>
        </div>
      )}

      {/* Sub-view tabs + Format filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div className="flex gap-1.5 text-xs">
          {[
            { id: 'dossier', label: 'Player Dossier' },
            { id: 'matchups', label: 'Batter vs Bowler Matchups' },
            { id: 'compare', label: 'Player Comparison' },
            { id: 'monitor', label: 'Multi-Source Monitor' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setSubView(t.id as 'dossier' | 'matchups' | 'compare' | 'monitor');
                if (t.id === 'monitor') loadMonitor().catch(() => {});
              }}
              className={`px-3 py-1 rounded font-medium ${subView === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500">Format:</span>
          {(['ALL', 'T20', 'ODI', 'Test'] as const).map((f) => (
            <button
              key={f}
              onClick={() => handleFormatChange(f)}
              className={`px-2 py-0.5 rounded border ${format === f ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Sub-view 1: Dossier */}
      {subView === 'dossier' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white border rounded-lg p-3 space-y-2">
            <div className="flex gap-1.5">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadOverviewAndList(query)}
                placeholder="Search player name..."
                className="flex-1 text-xs border rounded px-2.5 py-1.5"
              />
              <button onClick={() => loadOverviewAndList(query)} className="px-2.5 py-1.5 text-xs bg-slate-800 text-white rounded">
                Search
              </button>
            </div>
            <div className="divide-y max-h-80 overflow-y-auto text-xs">
              {results.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handleSelectPlayer(p.id)}
                  className="w-full text-left py-2 px-1 hover:bg-slate-50 flex justify-between items-center"
                >
                  <div>
                    <div className="font-medium text-slate-900">{p.fullName || p.name}</div>
                    <div className="text-[10px] text-slate-500">
                      ID #{p.id} · Bat: {p._count.battingScorecards} • Bowl: {p._count.bowlingScorecards}
                    </div>
                  </div>
                  <span className="text-[10px] text-blue-700">View →</span>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white border rounded-lg p-4 text-xs space-y-3">
            {!dossier ? (
              <div className="text-slate-500 py-10 text-center">Select a player on the left to inspect format-aware phase analytics and provenance-tracked facts.</div>
            ) : (
              <>
                <div className="flex flex-wrap justify-between items-start gap-2 border-b pb-2">
                  <div>
                    <div className="text-base font-semibold text-slate-900">{dossier.player.fullName || dossier.player.name}</div>
                    <div className="text-[11px] text-slate-500">
                      Official Role: {dossier.player.role || 'UNKNOWN'} · Batting: {dossier.player.battingStyle || 'UNKNOWN'} · Bowling: {dossier.player.bowlingStyle || 'UNKNOWN'}
                    </div>
                    {dossier.phaseDefinition && <div className="text-[10px] text-slate-400 mt-0.5">{dossier.phaseDefinition}</div>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {dossier.derivedCharacteristics.map((c) => (
                      <span key={c.key} className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px]">
                        {c.value} ({c.origin}, n={c.sampleSize})
                      </span>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="border rounded p-2.5 bg-slate-50">
                    <div className="font-semibold text-slate-800 mb-1">Batting ({dossier.formatFilter || format})</div>
                    <div>{dossier.batting.runs} runs ({dossier.batting.innings} inn) · Avg {dossier.batting.average ?? '—'} · SR {dossier.batting.strikeRate ?? '—'}</div>
                    <div className="text-slate-500">4s: {dossier.batting.fours} · 6s: {dossier.batting.sixes}</div>
                  </div>
                  <div className="border rounded p-2.5 bg-slate-50">
                    <div className="font-semibold text-slate-800 mb-1">Bowling ({dossier.formatFilter || format})</div>
                    <div>{dossier.bowling.wickets} wkts ({dossier.bowling.overs} ov) · Econ {dossier.bowling.economy ?? '—'} · Avg {dossier.bowling.average ?? '—'}</div>
                    <div className="text-slate-500">Dot%: {dossier.bowling.dotBallPct ?? '—'}%</div>
                  </div>
                </div>

                {dossier.battingPhases.length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-800 mb-1">Batting Phases</div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {dossier.battingPhases.map((ph) => (
                        <div key={ph.phase} className="border rounded p-2">
                          <div className="font-medium text-slate-700">{ph.phase}</div>
                          <div>SR {ph.strikeRate ?? '—'} ({ph.runs} / {ph.balls}b)</div>
                          <div className="text-[10px] text-slate-500">Dot {ph.dotPct}% · Bnd {ph.boundaryPct}%</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {dossier.bowlingPhases.length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-800 mb-1">Bowling Phases</div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {dossier.bowlingPhases.map((ph) => (
                        <div key={ph.phase} className="border rounded p-2">
                          <div className="font-medium text-slate-700">{ph.phase}</div>
                          <div>Econ {ph.economy ?? '—'} ({ph.wickets} wkts)</div>
                          <div className="text-[10px] text-slate-500">{ph.legalBalls}b · Dot {ph.dotPct}%</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {dossier.storedFacts.length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-800 mb-1">Stored Provenance Facts</div>
                    <div className="space-y-1">
                      {dossier.storedFacts.map((f) => (
                        <div key={f.id} className="flex justify-between border rounded px-2 py-1 text-[11px]">
                          <span><strong>{f.factKey}:</strong> {f.factValue}</span>
                          <span className="text-slate-500">{f.factOrigin} · {f.verificationStatus} (n={f.sampleSize})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Sub-view 2: Matchup Explorer */}
      {subView === 'matchups' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white border rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">Batter Player ID</label>
                <input value={batterId} onChange={(e) => setBatterId(e.target.value)} className="border rounded px-2.5 py-1.5 w-32" />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">Bowler Player ID</label>
                <input value={bowlerId} onChange={(e) => setBowlerId(e.target.value)} className="border rounded px-2.5 py-1.5 w-32" />
              </div>
              <button
                onClick={() => handleInspectMatchup()}
                disabled={busy}
                className="px-3 py-1.5 bg-indigo-700 text-white rounded font-medium disabled:opacity-50"
              >
                Analyze Matchup
              </button>
              <span className="text-[10px] text-slate-500">Tip: Click any row in the leaderboard below to inspect phase splits.</span>
            </div>

            {matchup && (
              <div className="border-t pt-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900">
                    {matchup.batter.fullName || matchup.batter.name} vs {matchup.bowler.fullName || matchup.bowler.name} ({matchup.formatFilter})
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-medium ${matchup.reliability === 'STRONG_SAMPLE' ? 'bg-emerald-100 text-emerald-800' : matchup.reliability === 'MODERATE_SAMPLE' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800'}`}>
                    {matchup.reliability}
                  </span>
                </div>
                {matchup.smallSampleWarning && (
                  <div className="px-2.5 py-1.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">{matchup.smallSampleWarning}</div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div className="border rounded p-2 bg-slate-50"><div className="text-[10px] text-slate-500">Runs / Balls</div><div className="font-semibold">{matchup.totals.runs} / {matchup.totals.balls}</div></div>
                  <div className="border rounded p-2 bg-slate-50"><div className="text-[10px] text-slate-500">Dismissals</div><div className="font-semibold">{matchup.totals.dismissals}</div></div>
                  <div className="border rounded p-2 bg-slate-50"><div className="text-[10px] text-slate-500">Strike Rate</div><div className="font-semibold">{matchup.totals.strikeRate ?? '—'}</div></div>
                  <div className="border rounded p-2 bg-slate-50"><div className="text-[10px] text-slate-500">Average</div><div className="font-semibold">{matchup.totals.average ?? '—'}</div></div>
                  <div className="border rounded p-2 bg-slate-50"><div className="text-[10px] text-slate-500">Dot % / Bnd %</div><div className="font-semibold">{matchup.totals.dotBallPct ?? '—'}% / {matchup.totals.boundaryPct ?? '—'}%</div></div>
                </div>
                {matchup.byPhase.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {matchup.byPhase.map((ph) => (
                      <div key={ph.phase} className="border rounded p-2">
                        <div className="font-medium text-slate-700">{ph.phase}</div>
                        <div>{ph.runs} / {ph.balls}b · {ph.dismissals} out</div>
                        <div className="text-[10px] text-slate-500">SR {ph.strikeRate ?? '—'} · Dot {ph.dotBallPct ?? '—'}%</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-white border rounded-lg p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-800">Persisted Top Batter vs Bowler Matchups</div>
              <div className="flex flex-wrap gap-2">
                <div className="flex gap-1">
                  {(['T20', 'ODI', 'ALL'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => {
                        setLeaderFormat(f);
                        loadLeaders(f, leaderPhase).catch(() => {});
                      }}
                      className={`px-2 py-0.5 rounded border text-[11px] ${leaderFormat === f ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1">
                  {(['ALL', 'POWERPLAY', 'MIDDLE', 'DEATH'] as const).map((ph) => (
                    <button
                      key={ph}
                      onClick={() => {
                        setLeaderPhase(ph);
                        loadLeaders(leaderFormat, ph).catch(() => {});
                      }}
                      className={`px-2 py-0.5 rounded border text-[10px] ${leaderPhase === ph ? 'bg-indigo-700 text-white border-indigo-700' : 'bg-white text-slate-700'}`}
                    >
                      {ph}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {leaders.length === 0 ? (
              <div className="text-slate-500 py-4 text-center">No persisted matchups yet. Click "Refresh Matchup Map" above or wait for the automatic scheduler cycle.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-1.5 pr-2">Batter</th>
                      <th className="py-1.5 pr-2">Bowler</th>
                      <th className="py-1.5 pr-2">Fmt</th>
                      <th className="py-1.5 pr-2 text-right">Balls</th>
                      <th className="py-1.5 pr-2 text-right">Runs</th>
                      <th className="py-1.5 pr-2 text-right">Outs</th>
                      <th className="py-1.5 pr-2 text-right">SR</th>
                      <th className="py-1.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {leaders.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-1.5 pr-2 font-medium text-slate-900">{row.batterName}</td>
                        <td className="py-1.5 pr-2 text-slate-700">{row.bowlerName}</td>
                        <td className="py-1.5 pr-2">{row.format}</td>
                        <td className="py-1.5 pr-2 text-right">{row.balls}</td>
                        <td className="py-1.5 pr-2 text-right">{row.runs}</td>
                        <td className="py-1.5 pr-2 text-right">{row.dismissals}</td>
                        <td className="py-1.5 pr-2 text-right">{row.strikeRate ?? '—'}</td>
                        <td className="py-1.5 text-right">
                          <button
                            onClick={() => {
                              setBatterId(String(row.batterId));
                              setBowlerId(String(row.bowlerId));
                              handleInspectMatchup(String(row.batterId), String(row.bowlerId), row.format);
                            }}
                            className="text-indigo-700 hover:underline"
                          >
                            Phases →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-view 3: Player Comparison */}
      {subView === 'compare' && (
        <div className="bg-white border rounded-lg p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Mode</label>
              <select value={cmpMode} onChange={(e) => setCmpMode(e.target.value as 'batter' | 'bowler')} className="border rounded px-2.5 py-1.5">
                <option value="batter">Batter vs Batter</option>
                <option value="bowler">Bowler vs Bowler</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Player 1 ID</label>
              <input value={cmpP1} onChange={(e) => setCmpP1(e.target.value)} className="border rounded px-2.5 py-1.5 w-28" />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">Player 2 ID</label>
              <input value={cmpP2} onChange={(e) => setCmpP2(e.target.value)} className="border rounded px-2.5 py-1.5 w-28" />
            </div>
            <button onClick={handleCompare} disabled={busy} className="px-3 py-1.5 bg-indigo-700 text-white rounded font-medium disabled:opacity-50">
              Compare ({format})
            </button>
          </div>

          {comparison && (
            <div className="border-t pt-3 space-y-3">
              {comparison.sampleWarning && (
                <div className="px-2.5 py-1.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">{comparison.sampleWarning}</div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[comparison.player1, comparison.player2].map((p, idx) => (
                  <div key={p.player.id} className="border rounded p-3 bg-slate-50 space-y-1">
                    <div className="font-semibold text-sm text-slate-900">
                      P{idx + 1}: {p.player.fullName || p.player.name}
                    </div>
                    {comparison.mode === 'batter' ? (
                      <div className="text-slate-700">
                        {p.batting.runs} runs ({p.batting.innings} inn) · Avg {p.batting.average ?? '—'} · SR {p.batting.strikeRate ?? '—'} · 4s: {p.batting.fours} · 6s: {p.batting.sixes}
                      </div>
                    ) : (
                      <div className="text-slate-700">
                        {p.bowling.wickets} wkts ({p.bowling.overs} ov) · Econ {p.bowling.economy ?? '—'} · Avg {p.bowling.average ?? '—'} · Dot%: {p.bowling.dotBallPct ?? '—'}%
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1 pt-1">
                      {p.derivedCharacteristics.map((c) => (
                        <span key={c.key} className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px]">
                          {c.value} (n={c.sampleSize})
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-1 pr-2">Metric</th>
                      <th className="py-1 pr-2 text-right">{comparison.player1.player.fullName || comparison.player1.player.name}</th>
                      <th className="py-1 pr-2 text-right">{comparison.player2.player.fullName || comparison.player2.player.name}</th>
                      <th className="py-1 text-right">Objective Leader</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {comparison.edgeSummary.map((e) => (
                      <tr key={e.metric}>
                        <td className="py-1 pr-2 font-medium">{e.metric}</td>
                        <td className="py-1 pr-2 text-right">{e.player1Value ?? '—'}</td>
                        <td className="py-1 pr-2 text-right">{e.player2Value ?? '—'}</td>
                        <td className="py-1 text-right font-semibold text-indigo-800">{e.leader}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-view 4: Multi-Source Research Monitor */}
      {subView === 'monitor' && (
        <div className="space-y-4 text-xs">
          {!monitor ? (
            <div className="bg-white border rounded-lg p-6 text-center text-slate-500">Loading multi-source research monitor...</div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                  <div className="text-emerald-700">Corroborated / Source-Reported</div>
                  <div className="text-lg font-semibold text-emerald-900">
                    {(monitor.factsByOrigin.INDEPENDENTLY_CORROBORATED ?? 0).toLocaleString()} / {(monitor.factsByOrigin.SOURCE_REPORTED ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] text-emerald-700">
                    Official: {monitor.factsByOrigin.OFFICIAL_VERIFIED} · Wiki researched: {monitor.playersResearchedViaWikipedia}
                  </div>
                </div>
                <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3">
                  <div className="text-indigo-700">STATISTICALLY_DERIVED</div>
                  <div className="text-lg font-semibold text-indigo-900">{monitor.factsByOrigin.STATISTICALLY_DERIVED.toLocaleString()}</div>
                  <div className="text-[10px] text-indigo-700">AI_SUGGESTED: {monitor.factsByOrigin.AI_SUGGESTED}</div>
                </div>
                <div className="bg-white border rounded-lg p-3">
                  <div className="text-slate-500">Master Style Coverage</div>
                  <div className="text-sm font-semibold text-slate-900">
                    Bat {monitor.profileCompleteness.withBattingStyle} · Bowl {monitor.profileCompleteness.withBowlingStyle} · Role {monitor.profileCompleteness.withRole}
                  </div>
                  <div className="text-[10px] text-slate-500">Conflicts: {monitor.conflictingFacts}</div>
                </div>
                <div className={`border rounded-lg p-3 ${monitor.matchupReconciliation.reconciled ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
                  <div className="text-slate-600">Phase Reconciliation</div>
                  <div className="text-sm font-semibold text-slate-900">
                    {monitor.matchupReconciliation.matchedPairs} / {monitor.matchupReconciliation.totalPairsChecked} Exact Match
                  </div>
                  <div className="text-[10px] text-slate-600">Mismatches: {monitor.matchupReconciliation.mismatchedPairs}</div>
                </div>
              </div>

              <div className="bg-white border rounded-lg p-4 overflow-x-auto">
                <div className="font-semibold text-slate-800 mb-2">Integrated Multi-Source Registry (Live DB)</div>
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-1.5 pr-2">Source</th>
                      <th className="py-1.5 pr-2">License</th>
                      <th className="py-1.5 pr-2">Commercial</th>
                      <th className="py-1.5 pr-2">Reliability</th>
                      <th className="py-1.5 pr-2">Enabled</th>
                      <th className="py-1.5">Last Success / Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {monitor.sources.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-1.5 pr-2">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          <div className="text-[10px] text-slate-500">{s.code}</div>
                        </td>
                        <td className="py-1.5 pr-2">{s.licenseName}</td>
                        <td className="py-1.5 pr-2">{s.commercialPermission}</td>
                        <td className="py-1.5 pr-2">{s.reliabilityStatus}</td>
                        <td className="py-1.5 pr-2">{s.enabled ? 'YES' : 'NO'}</td>
                        <td className="py-1.5 text-[10px] text-slate-600">
                          {s.lastErrorMessage ? (
                            <span className="text-rose-700">{s.lastErrorMessage}</span>
                          ) : s.lastSuccessAt ? (
                            new Date(s.lastSuccessAt).toLocaleString()
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {experiment?.report && (
                <div className="bg-white border rounded-lg p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-800">
                      {experiment.report.experimentId === 'task26_context_aware_player_intel'
                        ? 'Task 26 Context-Aware Shrunk Experiment (EXPERIMENTAL — NOT PROMOTED)'
                        : experiment.report.experimentId === 'task25_expanding_window_validation'
                          ? 'Task 25 Expanding-Window Chronological Validation (EXPERIMENTAL — NOT PROMOTED)'
                          : 'Task 24 Controlled V18 Candidate Experiment (EXPERIMENTAL — NOT PROMOTED)'}
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                      {experiment.report.recommendation}
                    </span>
                  </div>
                  {experiment.report.pooledMetrics ? (
                    <>
                      <div className="text-[10px] text-slate-500">
                        {experiment.report.leakageGuarantee}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead>
                            <tr className="border-b text-slate-500">
                              <th className="py-1 pr-2">Model (Pooled 4 Windows)</th>
                              <th className="py-1 pr-2 text-right">n</th>
                              <th className="py-1 pr-2 text-right">Accuracy</th>
                              <th className="py-1 pr-2 text-right">Log-Loss</th>
                              <th className="py-1 pr-2 text-right">Brier</th>
                              <th className="py-1 text-right">ECE</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {Object.entries(experiment.report.pooledMetrics).map(([name, m]: [string, any]) => (
                              <tr key={name}>
                                <td className="py-1 pr-2 font-medium text-slate-900">{name}</td>
                                <td className="py-1 pr-2 text-right">{m.n}</td>
                                <td className="py-1 pr-2 text-right">{(m.accuracy * 100).toFixed(2)}%</td>
                                <td className="py-1 pr-2 text-right">{m.logLoss}</td>
                                <td className="py-1 pr-2 text-right">{m.brier}</td>
                                <td className="py-1 text-right">{m.ece}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <div className="text-[10px] text-slate-500">
                      Test n={experiment.report.split?.testSamples} ({experiment.report.split?.testDateRange})
                    </div>
                  )}
                </div>
              )}

              {last5Audit?.report && (
                <div className="bg-white border rounded-lg p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-800">V18 Historical Last 5 Matches Audit (Historical Replay)</div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-medium">
                      {last5Audit.report.correctCount}/{last5Audit.report.evaluatedCount} Correct ({last5Audit.report.overallAccuracyPct}%) · OOS: {last5Audit.report.outOfSampleAccuracyPct}%
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">{last5Audit.report.sampleSizeNote}</div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b text-slate-500">
                          <th className="py-1 pr-2">Date</th>
                          <th className="py-1 pr-2">Match</th>
                          <th className="py-1 pr-2">V18 Pred</th>
                          <th className="py-1 pr-2 text-right">Probs (A/B)</th>
                          <th className="py-1 pr-2">Actual</th>
                          <th className="py-1 pr-2">Result</th>
                          <th className="py-1">Class</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {(last5Audit.report.matches || []).map((m: any) => (
                          <tr key={m.matchId}>
                            <td className="py-1 pr-2">{m.matchDate}</td>
                            <td className="py-1 pr-2 font-medium text-slate-900">{m.match}</td>
                            <td className="py-1 pr-2">{m.v18PredictedWinner}</td>
                            <td className="py-1 pr-2 text-right">{m.teamAProbability}% / {m.teamBProbability}%</td>
                            <td className="py-1 pr-2">{m.actualWinner}</td>
                            <td className={`py-1 pr-2 font-semibold ${m.result === 'CORRECT' ? 'text-emerald-700' : 'text-rose-700'}`}>{m.result}</td>
                            <td className="py-1 text-[10px] text-slate-500">{m.evaluationClassification}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {audit300?.report && (
                <div className="bg-white border rounded-lg p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-800">Task 30 Large-Scale V18 vs Ensemble Audit (n={audit300.report.totalEvaluated} Out-of-Sample)</div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 border">
                      {audit300.report.recommendation}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Cutoff: {audit300.report.trainingCutoff} · Agreement: Both OK {audit300.report.agreementMatrix?.bothCorrect} · Both Wrong {audit300.report.agreementMatrix?.bothIncorrect} · Disagreements {audit300.report.agreementMatrix?.disagreements}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b text-slate-500">
                          <th className="py-1 pr-2">Format</th>
                          <th className="py-1 pr-2 text-right">n</th>
                          <th className="py-1 pr-2 text-right">V18 Acc (95% CI)</th>
                          <th className="py-1 pr-2 text-right">V18 LL</th>
                          <th className="py-1 pr-2 text-right">Ensemble Acc</th>
                          <th className="py-1 text-right">Ens LL</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {Object.entries(audit300.report.byFormat || {}).map(([fmt, d]: [string, any]) => (
                          <tr key={fmt}>
                            <td className="py-1 pr-2 font-medium text-slate-900">{fmt}</td>
                            <td className="py-1 pr-2 text-right">{d.v18.n}</td>
                            <td className="py-1 pr-2 text-right">{d.v18.accuracyPct}% [{d.v18.accuracy95CI?.[0]}–{d.v18.accuracy95CI?.[1]}%]</td>
                            <td className="py-1 pr-2 text-right">{d.v18.logLoss}</td>
                            <td className="py-1 pr-2 text-right">{d.ensemble.accuracyPct}%</td>
                            <td className="py-1 text-right">{d.ensemble.logLoss}</td>
                          </tr>
                        ))}
                        {audit300.report.pooled && (
                          <tr className="font-semibold bg-slate-50">
                            <td className="py-1 pr-2">POOLED</td>
                            <td className="py-1 pr-2 text-right">{audit300.report.pooled.v18.n}</td>
                            <td className="py-1 pr-2 text-right">{audit300.report.pooled.v18.accuracyPct}% [{audit300.report.pooled.v18.accuracy95CI?.[0]}–{audit300.report.pooled.v18.accuracy95CI?.[1]}%]</td>
                            <td className="py-1 pr-2 text-right">{audit300.report.pooled.v18.logLoss}</td>
                            <td className="py-1 pr-2 text-right">{audit300.report.pooled.ensemble.accuracyPct}%</td>
                            <td className="py-1 text-right">{audit300.report.pooled.ensemble.logLoss}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
