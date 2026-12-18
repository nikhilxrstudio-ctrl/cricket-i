import React, { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, apiPost } from '../api/client';
import { EmptyState, ErrorState, LoadingState, StatCard } from './States';

interface InningsOption {
  id: number;
  inningsNumber: number;
  battingTeam: { name: string };
}

interface DeliveryRow {
  id: string;
  sequenceNumber: number;
  overNumber: number;
  displayOverNumber: number;
  deliveryNumber: number;
  isLegalDelivery: boolean;
  overBallNotation: string;
  batter: { id: number; name: string };
  nonStriker: { id: number; name: string } | null;
  bowler: { id: number; name: string };
  runsBatter: number;
  runsExtras: number;
  runsTotal: number;
  extrasBreakdown: {
    wides: number;
    noballs: number;
    byes: number;
    legbyes: number;
    penalty: number;
    label: string | null;
  };
  isBoundary: boolean;
  isWicket: boolean;
  wicket: {
    kind: string | null;
    playerOutId: number | null;
    playerOutName: string | null;
    fielderName: string | null;
  } | null;
  cumulativeRuns: number;
  cumulativeWickets: number;
  scoreText: string;
}

interface DeliveryDetail extends DeliveryRow {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  format: string;
  previousDeliveryId: string | null;
  nextDeliveryId: string | null;
  commentary: string;
}

interface InningsSummaryResponse {
  totalRuns: number;
  totalWickets: number;
  oversBowled: number;
  legalBalls: number;
  runRate: number;
  totalBoundaries: number;
  fours: number;
  sixes: number;
  extras: { total: number; wides: number; noballs: number; byes: number; legbyes: number; penalty: number };
  penaltyNote: string;
  wicketTimeline: Array<{
    deliveryId: string;
    over: number;
    score: string;
    batterOut: string;
    kind: string | null;
    bowler: string;
  }>;
  overProgression: Array<{ over: number; runs: number; wickets: number; cumulativeRuns: number }>;
}

