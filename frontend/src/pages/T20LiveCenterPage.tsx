import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '../api/client';
import { TeamLogo } from '../components/Media';
import { ErrorState, LoadingState } from '../components/States';

interface T20LiveCenterPageProps {
  matchId: number;
  onBack: () => void;
}

function BatIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 3L9.5 12.5M9.5 12.5L4 18l2 2 5.5-5.5M9.5 12.5l2 2M15 5l4 4" />
    </svg>
  );
}

function BallIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path strokeLinecap="round" d="M7.5 7.5c2.5 2.5 2.5 6.5 0 9M16.5 7.5c-2.5 2.5-2.5 6.5 0 9" />
    </svg>
  );
}

export function T20LiveCenterPage({ matchId, onBack }: T20LiveCenterPageProps) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedInnings, setSelectedInnings] = useState<number>(1);
  const [prediction, setPrediction] = useState<any>(null);
  const [replayOver, setReplayOver] = useState<string>('');
  const [replayLoading, setReplayLoading] = useState(false);

  const loadCenter = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await apiGet<any>(`/t20/matches/${matchId}/center`);
      setData(res);
      setPrediction(res.prediction);
      if (res.innings?.length) {
        setSelectedInnings((prev) => {
          const exists = res.innings.some((i: any) => i.inningsNumber === prev);
          return exists ? prev : res.innings[res.innings.length - 1].inningsNumber;
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load T20 Match Center');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    loadCenter(false);
  }, [loadCenter]);

  // Poll PostgreSQL every 20s + subscribe to real-time SSE streams while match is live
  useEffect(() => {
    if (!data?.match?.isLive) return;
    const timer = setInterval(() => loadCenter(true), 20000);
    const scorerEs = new EventSource(`/api/scoring/stream/${matchId}`);
    scorerEs.onmessage = () => loadCenter(true);
    const liveEs = new EventSource('/api/live-matches/stream');
    liveEs.onmessage = () => loadCenter(true);
    return () => {
      clearInterval(timer);
      scorerEs.close();
      liveEs.close();
    };
  }, [data?.match?.isLive, matchId, loadCenter]);

  const handleReplayPredict = async (overVal: string) => {
    setReplayOver(overVal);
    setReplayLoading(true);
    try {
      const res = await apiGet<any>(`/t20/matches/${matchId}/predict`, {
        inningsNumber: overVal === '' ? undefined : selectedInnings,
        overNumber: overVal === '' ? undefined : overVal,
      });
      setPrediction(res);
    } finally {
      setReplayLoading(false);
    }
  };

  if (loading) return <LoadingState label="Loading T20 Live Match Center..." />;
  if (error || !data) return <ErrorState message={error || 'Match not found'} />;

  const { match, innings, oversByInnings, latestDelivery } = data;
  const currentOvers = oversByInnings?.[selectedInnings] || [];
  const activePrediction = prediction || data.prediction;

  const badgeStyle = (label: string) => {
    if (label === 'WICKET') return 'bg-red-600 text-white border-red-700';
    if (label === 'SIX') return 'bg-purple-600 text-white border-purple-700';
    if (label === 'FOUR') return 'bg-blue-600 text-white border-blue-700';
    if (label.startsWith('WIDE') || label === 'NO BALL') return 'bg-amber-100 text-amber-800 border-amber-300';
    if (label === 'Dot Ball') return 'bg-slate-100 text-slate-600 border-slate-300';
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={onBack}
          className="text-xs bg-white border border-slate-300 hover:bg-slate-50 px-3 py-1.5 rounded font-medium text-slate-700"
        >
          ← Back to T20 Matches
        </button>
        <div className="flex items-center gap-2 text-xs">
          {match.isLive && (
            <span className="inline-flex items-center gap-1.5 bg-red-50 text-red-700 border border-red-200 px-2.5 py-1 rounded font-semibold">
              <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
              LIVE · Auto-refresh 20s
            </span>
          )}
          <button
            onClick={() => loadCenter(true)}
            className="bg-slate-800 text-white px-3 py-1.5 rounded hover:bg-slate-900"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* A. Match Overview */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <span className="bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded font-semibold">
              {match.category}
            </span>
            {match.source?.name === 'Self-Hosted Scorer' && (
              <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded font-semibold">
                INTERNAL SCORER
              </span>
            )}
            <span className="font-medium text-slate-700">{match.competition}</span>
            {match.season && <span>· {match.season}</span>}
          </div>
          <div>
            {match.matchDate} · {match.venue?.name || 'Venue TBD'}
            {match.venue?.city ? `, ${match.venue.city}` : ''}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(() => {
            const activeInnings = innings.length > 0 ? innings[innings.length - 1] : null;
            const activeBattingTeamId = match.isLive ? activeInnings?.battingTeamId ?? null : null;
            return [match.team1, match.team2].map((team) => {
              const teamInn = innings.find((i: any) => i.battingTeamId === team.id);
              const isBatting = activeBattingTeamId === team.id;
              const isBowling = Boolean(match.isLive && activeBattingTeamId && activeBattingTeamId !== team.id);
              return (
                <div
                  key={team.id}
                  className={`flex items-center justify-between border rounded-lg p-3.5 transition-colors ${
                    isBatting
                      ? 'border-emerald-400 bg-emerald-50/50 ring-1 ring-emerald-200'
                      : 'border-slate-200 bg-slate-50/50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <TeamLogo name={team.name} logoUrl={team.logoUrl} size={36} />
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900 text-sm">{team.name}</span>
                        {isBatting && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full">
                            <BatIcon className="w-3 h-3" />
                            Batting
                          </span>
                        )}
                        {isBowling && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                            <BallIcon className="w-3 h-3" />
                            Bowling
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {match.winner?.id === team.id ? 'Winner' : teamInn ? `Innings ${teamInn.inningsNumber}` : 'Yet to bat'}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    {teamInn ? (
                      <>
                        <div className="text-lg font-bold text-slate-900">
                          {teamInn.totalRuns}/{teamInn.totalWickets}
                        </div>
                        <div className="text-xs text-slate-500">
                          {teamInn.oversBowled} ov · RR {teamInn.runRate}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          4s: {teamInn.fours ?? '—'} · 6s: {teamInn.sixes ?? '—'}
                        </div>
                      </>
                    ) : (
                      <div className="text-sm text-slate-400">—</div>
                    )}
                  </div>
                </div>
              );
            });
          })()}
        </div>

        <div className="flex flex-wrap gap-4 text-xs text-slate-600 pt-1">
          <span>
            <strong>Status:</strong> {match.matchStatus}
          </span>
          {match.tossWinner && (
            <span>
              <strong>Toss:</strong> {match.tossWinner.name} ({match.tossDecision || 'elected'})
            </span>
          )}
          {activePrediction?.targetRuns && (
            <span>
              <strong>Target:</strong> {activePrediction.targetRuns}
            </span>
          )}
          {activePrediction?.requiredRunRate !== null && activePrediction?.requiredRunRate !== undefined && (
            <span>
              <strong>Required RR:</strong> {activePrediction.requiredRunRate}
            </span>
          )}
        </div>
      </section>

      {/* B. AI-Powered T20 Match Prediction & Situation Analysis */}
      {activePrediction && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">AI Match Prediction &amp; Momentum</h2>
              <p className="text-[11px] text-slate-500">{activePrediction.disclaimer}</p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {activePrediction.predictionId && (
                <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                  Prediction #{activePrediction.predictionId}
                </span>
              )}
              <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                Confidence: <strong>{activePrediction.confidence}</strong>
              </span>
              <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded border border-blue-200">
                {activePrediction.modelVersion || activePrediction.providerUsed}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs font-semibold text-slate-800">
              <span>
                {activePrediction.team1.name}: {activePrediction.team1.winProbabilityPct}%
              </span>
              <span>
                {activePrediction.team2.name}: {activePrediction.team2.winProbabilityPct}%
              </span>
            </div>
            <div className="w-full h-3.5 rounded-full overflow-hidden flex bg-slate-200">
              <div
                style={{ width: `${activePrediction.team1.winProbabilityPct}%` }}
                className="bg-blue-600 transition-all duration-300"
              />
              <div
                style={{ width: `${activePrediction.team2.winProbabilityPct}%` }}
                className="bg-teal-600 transition-all duration-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Match Momentum</div>
              <div className="font-semibold text-slate-900 mt-0.5">{activePrediction.momentumTeam}</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Current Run Rate</div>
              <div className="font-semibold text-slate-900 mt-0.5">{activePrediction.currentRunRate || '—'}</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">
                {activePrediction.currentInnings === 2 ? 'Required Run Rate' : 'Projected 1st Inn'}
              </div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {activePrediction.currentInnings === 2
                  ? activePrediction.requiredRunRate ?? '—'
                  : activePrediction.expectedFirstInningsScore ?? '—'}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
              <div className="text-slate-500">Venue Par T20 Score</div>
              <div className="font-semibold text-slate-900 mt-0.5">{activePrediction.venueParScore}</div>
            </div>
          </div>

          <p className="text-sm text-slate-900 bg-blue-50/60 border border-blue-100 rounded p-3">
            {activePrediction.analysis}
          </p>

          {currentOvers.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-slate-100">
              <div className="text-slate-500">
                <strong>Methodology:</strong> {activePrediction.methodology}
              </div>
              <div className="flex items-center gap-2">
                <label className="text-slate-600 font-medium">Ball-by-Ball State Replay (Over):</label>
                <select
                  value={replayOver}
                  onChange={(e) => handleReplayPredict(e.target.value)}
                  disabled={replayLoading}
                  className="border border-slate-300 rounded px-2 py-1 text-xs"
                >
                  <option value="">Final / Latest State</option>
                  {currentOvers.map((ov: any) => (
                    <option key={ov.overNumber} value={String(ov.overNumber)}>
                      After Over {ov.overNumber} ({ov.overRuns} runs, {ov.overWickets} wkt)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </section>
      )}

      {/* C. Ball-by-Ball Commentary */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Ball-by-Ball Commentary ({data.totalDeliveries} deliveries)
          </h2>
          {innings.length > 0 && (
            <div className="flex gap-1.5">
              {innings.map((inn: any) => (
                <button
                  key={inn.inningsNumber}
                  onClick={() => {
                    setSelectedInnings(inn.inningsNumber);
                    setReplayOver('');
                  }}
                  className={`text-xs px-3 py-1 rounded border ${
                    selectedInnings === inn.inningsNumber
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Inn {inn.inningsNumber}: {inn.battingTeam.shortName || inn.battingTeam.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {latestDelivery && (
          <div className="bg-slate-900 text-white rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="uppercase tracking-wide text-slate-400 mr-2">Latest Ball</span>
              <span className="font-semibold">{latestDelivery.commentary}</span>
            </div>
            <span className="font-bold text-emerald-300">Score: {latestDelivery.runningScore}</span>
          </div>
        )}

        {currentOvers.length === 0 ? (
          <div className="text-xs text-slate-500 py-4">
            No ball-by-ball deliveries recorded yet for this match.
          </div>
        ) : (
          <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
            {[...currentOvers].reverse().map((ov: any) => (
              <div key={ov.overNumber} className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    Over {ov.overNumber} · Bowler: {ov.bowlerName}
                  </span>
                  <span className="text-slate-600">
                    {ov.overRuns} runs · {ov.overWickets} wicket{ov.overWickets === 1 ? '' : 's'}
                  </span>
                </div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-slate-100">
                    {ov.deliveries.map((d: any) => (
                      <tr key={d.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-600 w-16">{d.ballLabel}</td>
                        <td className="px-3 py-2 w-24">
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeStyle(d.eventLabel)}`}>
                            {d.eventLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-800">{d.commentary}</td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-700 w-20">{d.runningScore}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* D. Complete Innings Scorecards */}
      {innings.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Complete Innings Scorecards
          </h2>
          {innings.map((inn: any) => (
            <div key={inn.id} className="space-y-3">
              <div className="flex items-center justify-between bg-slate-50 px-3 py-2 rounded border border-slate-200 text-xs font-semibold">
                <span>
                  Innings {inn.inningsNumber} — {inn.battingTeam.name}
                </span>
                <span>
                  {inn.totalRuns}/{inn.totalWickets} ({inn.oversBowled} ov, RR {inn.runRate})
                </span>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Batter</th>
                      <th className="px-3 py-2">Dismissal</th>
                      <th className="px-3 py-2 text-right">R</th>
                      <th className="px-3 py-2 text-right">B</th>
                      <th className="px-3 py-2 text-right">4s</th>
                      <th className="px-3 py-2 text-right">6s</th>
                      <th className="px-3 py-2 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inn.battingCards.map((c: any) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2 font-medium text-slate-900">{c.player.fullName || c.player.name}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {c.isOut ? c.dismissalKind || 'out' : 'not out'}
                          {c.bowler ? ` b ${c.bowler.fullName || c.bowler.name}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold">{c.runs}</td>
                        <td className="px-3 py-2 text-right">{c.ballsFaced}</td>
                        <td className="px-3 py-2 text-right">{c.fours}</td>
                        <td className="px-3 py-2 text-right">{c.sixes}</td>
                        <td className="px-3 py-2 text-right">{c.strikeRate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Bowler</th>
                      <th className="px-3 py-2 text-right">O</th>
                      <th className="px-3 py-2 text-right">M</th>
                      <th className="px-3 py-2 text-right">R</th>
                      <th className="px-3 py-2 text-right">W</th>
                      <th className="px-3 py-2 text-right">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inn.bowlingCards.map((bw: any) => (
                      <tr key={bw.id}>
                        <td className="px-3 py-2 font-medium text-slate-900">{bw.player.fullName || bw.player.name}</td>
                        <td className="px-3 py-2 text-right">{bw.overs}</td>
                        <td className="px-3 py-2 text-right">{bw.maidens}</td>
                        <td className="px-3 py-2 text-right">{bw.runsConceded}</td>
                        <td className="px-3 py-2 text-right font-semibold">{bw.wickets}</td>
                        <td className="px-3 py-2 text-right">{bw.economy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* E. Source Attribution */}
      <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-3">
        <strong>Data Source Attribution:</strong> {match.source?.name}
        {match.source?.licenseNote ? ` · ${match.source.licenseNote}` : ''}
      </div>
    </div>
  );
}
