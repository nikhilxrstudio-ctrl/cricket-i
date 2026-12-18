import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, apiPost } from '../api/client';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

interface AccuracyOverview {
  totalEvaluated: number;
  message?: string;
  overallAccuracyPct: number | null;
  baselineAccuracyPct: number | null;
  avgLogLoss: number | null;
  baselineLogLoss: number | null;
  avgBrierScore: number | null;
  baselineBrierScore: number | null;
  byFormat: Array<{
    format: string;
    evaluated: number;
    accuracyPct: number;
    baselineAccuracyPct: number;
    avgLogLoss: number;
    avgBrierScore: number;
  }>;
  recentEvaluations: Array<{
    evaluationId: number;
    matchId: number;
    matchDate: string;
    teams: string;
    format: string;
    teamAProb: number;
    teamBProb: number;
    actualResult: string;
    correctOutcome: boolean;
    logLoss: number;
    brierScore: number;
  }>;
}

export function PredictionAccuracyPage() {
  const [data, setData] = useState<AccuracyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    apiGet<AccuracyOverview>('/predictions/accuracy/overview')
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const runBacktest = () => {
    setRunning(true);
    apiPost<AccuracyOverview>('/predictions/backtest?limit=80', {})
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setRunning(false));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Prediction Accuracy &amp; Historical Backtesting</h2>
          <p className="text-xs text-gray-500">
            Pre-match strict evaluation (`match_date &lt; target`) vs 12-month win-rate baseline
          </p>
        </div>
        <button
          onClick={runBacktest}
          disabled={running}
          className="px-4 py-1.5 rounded bg-blue-700 text-white text-xs font-medium disabled:opacity-50"
        >
          {running ? 'Running Backtest...' : 'Run / Update Historical Backtest (80 Matches)'}
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {loading && <LoadingState />}

      {!loading && data && data.totalEvaluated === 0 && (
        <EmptyState message={data.message || 'No evaluated predictions yet. Click Run Historical Backtest above.'} />
      )}

      {!loading && data && data.totalEvaluated > 0 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Predictions Evaluated" value={data.totalEvaluated} />
            <StatCard label="Model vs Baseline Acc" value={`${data.overallAccuracyPct}% vs ${data.baselineAccuracyPct}%`} />
            <StatCard label="Log Loss (Model / Base)" value={`${data.avgLogLoss} / ${data.baselineLogLoss}`} />
            <StatCard label="Brier Score (Model / Base)" value={`${data.avgBrierScore} / ${data.baselineBrierScore}`} />
          </div>

          {data.byFormat.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
              <h3 className="text-sm font-semibold">Accuracy by Format (Model vs Baseline)</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.byFormat}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="format" />
                    <YAxis domain={[0, 100]} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="accuracyPct" fill="#1d4ed8" name="Model Accuracy %" />
                    <Bar dataKey="baselineAccuracyPct" fill="#94a3b8" name="Baseline Accuracy %" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
            <h3 className="text-sm font-semibold mb-2">Recent Backtested Matches</h3>
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-gray-50">
                <tr>
                  <th className="p-2">Date</th>
                  <th className="p-2">Match</th>
                  <th className="p-2">Format</th>
                  <th className="p-2 text-right">Model Prob</th>
                  <th className="p-2">Actual Result</th>
                  <th className="p-2">Outcome</th>
                  <th className="p-2 text-right">Log Loss</th>
                  <th className="p-2 text-right">Brier</th>
                </tr>
              </thead>
              <tbody>
                {data.recentEvaluations.map((e) => (
                  <tr key={e.evaluationId} className="border-b">
                    <td className="p-2">{e.matchDate}</td>
                    <td className="p-2 font-medium">{e.teams}</td>
                    <td className="p-2">{e.format}</td>
                    <td className="p-2 text-right">{e.teamAProb}% / {e.teamBProb}%</td>
                    <td className="p-2">{e.actualResult}</td>
                    <td className="p-2">
                      <span className={`px-1.5 py-0.5 rounded font-semibold ${e.correctOutcome ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                        {e.correctOutcome ? 'Correct' : 'Miss'}
                      </span>
                    </td>
                    <td className="p-2 text-right">{e.logLoss}</td>
                    <td className="p-2 text-right">{e.brierScore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