export function BallByBallExplorer({
  matchId,
  innings,
  selectedInningsNumber,
  onChangeInnings,
  onOpenOverTab,
}: {
  matchId: number;
  innings: InningsOption[];
  selectedInningsNumber: number;
  onChangeInnings: (n: number) => void;
  onOpenOverTab?: () => void;
}) {
  const activeInn = innings.find((i) => i.inningsNumber === selectedInningsNumber) ?? innings[0];
  const inningsId = activeInn?.id;

  const [summary, setSummary] = useState<InningsSummaryResponse | null>(null);
  const [filterOpts, setFilterOpts] = useState<{
    batters: Array<{ id: number; name: string }>;
    bowlers: Array<{ id: number; name: string }>;
    overs: number[];
  }>({ batters: [], bowlers: [], overs: [] });

  // Filters (backend query params)
  const [batterId, setBatterId] = useState('');
  const [bowlerId, setBowlerId] = useState('');
  const [overNumber, setOverNumber] = useState('');
  const [wicketsOnly, setWicketsOnly] = useState(false);
  const [boundariesOnly, setBoundariesOnly] = useState(false);
  const [extrasOnly, setExtrasOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedDetail, setSelectedDetail] = useState<DeliveryDetail | null>(null);

  const [aiQuestion, setAiQuestion] = useState('Which deliveries resulted in wickets?');
  const [aiAnswer, setAiAnswer] = useState<{ answer: string; providerUsed: string } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load summary and filter options on innings change
  useEffect(() => {
    if (!inningsId) return;
    setBatterId('');
    setBowlerId('');
    setOverNumber('');
    setWicketsOnly(false);
    setBoundariesOnly(false);
    setExtrasOnly(false);
    setPage(1);
    setSelectedDetail(null);

    apiGet<InningsSummaryResponse>('/analytics/ball-by-ball/summary', { matchId, inningsId })
      .then(setSummary)
      .catch(() => {});
    apiGet<typeof filterOpts>('/analytics/ball-by-ball/filters', { matchId, inningsId })
      .then(setFilterOpts)
      .catch(() => {});
  }, [matchId, inningsId]);

  // Load deliveries from backend whenever filters or page change
  useEffect(() => {
    if (!inningsId) return;
    setLoading(true);
    setError(null);
    apiGet<{ data: DeliveryRow[]; meta: { total: number; totalPages: number } }>(
      `/matches/${matchId}/innings/${inningsId}/deliveries`,
      {
        batterId,
        bowlerId,
        overNumber,
        wicketsOnly: wicketsOnly ? 'true' : undefined,
        boundariesOnly: boundariesOnly ? 'true' : undefined,
        extrasOnly: extrasOnly ? 'true' : undefined,
        page,
        limit: 50,
      },
    )
      .then((res) => {
        setDeliveries(res.data);
        setTotal(res.meta.total);
        setTotalPages(res.meta.totalPages);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [matchId, inningsId, batterId, bowlerId, overNumber, wicketsOnly, boundariesOnly, extrasOnly, page]);

  const openDeliveryDetail = (deliveryId: string) => {
    if (!inningsId) return;
    apiGet<DeliveryDetail>(`/matches/${matchId}/innings/${inningsId}/deliveries/${deliveryId}`)
      .then(setSelectedDetail)
      .catch((e) => setError(e.message));
  };

  const askAi = (qText?: string) => {
    if (!inningsId) return;
    const q = (qText ?? aiQuestion).trim();
    if (!q) return;
    if (qText) setAiQuestion(qText);
    setAiLoading(true);
    apiPost<{ answer: string; providerUsed: string }>('/ai/ask', {
      question: q,
      matchId,
      inningsId,
      overNumber: overNumber ? Number(overNumber) : undefined,
      deliveryId: selectedDetail?.id,
    })
      .then(setAiAnswer)
      .catch((e) => setError(e.message))
      .finally(() => setAiLoading(false));
  };

  if (!activeInn) {
    return <EmptyState message="No innings recorded for this match." />;
  }

  return (
    <div className="space-y-4">
      {/* Innings Selector & Summary */}
      <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-gray-600">Select Innings:</span>
            {innings.map((inn) => (
              <button
                key={inn.id}
                onClick={() => onChangeInnings(inn.inningsNumber)}
                className={`px-3 py-1 rounded text-xs font-medium ${
                  inn.inningsNumber === selectedInningsNumber
                    ? 'bg-blue-700 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                Innings {inn.inningsNumber} ({inn.battingTeam.name})
              </button>
            ))}
          </div>
          {onOpenOverTab && (
            <button onClick={onOpenOverTab} className="text-xs text-blue-700 hover:underline">
              Open Over-by-Over Analytics →
            </button>
          )}
        </div>

        {summary && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              <StatCard label="Score" value={`${summary.totalRuns}/${summary.totalWickets}`} />
              <StatCard label="Overs" value={summary.oversBowled} />
              <StatCard label="Run Rate" value={summary.runRate} />
              <StatCard label="Boundaries (4s/6s)" value={`${summary.totalBoundaries} (${summary.fours}/${summary.sixes})`} />
              <StatCard label="Extras" value={summary.extras.total} />
              <StatCard label="Wickets Timeline" value={summary.wicketTimeline.length} />
            </div>
            <div className="text-[11px] text-gray-500">
              Extras: w {summary.extras.wides}, nb {summary.extras.noballs}, b {summary.extras.byes}, lb {summary.extras.legbyes}, pen {summary.extras.penalty} • {summary.penaltyNote}
            </div>
            {summary.overProgression.length > 0 && (
              <div className="h-44 pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={summary.overProgression}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="over" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="cumulativeRuns" stroke="#1d4ed8" name="Cumulative Runs" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </>
        )}
      </div>

      {/* Filters & Over Navigation */}
      <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <select
            value={batterId}
            onChange={(e) => {
              setBatterId(e.target.value);
              setPage(1);
            }}
            className="border rounded px-2 py-1.5 text-xs"
          >
            <option value="">All Batters</option>
            {filterOpts.batters.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select
            value={bowlerId}
            onChange={(e) => {
              setBowlerId(e.target.value);
              setPage(1);
            }}
            className="border rounded px-2 py-1.5 text-xs"
          >
            <option value="">All Bowlers</option>
            {filterOpts.bowlers.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            <button
              disabled={!overNumber || Number(overNumber) <= 1}
              onClick={() => {
                setOverNumber(String(Math.max(1, Number(overNumber) - 1)));
                setPage(1);
              }}
              className="px-2 py-1.5 border rounded text-xs disabled:opacity-40"
            >
              Prev
            </button>
            <select
              value={overNumber}
              onChange={(e) => {
                setOverNumber(e.target.value);
                setPage(1);
              }}
              className="border rounded px-2 py-1.5 text-xs flex-1"
            >
              <option value="">All Overs</option>
              {filterOpts.overs.map((ov) => (
                <option key={ov} value={ov}>Over {ov}</option>
              ))}
            </select>
            <button
              disabled={filterOpts.overs.length === 0 || (overNumber !== '' && Number(overNumber) >= filterOpts.overs[filterOpts.overs.length - 1])}
              onClick={() => {
                const next = overNumber ? Number(overNumber) + 1 : filterOpts.overs[0];
                setOverNumber(String(next));
                setPage(1);
              }}
              className="px-2 py-1.5 border rounded text-xs disabled:opacity-40"
            >
              Next
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={wicketsOnly} onChange={(e) => { setWicketsOnly(e.target.checked); setPage(1); }} />
              Wickets
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={boundariesOnly} onChange={(e) => { setBoundariesOnly(e.target.checked); setPage(1); }} />
              Boundaries
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={extrasOnly} onChange={(e) => { setExtrasOnly(e.target.checked); setPage(1); }} />
              Extras
            </label>
          </div>
        </div>
        <div className="text-xs text-gray-500">
          Showing {deliveries.length} of {total} deliveries (Page {page} of {totalPages})
        </div>
      </div>

      {error && <ErrorState message={error} />}

      {/* Delivery Detail Drawer / Panel */}
      {selectedDetail && (
        <div className="bg-blue-50 border border-blue-200 rounded p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <div className="font-semibold text-sm text-blue-900">
              Delivery Detail — Ball {selectedDetail.overBallNotation} (Seq #{selectedDetail.sequenceNumber}) • Score {selectedDetail.scoreText}
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={!selectedDetail.previousDeliveryId}
                onClick={() => selectedDetail.previousDeliveryId && openDeliveryDetail(selectedDetail.previousDeliveryId)}
                className="px-2 py-1 bg-white border rounded disabled:opacity-40"
              >
                ← Prev Ball
              </button>
              <button
                disabled={!selectedDetail.nextDeliveryId}
                onClick={() => selectedDetail.nextDeliveryId && openDeliveryDetail(selectedDetail.nextDeliveryId)}
                className="px-2 py-1 bg-white border rounded disabled:opacity-40"
              >
                Next Ball →
              </button>
              <button onClick={() => setSelectedDetail(null)} className="px-2 py-1 bg-white border rounded">
                Close
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <div><strong>Batter:</strong> {selectedDetail.batter.name}</div>
            <div><strong>Non-Striker:</strong> {selectedDetail.nonStriker?.name ?? 'Not available in source'}</div>
            <div><strong>Bowler:</strong> {selectedDetail.bowler.name}</div>
            <div><strong>Legal Ball:</strong> {selectedDetail.isLegalDelivery ? 'Yes' : 'No (illegal delivery)'}</div>
            <div><strong>Runs Breakdown:</strong> {selectedDetail.runsTotal} total ({selectedDetail.runsBatter} batter, {selectedDetail.runsExtras} extras)</div>
            <div><strong>Extras:</strong> {selectedDetail.extrasBreakdown.label ?? 'None'}</div>
            <div><strong>Wicket:</strong> {selectedDetail.wicket ? `${selectedDetail.wicket.playerOutName} (${selectedDetail.wicket.kind})` : 'No wicket'}</div>
            <div><strong>Fielder:</strong> {selectedDetail.wicket ? selectedDetail.wicket.fielderName : 'N/A'}</div>
          </div>
        </div>
      )}

      {/* Delivery Timeline Table */}
      {loading ? (
        <LoadingState />
      ) : deliveries.length === 0 ? (
        <EmptyState message="No deliveries matched the selected filters." />
      ) : (
        <div className="bg-white border border-gray-200 rounded overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b bg-gray-50 text-gray-600">
              <tr>
                <th className="p-2">Over.Ball</th>
                <th className="p-2">Batter (Non-Striker)</th>
                <th className="p-2">Bowler</th>
                <th className="p-2 text-right">Runs</th>
                <th className="p-2">Extras</th>
                <th className="p-2">Wicket</th>
                <th className="p-2 text-right">Score</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr
                  key={d.id}
                  onClick={() => openDeliveryDetail(d.id)}
                  className={`border-b cursor-pointer hover:bg-gray-50 ${
                    d.isWicket ? 'bg-red-50/70' : d.isBoundary ? 'bg-blue-50/50' : ''
                  }`}
                >
                  <td className="p-2 font-mono font-semibold">{d.overBallNotation}</td>
                  <td className="p-2">
                    <span className="font-medium">{d.batter.name}</span>
                    {d.nonStriker && <span className="text-gray-400"> ({d.nonStriker.name})</span>}
                  </td>
                  <td className="p-2">{d.bowler.name}</td>
                  <td className="p-2 text-right font-semibold">
                    {d.runsTotal}
                    {d.isBoundary && (
                      <span className="ml-1 px-1 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px]">
                        {d.runsBatter === 6 ? '6' : '4'}
                      </span>
                    )}
                  </td>
                  <td className="p-2 text-gray-600">{d.extrasBreakdown.label ?? '—'}</td>
                  <td className="p-2">
                    {d.wicket ? (
                      <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-medium">
                        {d.wicket.kind} ({d.wicket.playerOutName})
                        {d.wicket.fielderName ? ` • ${d.wicket.fielderName}` : ''}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="p-2 text-right font-semibold">{d.scoreText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex justify-between items-center text-xs">
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-3 py-1 border rounded bg-white disabled:opacity-40"
          >
            Previous Page
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1 border rounded bg-white disabled:opacity-40"
          >
            Next Page
          </button>
        </div>
      )}

      {/* AI Delivery Intelligence */}
      <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
        <h4 className="text-sm font-semibold">AI Delivery Intelligence (Innings Grounded)</h4>
        <div className="flex flex-wrap gap-2">
          {[
            'Which deliveries resulted in wickets?',
            'Which bowler delivered the most dot balls in this innings?',
            'Summarize the scoring pattern in this innings.',
            ...(overNumber ? ['What happened in this over?'] : []),
            ...(selectedDetail ? ['Explain the dismissal on the selected delivery.'] : []),
          ].map((preset) => (
            <button
              key={preset}
              onClick={() => askAi(preset)}
              className="px-2.5 py-1 rounded border border-gray-200 text-xs hover:bg-gray-50"
            >
              {preset}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={aiQuestion}
            onChange={(e) => setAiQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && askAi()}
            className="border rounded px-3 py-1.5 text-xs flex-1"
            placeholder="Ask about wickets, dot balls, scoring pattern, or selected over/ball..."
          />
          <button
            onClick={() => askAi()}
            disabled={aiLoading}
            className="bg-blue-700 text-white text-xs px-4 py-1.5 rounded disabled:opacity-50"
          >
            {aiLoading ? 'Analyzing...' : 'Ask AI'}
          </button>
        </div>
        {aiAnswer && (
          <div className="text-xs bg-gray-50 border rounded p-3 space-y-1">
            <div className="text-gray-500">Engine: {aiAnswer.providerUsed}</div>
            <div className="text-gray-900">{aiAnswer.answer}</div>
          </div>
        )}
      </div>
    </div>
  );
}
