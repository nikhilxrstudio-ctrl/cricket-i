import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet } from '../api/client';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

interface MatchOption {
  id: number;
  matchDate: string;
  format: string;
  team1: { name: string };
  team2: { name: string };
  innings?: Array<{ inningsNumber: number }>;
}

interface OverRow {
  overNumber: number;
  runs: number;
  cumulativeRuns: number;
  wickets: number;
  legalDeliveries: number;
  extras: number;
  boundaries: number;
  dotBalls: number;
  runRate: number;
  bowlers?: string[];
  batters?: string[];
}

interface DeliveryRow {
  id: string;
  overNumber: number;
  deliveryNumber: number;
  runsBatter: number;
  runsExtras: number;
  runsTotal: number;
  isWicket: boolean;
  wicketKind?: string | null;
  batter: { name: string };
  bowler: { name: string };
}

export function OverAnalysisPage() {
  const [matches, setMatches] = useState<MatchOption[]>([]);
  const [matchId, setMatchId] = useState<number | ''>('');
  const [inningsNumber, setInningsNumber] = useState(1);
  const [overs, setOvers] = useState<OverRow[]>([]);
  const [selectedOver, setSelectedOver] = useState<number | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ data: MatchOption[] }>('/matches/past', { limit: 30 }).then((r) => {
      const playable = r.data.filter((m) => !m.innings || m.innings.length > 0);
      setMatches(playable);
      if (playable.length > 0) setMatchId(playable[0].id);
    });
  }, []);

  useEffect(() => {
    if (!matchId) return;
    setLoading(true);
    setError(null);
    setSelectedOver(null);
    setDeliveries([]);
    apiGet<{ overs: OverRow[] }>('/analytics/over-by-over', { matchId, inningsNumber })
      .then((res) => setOvers(res.overs))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [matchId, inningsNumber]);

  const inspectOver = (overNum: number) => {
    if (!matchId) return;
    setSelectedOver(overNum);
    apiGet<{ data: DeliveryRow[] }>(`/matches/${matchId}/deliveries`, {
      inningsNumber,
      overNumber: overNum,
      limit: 50,
    }).then((r) => setDeliveries(r.data));
  };

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Over-by-Over Analysis</h2>

      <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Match</label>
          <select value={matchId} onChange={(e) => setMatchId(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm w-80">
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.matchDate.slice(0, 10)} — {m.team1.name} vs {m.team2.name} ({m.format})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Innings</label>
          <select value={inningsNumber} onChange={(e) => setInningsNumber(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm">
            <option value={1}>Innings 1</option>
            <option value={2}>Innings 2</option>
            <option value={3}>Innings 3</option>
            <option value={4}>Innings 4</option>
          </select>
        </div>
      </div>

      {error && <ErrorState message={error} />}
      {loading && <LoadingState />}
      {!loading && !error && overs.length === 0 && <EmptyState />}

      {!loading && overs.length > 0 && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-gray-200 rounded p-4">
              <h3 className="text-sm font-semibold mb-3">Runs per Over</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={overs}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="overNumber" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="runs" fill="#1d4ed8" name="Runs" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded p-4">
              <h3 className="text-sm font-semibold mb-3">Cumulative Runs Progression</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={overs}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="overNumber" />
                    <YAxis />
                    <Tooltip />
                    <Line type="monotone" dataKey="cumulativeRuns" stroke="#0f766e" strokeWidth={2} name="Total Runs" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
            <h3 className="text-sm font-semibold mb-3">Over Breakdown (Click an over to inspect deliveries)</h3>
            <table className="w-full text-sm text-left">
              <thead className="border-b text-xs text-gray-500">
                <tr>
                  <th className="py-2">Over</th>
                  <th className="py-2">Bowler(s)</th>
                  <th className="py-2">Batter(s)</th>
                  <th className="py-2">Runs</th>
                  <th className="py-2">Cumulative</th>
                  <th className="py-2">Wickets</th>
                  <th className="py-2">Legal Balls</th>
                  <th className="py-2">Extras</th>
                  <th className="py-2">Dots</th>
                  <th className="py-2">Run Rate</th>
                </tr>
              </thead>
              <tbody>
                {overs.map((o) => (
                  <tr
                    key={o.overNumber}
                    onClick={() => inspectOver(o.overNumber)}
                    className={`border-b last:border-0 cursor-pointer hover:bg-blue-50 ${selectedOver === o.overNumber ? 'bg-blue-50 font-semibold' : ''}`}
                  >
                    <td className="py-1.5">Over {o.overNumber + 1}</td>
                    <td className="py-1.5 text-xs">{o.bowlers?.join(', ') ?? '—'}</td>
                    <td className="py-1.5 text-xs">{o.batters?.join(', ') ?? '—'}</td>
                    <td className="py-1.5">{o.runs}</td>
                    <td className="py-1.5">{o.cumulativeRuns}</td>
                    <td className="py-1.5">{o.wickets}</td>
                    <td className="py-1.5">{o.legalDeliveries}</td>
                    <td className="py-1.5">{o.extras}</td>
                    <td className="py-1.5">{o.dotBalls}</td>
                    <td className="py-1.5">{o.runRate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedOver !== null && (
            <div className="bg-white border border-gray-300 rounded p-4 overflow-x-auto">
              <h3 className="text-sm font-semibold mb-2">Deliveries in Over {selectedOver + 1}</h3>
              <table className="w-full text-xs text-left">
                <thead className="border-b text-gray-500">
                  <tr>
                    <th className="py-1.5">Ball</th>
                    <th className="py-1.5">Batter</th>
                    <th className="py-1.5">Bowler</th>
                    <th className="py-1.5">Batter Runs</th>
                    <th className="py-1.5">Extras</th>
                    <th className="py-1.5">Total</th>
                    <th className="py-1.5">Wicket</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((d) => (
                    <tr key={d.id} className="border-b last:border-0">
                      <td className="py-1">{d.overNumber}.{d.deliveryNumber}</td>
                      <td className="py-1">{d.batter.name}</td>
                      <td className="py-1">{d.bowler.name}</td>
                      <td className="py-1">{d.runsBatter}</td>
                      <td className="py-1">{d.runsExtras}</td>
                      <td className="py-1 font-medium">{d.runsTotal}</td>
                      <td className="py-1">{d.isWicket ? d.wicketKind ?? 'Wicket' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
