import React, { useEffect, useMemo, useState } from 'react';
import { apiGet } from '../api/client';
import { BallByBallExplorer } from '../components/BallByBallExplorer';
import { MatchPredictionWorkspace } from '../components/MatchPredictionWorkspace';
import { MatchWeatherPanel } from '../components/MatchWeatherPanel';
import { PlayerAvatar, TeamLogo } from '../components/Media';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { TeamWinEdgePanel } from '../components/TeamWinEdgePanel';

type DetailTab = 'overview' | 'prediction' | 'scorecard' | 'overs' | 'balls' | 'weather' | 'xi' | 'info';

interface MatchDetailsPageProps {
  matchId: number;
  onBack: () => void;
  onSelectPlayer: (playerId: number) => void;
  onSelectVenue?: (venueId: number) => void;
}

export function MatchDetailsPage({ matchId, onBack, onSelectPlayer, onSelectVenue }: MatchDetailsPageProps) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [details, setDetails] = useState<any>(null);
  const [innings, setInnings] = useState<any[]>([]);
  const [oversData, setOversData] = useState<any[]>([]);
  const [lineups, setLineups] = useState<any>(null);
  const [validation, setValidation] = useState<any>(null);
  const [aiPreview, setAiPreview] = useState<any>(null);
  const [aiPreviewLoading, setAiPreviewLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedInnings, setSelectedInnings] = useState<number>(1);
  const [selectedDelivery, setSelectedDelivery] = useState<any>(null);
  const [ballFilterBatter, setBallFilterBatter] = useState<string>('');
  const [ballFilterBowler, setBallFilterBowler] = useState<string>('');
  const [jumpOver, setJumpOver] = useState<string>('');
  const [collapsedOvers, setCollapsedOvers] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet<any>(`/matches/${matchId}/details`),
      apiGet<any[]>(`/matches/${matchId}/scorecard`),
      apiGet<any[]>(`/matches/${matchId}/overs`),
      apiGet<any>(`/matches/${matchId}/lineups`),
      apiGet<any>(`/matches/${matchId}/validation`),
    ])
      .then(([det, sc, ov, lu, val]) => {
        setDetails(det);
        setInnings(sc);
        setOversData(ov);
        setLineups(lu);
        setValidation(val);
        if (sc.length > 0) setSelectedInnings(sc[0].inningsNumber);
        const matchObj = det?.match;
        const upcoming =
          matchObj &&
          (matchObj.matchStatus === 'SCHEDULED' ||
            matchObj.matchStatus === 'Scheduled' ||
            (sc.length === 0 && !matchObj.winnerId && !matchObj.resultType));
        if (upcoming) {
          setAiPreviewLoading(true);
          apiGet<any>(`/ai/matches/${matchId}/preview`)
            .then(setAiPreview)
            .catch(() => setAiPreview(null))
            .finally(() => setAiPreviewLoading(false));
        } else {
          setAiPreview(null);
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [matchId]);

  const currentInningsOvers = useMemo(() => {
    const found = oversData.find((o) => o.innings?.inningsNumber === selectedInnings);
    return found?.overs ?? [];
  }, [oversData, selectedInnings]);

  const badgeClass = (badge: string) => {
    if (badge === 'W') return 'bg-red-600 text-white border-red-700';
    if (badge === '4') return 'bg-blue-600 text-white border-blue-700';
    if (badge === '6') return 'bg-purple-600 text-white border-purple-700';
    if (badge.includes('Wd') || badge.includes('Nb')) return 'bg-amber-100 text-amber-900 border-amber-300';
    if (badge === '0') return 'bg-gray-100 text-gray-600 border-gray-300';
    return 'bg-white text-gray-800 border-gray-300';
  };

  if (loading) return <LoadingState label="Loading complete match details, scorecards, and deliveries..." />;
  if (error) return <ErrorState message={error} />;
  if (!details?.match) return <EmptyState message="Match not found." />;

  const m = details.match;
  const formatResult = () => {
    if (m.winner) {
      if (m.winMarginRuns) return `${m.winner.name} won by ${m.winMarginRuns} runs`;
      if (m.winMarginWickets) return `${m.winner.name} won by ${m.winMarginWickets} wickets`;
      return `${m.winner.name} won`;
    }
    return m.resultType ?? m.matchStatus ?? 'Completed';
  };

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-xs px-3 py-1.5 border rounded bg-white hover:bg-gray-50">
        ← Back to Matches
      </button>

      {/* Persistent Match Header */}
      <div className="bg-white border border-gray-200 rounded p-5 space-y-3">
        <div className="flex flex-wrap justify-between text-xs text-gray-500 gap-2">
          <span>
            {m.competition?.name ?? 'International / Domestic'}
            {m.season?.label ? ` • ${m.season.label}` : ''}
            {m.round ? ` • ${m.round}` : ''}
          </span>
          <span>
            {m.format} • {m.matchDate.slice(0, 10)}
            {m.startDatetime ? ` (${new Date(m.startDatetime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          {[m.team1, m.team2].map((t: any) => {
            const teamInns = innings.filter((i) => i.battingTeamId === t.id);
            return (
              <div key={t.id} className="flex items-center justify-between border rounded p-3 bg-gray-50">
                <div className="flex items-center gap-3">
                  <TeamLogo name={t.name} logoUrl={t.logoUrl} size={36} />
                  <span className={`font-semibold text-base ${m.winnerId === t.id ? 'text-blue-800' : ''}`}>
                    {t.name}
                  </span>
                </div>
                <div className="text-sm font-semibold text-right">
                  {teamInns.length > 0
                    ? teamInns.map((i) => `${i.totalRuns}/${i.totalWickets} (${i.oversBowled})`).join(' & ')
                    : '—'}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap justify-between text-xs text-gray-700 pt-1">
          <span className="font-medium">{formatResult()}</span>
          <span>
            {m.venue?.name ?? 'Venue N/A'}
            {m.venue?.city ? `, ${m.venue.city}` : ''}
            {m.venue?.country ? `, ${m.venue.country}` : ''}
          </span>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-gray-200 bg-white px-3 pt-2 rounded-t">
        {(
          [
            ['overview', 'Overview'],
            ['prediction', 'AI Prediction'],
            ['scorecard', 'Scorecard'],
            ['overs', 'Over-by-Over'],
            ['balls', 'Ball-by-Ball'],
            ['weather', 'Weather & Conditions'],
            ['xi', 'Playing XI'],
            ['info', 'Match Information'],
          ] as [DetailTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm border-b-2 ${
              tab === key ? 'border-blue-700 text-blue-700 font-semibold' : 'border-transparent text-gray-600 hover:text-gray-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Overview / Summary */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {innings.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
              <h3 className="font-semibold text-sm border-b pb-2">Innings Summary</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {innings.map((inn, idx) => {
                  const chaseTarget =
                    idx === 1 && (m.format === 'T20' || m.format === 'ODI') && innings[0]
                      ? innings[0].totalRuns + 1
                      : m.targetRuns ?? null;
                  return (
                    <div key={inn.id} className="border rounded p-3 bg-gray-50 text-xs space-y-1">
                      <div className="flex justify-between font-semibold text-sm">
                        <span>Innings {inn.inningsNumber}: {inn.battingTeam.name}</span>
                        <span>{inn.totalRuns}/{inn.totalWickets} ({inn.oversBowled} ov)</span>
                      </div>
                      <div className="text-gray-600">
                        Run Rate: {inn.runRate} • Legal Balls: {inn.legalBalls} • Extras: {inn.extrasTotal}
                        {chaseTarget ? ` • Target: ${chaseTarget}` : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-gray-200 rounded p-4 space-y-2 text-sm">
              <h3 className="font-semibold text-sm border-b pb-2">Match &amp; Stadium Summary</h3>
              <div><strong>Toss:</strong> {m.tossWinner ? `${m.tossWinner.name} (${m.tossDecision ?? 'Not recorded'})` : 'Not recorded'}</div>
              <div><strong>Result:</strong> {formatResult()}</div>
              <div><strong>Player of the Match:</strong> {m.playerOfMatch ?? 'Not recorded'}</div>
              <div>
                <strong>Stadium:</strong>{' '}
                {m.venue?.id && onSelectVenue ? (
                  <button
                    onClick={() => onSelectVenue(m.venue.id)}
                    className="text-blue-700 hover:underline font-medium"
                  >
                    {m.venue.name} →
                  </button>
                ) : (
                  m.venue?.name ?? 'Data unavailable'
                )}
              </div>
              <div><strong>City / Country:</strong> {m.venue?.city ?? 'Data unavailable'}{m.venue?.country ? `, ${m.venue.country}` : ''}</div>
              {m.venue?.capacity && <div><strong>Capacity:</strong> {m.venue.capacity.toLocaleString()}</div>}
              {m.venue?.latitude && m.venue?.longitude ? (
                <div>
                  <strong>Coordinates:</strong> {m.venue.latitude}, {m.venue.longitude}{' '}
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${m.venue.latitude}&mlon=${m.venue.longitude}#map=15/${m.venue.latitude}/${m.venue.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-blue-700 underline text-xs ml-2"
                  >
                    Open Map
                  </a>
                </div>
              ) : (
                <div className="text-xs text-gray-500">Coordinates: Data unavailable</div>
              )}
            </div>

            <div className="bg-white border border-gray-200 rounded p-4 space-y-2 text-sm">
              <h3 className="font-semibold text-sm border-b pb-2">Recent Form &amp; Head-to-Head</h3>
              <div>
                <strong>{m.team1.name} Recent:</strong> {details.recentForm?.team1?.join(' ') || 'Data unavailable'}
              </div>
              <div>
                <strong>{m.team2.name} Recent:</strong> {details.recentForm?.team2?.join(' ') || 'Data unavailable'}
              </div>
              <div className="pt-2">
                <strong className="text-xs uppercase text-gray-500">Previous Encounters</strong>
                {!details.headToHead || details.headToHead.length === 0 ? (
                  <p className="text-xs text-gray-500 mt-1">No prior encounters in current dataset.</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-xs">
                    {details.headToHead.map((h: any) => (
                      <li key={h.id}>
                        {h.matchDate.slice(0, 10)} ({h.format}) — {h.winner?.name ? `${h.winner.name} won` : h.resultType ?? 'Completed'}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          {(aiPreviewLoading || aiPreview) && (
            <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <div>
                  <h3 className="font-semibold text-sm text-slate-900">
                    AI Pre-Match Intelligence &amp; Historical Win-Edge
                  </h3>
                  <p className="text-xs text-slate-500">
                    Automated pre-match analysis using last 1 year PostgreSQL records &amp; Gemini reasoning
                  </p>
                </div>
                {aiPreview?.providerUsed && (
                  <span className="text-xs bg-slate-100 border border-slate-200 rounded px-2.5 py-1 text-slate-700">
                    Engine: {aiPreview.providerUsed}
                  </span>
                )}
              </div>

              {aiPreviewLoading && (
                <div className="text-xs text-slate-500">Generating AI pre-match comparison and win-edge charts...</div>
              )}

              {aiPreview && !aiPreviewLoading && (
                <div className="space-y-4">
                  <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-2.5">
                    <strong>Fixed Analysis Prompt:</strong> {aiPreview.fixedPrompt}
                  </div>
                  <p className="text-sm text-slate-900 bg-blue-50/60 border border-blue-100 rounded p-3">
                    {aiPreview.answer}
                  </p>
                  {aiPreview.teamComparison && <TeamWinEdgePanel teamComparison={aiPreview.teamComparison} />}
                  {aiPreview.dataCoverage && (
                    <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-2.5">
                      <strong>Data Coverage:</strong> {aiPreview.dataCoverage.matchCount} matches ({aiPreview.effectiveAnalysisFormat}) ·{' '}
                      {aiPreview.dataCoverage.dateRange?.from} to {aiPreview.dataCoverage.dateRange?.to} ·{' '}
                      {aiPreview.dataCoverage.limitations}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 1b: AI Prediction */}
      {tab === 'prediction' && <MatchPredictionWorkspace matchId={matchId} />}

      {/* Tab 2: Scorecard */}
      {tab === 'scorecard' && (
        <div className="space-y-6">
          {validation && (
            <div
              className={`p-3 rounded border text-xs ${
                validation.passed ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {validation.passed
                ? `Scorecard Reconciliation Passed across ${validation.inningsCount} innings (0 discrepancies vs delivery records).`
                : `Scorecard Reconciliation Found ${validation.discrepanciesCount} discrepancy(ies).`}
            </div>
          )}
          {innings.length === 0 ? (
            <EmptyState message="No innings scorecard recorded for this match." />
          ) : (
            innings.map((inn) => (
              <div key={inn.id} className="bg-white border border-gray-200 rounded p-4 space-y-4">
                <div className="flex flex-wrap justify-between items-center border-b pb-2">
                  <h3 className="font-semibold text-sm">
                    Innings {inn.inningsNumber} — {inn.battingTeam.name}: {inn.totalRuns}/{inn.totalWickets} ({inn.oversBowled} ov)
                  </h3>
                  <span className="text-xs text-gray-600">
                    Run Rate: {inn.runRate} • Legal Balls: {inn.legalBalls}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border">
                    <thead className="bg-gray-50 border-b">
                      <tr>
                        <th className="p-2">Player</th>
                        <th className="p-2">Runs</th>
                        <th className="p-2">Balls</th>
                        <th className="p-2">4s</th>
                        <th className="p-2">6s</th>
                        <th className="p-2">SR</th>
                        <th className="p-2">Dismissal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inn.battingCards.map((b: any) => (
                        <tr key={b.id} className="border-b">
                          <td className="p-2 font-medium">
                            <button onClick={() => onSelectPlayer(b.player.id)} className="flex items-center gap-2 text-blue-700 hover:underline">
                              <PlayerAvatar name={b.player.fullName ?? b.player.name} imageUrl={b.player.imageUrl} size={20} />
                              <span>{b.player.fullName ?? b.player.name}</span>
                            </button>
                          </td>
                          <td className="p-2 font-semibold">{b.runs}</td>
                          <td className="p-2">{b.ballsFaced}</td>
                          <td className="p-2">{b.fours}</td>
                          <td className="p-2">{b.sixes}</td>
                          <td className="p-2">{b.strikeRate}</td>
                          <td className="p-2 text-gray-600">
                            {b.isOut
                              ? `${b.dismissalKind ?? 'out'}${b.bowler ? ` b ${b.bowler.fullName ?? b.bowler.name}` : ''}${b.fielderName ? ` (${b.fielderName})` : ''}`
                              : b.dismissalKind
                                ? `${b.dismissalKind} (not out)`
                                : 'not out'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {inn.extrasBreakdown && (
                  <div className="text-xs text-gray-700 bg-gray-50 p-2.5 rounded border flex flex-wrap justify-between gap-2">
                    <div>
                      <strong>Extras: {inn.extrasBreakdown.total}</strong>{' '}
                      (b {inn.extrasBreakdown.byes}, lb {inn.extrasBreakdown.legByes}, w {inn.extrasBreakdown.wides}, nb {inn.extrasBreakdown.noBalls}, pen {inn.extrasBreakdown.penalty})
                    </div>
                    <div className="font-semibold">
                      Total: {inn.totalRuns}/{inn.totalWickets} ({inn.oversBowled} overs, RR: {inn.runRate})
                    </div>
                  </div>
                )}

                {inn.fallOfWickets && inn.fallOfWickets.length > 0 && (
                  <div className="text-xs text-gray-700 bg-gray-50 p-2.5 rounded border">
                    <strong>Fall of Wickets: </strong>
                    {inn.fallOfWickets
                      .map((f: any) => `${f.wicketNumber}-${f.score} (${f.batterOut}, ${f.over} ov)`)
                      .join(' • ')}
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border">
                    <thead className="bg-gray-50 border-b">
                      <tr>
                        <th className="p-2">Bowler</th>
                        <th className="p-2">Figures (O-M-R-W)</th>
                        <th className="p-2">Overs</th>
                        <th className="p-2">Maidens</th>
                        <th className="p-2">Runs</th>
                        <th className="p-2">Wickets</th>
                        <th className="p-2">Economy</th>
                        <th className="p-2">Dots</th>
                        <th className="p-2">Wides</th>
                        <th className="p-2">No-balls</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inn.bowlingCards.map((bw: any) => (
                        <tr key={bw.id} className="border-b">
                          <td className="p-2 font-medium">
                            <button onClick={() => onSelectPlayer(bw.player.id)} className="flex items-center gap-2 text-blue-700 hover:underline">
                              <PlayerAvatar name={bw.player.fullName ?? bw.player.name} imageUrl={bw.player.imageUrl} size={20} />
                              <span>{bw.player.fullName ?? bw.player.name}</span>
                            </button>
                          </td>
                          <td className="p-2 font-medium">{`${bw.overs} - ${bw.maidens} - ${bw.runsConceded} - ${bw.wickets}`}</td>
                          <td className="p-2">{bw.overs}</td>
                          <td className="p-2">{bw.maidens}</td>
                          <td className="p-2">{bw.runsConceded}</td>
                          <td className="p-2 font-semibold">{bw.wickets}</td>
                          <td className="p-2">{bw.economy}</td>
                          <td className="p-2">{bw.dotBalls ?? 0}</td>
                          <td className="p-2">{bw.wides}</td>
                          <td className="p-2">{bw.noballs}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 3: Complete Over-by-Over Analysis */}
      {tab === 'overs' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-3 flex flex-wrap gap-3 items-center">
            <span className="text-xs font-semibold text-gray-600">Select Innings:</span>
            {innings.map((inn) => (
              <button
                key={inn.id}
                onClick={() => setSelectedInnings(inn.inningsNumber)}
                className={`px-3 py-1 text-xs rounded border ${
                  selectedInnings === inn.inningsNumber ? 'bg-blue-700 text-white border-blue-700' : 'bg-white text-gray-700'
                }`}
              >
                Innings {inn.inningsNumber} — {inn.battingTeam.name} ({inn.totalRuns}/{inn.totalWickets})
              </button>
            ))}
          </div>

          {selectedDelivery && (
            <div className="bg-blue-50 border border-blue-200 rounded p-3 text-xs flex justify-between items-center">
              <div>
                <strong>Delivery {selectedDelivery.displayOverNumber}.{selectedDelivery.deliveryNumber}:</strong>{' '}
                {selectedDelivery.bowler?.name} to {selectedDelivery.batter?.name}
                {selectedDelivery.nonStriker ? ` (Non-striker: ${selectedDelivery.nonStriker.name})` : ''} —{' '}
                Batter: {selectedDelivery.runsBatter}, Extras: {selectedDelivery.runsExtras}, Total: {selectedDelivery.runsTotal}
                {selectedDelivery.isWicket ? ` • WICKET: ${selectedDelivery.wicketKind} (${selectedDelivery.playerOut?.name})` : ''}
              </div>
              <button onClick={() => setSelectedDelivery(null)} className="underline ml-3">Close</button>
            </div>
          )}

          {currentInningsOvers.length === 0 ? (
            <EmptyState message="No over-by-over deliveries available for this innings." />
          ) : (
            currentInningsOvers.map((ov: any) => (
              <div key={ov.overNumber} className="bg-white border border-gray-200 rounded p-4 space-y-3">
                <div className="flex flex-wrap justify-between items-center border-b pb-2 gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm">OVER {ov.displayOverNumber}</span>
                    {ov.bowlers.map((bw: any) => (
                      <span key={bw.id} className="flex items-center gap-1.5 text-xs bg-gray-100 px-2 py-0.5 rounded">
                        <PlayerAvatar name={bw.name} imageUrl={bw.imageUrl} size={18} />
                        {bw.name}
                      </span>
                    ))}
                  </div>
                  <div className="text-xs text-gray-700">
                    Over Total: <strong>{ov.runs} runs</strong> • Wickets: <strong>{ov.wickets}</strong> • Legal Balls: <strong>{ov.legalDeliveries}</strong> • Extras: <strong>{ov.extras}</strong> • RR: <strong>{ov.runRate}</strong>
                  </div>
                </div>

                {/* Ball Indicators */}
                <div className="flex flex-wrap gap-1.5">
                  {ov.deliveries.map((d: any) => (
                    <button
                      key={d.id}
                      onClick={() => setSelectedDelivery(d)}
                      title={d.formattedCommentary}
                      className={`px-2 py-1 text-xs font-semibold border rounded ${badgeClass(d.badge)}`}
                    >
                      {d.badge}
                    </button>
                  ))}
                </div>

                {/* Per-Batter Contribution in Over */}
                <div className="bg-gray-50 border rounded p-2.5 text-xs space-y-1">
                  <div className="font-semibold text-gray-600">Batter Contribution in Over {ov.displayOverNumber}:</div>
                  <div className="flex flex-wrap gap-4">
                    {ov.batterContributions.map((bc: any) => (
                      <span key={bc.batterId}>
                        <strong>{bc.batterName}:</strong> {bc.runs} runs ({bc.ballsFaced}b, 4s:{bc.fours}, 6s:{bc.sixes}, SR:{bc.strikeRate})
                      </span>
                    ))}
                    <span>Extras: <strong>{ov.extras}</strong></span>
                    <span>Total: <strong>{ov.runs}</strong></span>
                  </div>
                </div>

                {/* Delivery Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border">
                    <thead className="bg-gray-50 border-b">
                      <tr>
                        <th className="p-1.5">Ball</th>
                        <th className="p-1.5">Batter</th>
                        <th className="p-1.5">Bowler</th>
                        <th className="p-1.5 text-right">Batter Runs</th>
                        <th className="p-1.5 text-right">Extras</th>
                        <th className="p-1.5 text-right">Total</th>
                        <th className="p-1.5">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ov.deliveries.map((d: any) => (
                        <tr key={d.id} onClick={() => setSelectedDelivery(d)} className="border-b hover:bg-blue-50 cursor-pointer">
                          <td className="p-1.5">{ov.displayOverNumber}.{d.deliveryNumber}</td>
                          <td className="p-1.5">{d.batter?.name}</td>
                          <td className="p-1.5">{d.bowler?.name}</td>
                          <td className="p-1.5 text-right">{d.runsBatter}</td>
                          <td className="p-1.5 text-right">{d.runsExtras}</td>
                          <td className="p-1.5 text-right font-semibold">{d.runsTotal}</td>
                          <td className="p-1.5">{d.isWicket ? `WICKET (${d.wicketKind})` : d.badge}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 4: Ball-by-Ball Commentary */}
      {tab === 'balls' && (
        <BallByBallExplorer
          matchId={matchId}
          innings={innings}
          selectedInningsNumber={selectedInnings}
          onChangeInnings={setSelectedInnings}
          onOpenOverTab={() => setTab('overs')}
        />
      )}

      {/* Tab 4b: Weather & Conditions */}
      {tab === 'weather' && <MatchWeatherPanel matchId={matchId} />}

      {/* Tab 5: Playing XI */}
      {tab === 'xi' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-semibold text-sm">Lineups</h3>
            <span className="text-xs px-2 py-0.5 bg-gray-100 border rounded">{lineups?.lineupStatus ?? 'NOT_ANNOUNCED'}</span>
          </div>
          {!lineups || (lineups.team1Lineup.length === 0 && lineups.team2Lineup.length === 0) ? (
            <EmptyState message="Playing XI not announced" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                { name: m.team1.name, players: lineups.team1Lineup },
                { name: m.team2.name, players: lineups.team2Lineup },
              ].map((team) => (
                <div key={team.name} className="border rounded p-3 space-y-2">
                  <h4 className="font-semibold text-sm border-b pb-1">{team.name}</h4>
                  {team.players.map((l: any) => (
                    <div key={l.id} className="flex items-center justify-between text-xs py-1 border-b last:border-0">
                      <div className="flex items-center gap-2">
                        <PlayerAvatar name={l.player.fullName ?? l.player.name} imageUrl={l.player.imageUrl} size={28} />
                        <div>
                          <button onClick={() => onSelectPlayer(l.player.id)} className="font-medium text-blue-700 hover:underline">
                            {l.player.fullName ?? l.player.name}
                          </button>
                          <div className="text-[11px] text-gray-500">
                            {l.player.role ?? 'Role N/A'}
                            {l.player.battingStyle ? ` • ${l.player.battingStyle}` : ''}
                            {l.player.bowlingStyle ? ` • ${l.player.bowlingStyle}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex gap-1">
                        {l.isCaptain && <span className="px-1.5 py-0.5 bg-blue-100 text-blue-800 rounded">C</span>}
                        {l.isWicketkeeper && <span className="px-1.5 py-0.5 bg-green-100 text-green-800 rounded">WK</span>}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 6: Match Information */}
      {tab === 'info' && (
        <div className="bg-white border border-gray-200 rounded p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
          <div><strong>Match ID:</strong> {m.id} (External: {m.externalMatchId})</div>
          <div><strong>Data Source:</strong> {m.source?.name ?? 'Cricsheet'}</div>
          <div><strong>Format:</strong> {m.format} ({m.matchType})</div>
          <div><strong>Gender:</strong> {m.gender}</div>
          <div><strong>Toss Winner:</strong> {m.tossWinner?.name ?? 'Unavailable'}</div>
          <div><strong>Toss Decision:</strong> {m.tossDecision ?? 'Unavailable'}</div>
          <div><strong>Umpires:</strong> {m.umpires ?? 'Unavailable'}</div>
          <div><strong>Match Referee:</strong> {m.referee ?? 'Unavailable'}</div>
          <div><strong>Player of the Match:</strong> {m.playerOfMatch ?? 'Unavailable'}</div>
          <div><strong>Official Result:</strong> {formatResult()}</div>
        </div>
      )}
    </div>
  );
}
