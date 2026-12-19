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
  const [mlModels, setMlModels] = useState<any>(null);
  const [coverage, setCoverage] = useState<any>(null);
  const [experiments, setExperiments] = useState<any>(null);
  const [registry, setRegistry] = useState<any[]>([]);
  const [newsItems, setNewsItems] = useState<any[]>([]);
  const [refreshingNews, setRefreshingNews] = useState(false);
  const [trainingMl, setTrainingMl] = useState(false);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet<AccuracyOverview>('/predictions/accuracy/overview'),
      apiGet<any>('/predictions/models').catch(() => null),
      apiGet<any>('/predictions/coverage').catch(() => null),
      apiGet<any>('/predictions/experiments').catch(() => null),
      apiGet<any[]>('/predictions/models/registry').catch(() => []),
      apiGet<any[]>('/predictions/news?limit=8').catch(() => []),
    ])
      .then(([acc, ml, cov, exp, reg, news]) => {
        setData(acc);
        setMlModels(ml);
        setCoverage(cov);
        setExperiments(exp);
        setRegistry(Array.isArray(reg) ? reg : []);
        setNewsItems(Array.isArray(news) ? news : []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  const activateModel = (modelId: number) => {
    apiPost<any[]>(`/predictions/models/${modelId}/activate`, {})
      .then((reg) => setRegistry(Array.isArray(reg) ? reg : []))
      .catch((e) => setError(e.message));
  };

  const refreshNews = () => {
    setRefreshingNews(true);
    apiPost<any>('/predictions/news/refresh', {})
      .then(() => apiGet<any[]>('/predictions/news?limit=8'))
      .then((news) => setNewsItems(Array.isArray(news) ? news : []))
      .catch((e) => setError(e.message))
      .finally(() => setRefreshingNews(false));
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

  const retrainMl = () => {
    setTrainingMl(true);
    apiPost<any>('/predictions/train-ml', {})
      .then((res) => setMlModels({ available: true, ...res }))
      .catch((e) => setError(e.message))
      .finally(() => setTrainingMl(false));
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

      {/* Python Chronological ML Model Comparison */}
      {mlModels?.available && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                Python Chronological ML Evaluation ({mlModels.dataset?.totalDecidedMatches?.toLocaleString()} Decided Matches)
              </h3>
              <p className="text-xs text-gray-500">
                Train: {mlModels.dataset?.trainMatches} ({mlModels.dataset?.trainDateRange?.[0]} to {mlModels.dataset?.trainDateRange?.[1]}) •
                Out-of-Sample Test: {mlModels.dataset?.testMatches} ({mlModels.dataset?.testDateRange?.[0]} to {mlModels.dataset?.testDateRange?.[1]}) •
                Best Model: <strong>{mlModels.bestModel}</strong>
              </p>
            </div>
            <button
              onClick={retrainMl}
              disabled={trainingMl}
              className="px-3 py-1 rounded border border-gray-300 bg-white text-xs font-medium disabled:opacity-50"
            >
              {trainingMl ? 'Training ML...' : 'Retrain & Backtest Python ML'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-gray-50">
                <tr>
                  <th className="p-2">Model</th>
                  <th className="p-2 text-right">Out-of-Sample Acc</th>
                  <th className="p-2 text-right">Log Loss</th>
                  <th className="p-2 text-right">Brier Score</th>
                  <th className="p-2 text-right">Calibration (ECE)</th>
                  <th className="p-2 text-right">Test Samples</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(mlModels.modelComparison || {}).map(([name, m]: [string, any]) => (
                  <tr key={name} className="border-b last:border-0">
                    <td className="p-2 font-medium">{name}</td>
                    <td className="p-2 text-right">{(m.accuracy * 100).toFixed(2)}%</td>
                    <td className="p-2 text-right">{m.logLoss}</td>
                    <td className="p-2 text-right">{m.brierScore}</td>
                    <td className="p-2 text-right">{m.ece}</td>
                    <td className="p-2 text-right">{m.samples}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {mlModels.scoreRegressionMetrics?.mae !== undefined && (
            <div className="text-xs text-gray-700 bg-gray-50 border rounded p-2.5">
              <strong>1st Innings Score Regression (Ridge):</strong> MAE {mlModels.scoreRegressionMetrics.mae} runs • RMSE {mlModels.scoreRegressionMetrics.rmse} runs ({mlModels.scoreRegressionMetrics.samples} test matches) • {mlModels.leakageCheck}
            </div>
          )}
        </div>
      )}

      {/* Historical Data Coverage (2001-2026) */}
      {coverage && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold">Historical Cricket Data Coverage (2001–2026 Expansion)</h3>
            <p className="text-xs text-gray-500">{coverage.coverageNote}</p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Total Matches in DB" value={coverage.totalMatches?.toLocaleString()} />
            <StatCard label="Ball-by-Ball Deliveries" value={coverage.totalDeliveries?.toLocaleString()} />
            <StatCard label="Batting Scorecards" value={coverage.totalBattingScorecards?.toLocaleString()} />
            <StatCard label="Formats Covered" value={coverage.byFormat?.length ?? 0} />
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {(coverage.byYear || []).map((y: any) => (
              <span key={y.yr} className="px-2.5 py-1 rounded bg-gray-50 border border-gray-200">
                <strong>{y.yr}:</strong> {y.cnt.toLocaleString()} matches
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Task 16: Feature Ablation, 6-Window & Format-Specific Experiments */}
      {experiments?.available && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
          <h3 className="text-sm font-semibold">
            Feature Ablation, 6-Window &amp; Format-Specific ML Experiments ({experiments.testSamples?.toLocaleString()} Out-of-Sample Matches)
          </h3>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="overflow-x-auto">
              <div className="text-xs font-semibold text-gray-600 mb-1">Feature Ablation (Exp A → D)</div>
              <table className="w-full text-xs text-left">
                <thead className="border-b bg-gray-50">
                  <tr>
                    <th className="p-1.5">Experiment</th>
                    <th className="p-1.5 text-right">Feats</th>
                    <th className="p-1.5 text-right">Acc</th>
                    <th className="p-1.5 text-right">LogLoss</th>
                    <th className="p-1.5 text-right">ECE</th>
                  </tr>
                </thead>
                <tbody>
                  {(experiments.ablationExperiments || []).map((e: any) => (
                    <tr key={e.experiment} className="border-b last:border-0">
                      <td className="p-1.5 font-medium">{e.experiment}</td>
                      <td className="p-1.5 text-right">{e.featureCount}</td>
                      <td className="p-1.5 text-right">{(e.accuracy * 100).toFixed(2)}%</td>
                      <td className="p-1.5 text-right">{e.logLoss}</td>
                      <td className="p-1.5 text-right">{e.ece}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto">
              <div className="text-xs font-semibold text-gray-600 mb-1">6-Window Historical Sensitivity</div>
              <table className="w-full text-xs text-left">
                <thead className="border-b bg-gray-50">
                  <tr>
                    <th className="p-1.5">Training Window</th>
                    <th className="p-1.5 text-right">Train N</th>
                    <th className="p-1.5 text-right">Acc</th>
                    <th className="p-1.5 text-right">LogLoss</th>
                    <th className="p-1.5 text-right">ECE</th>
                  </tr>
                </thead>
                <tbody>
                  {(experiments.windowComparison6 || []).map((w: any) => (
                    <tr key={w.window} className="border-b last:border-0">
                      <td className="p-1.5 font-medium">{w.window}</td>
                      <td className="p-1.5 text-right">{w.trainSamples?.toLocaleString()}</td>
                      <td className="p-1.5 text-right">{(w.accuracy * 100).toFixed(2)}%</td>
                      <td className="p-1.5 text-right">{w.logLoss}</td>
                      <td className="p-1.5 text-right">{w.ece}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="border rounded p-3 space-y-1">
              <div className="font-semibold text-gray-700">Format-Specific Separate Models</div>
              {(experiments.formatSpecificModels || []).map((f: any) => (
                <div key={f.format} className="flex justify-between border-b last:border-0 py-1">
                  <span><strong>{f.format}</strong> (train {f.trainSamples?.toLocaleString()} / test {f.samples?.toLocaleString()})</span>
                  <span>Acc {(f.accuracy * 100).toFixed(2)}% • LogLoss {f.logLoss}</span>
                </div>
              ))}
            </div>
            <div className="border rounded p-3 space-y-1">
              <div className="font-semibold text-gray-700">Confidence Band Calibration</div>
              {(experiments.confidenceBandCalibration || []).map((b: any) => (
                <div key={b.band} className="flex justify-between border-b last:border-0 py-1">
                  <span><strong>{b.band}</strong> ({b.samples?.toLocaleString()} matches)</span>
                  <span>Avg Conf {b.avgConfidencePct}% → Observed {b.observedAccuracyPct}%</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Model Registry & Rollback */}
      {registry.length > 0 && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-2 overflow-x-auto">
          <h3 className="text-sm font-semibold">Validated Model Registry &amp; Activation</h3>
          <table className="w-full text-xs text-left">
            <thead className="border-b bg-gray-50">
              <tr>
                <th className="p-1.5">Model</th>
                <th className="p-1.5">Version</th>
                <th className="p-1.5">Window</th>
                <th className="p-1.5 text-right">Acc</th>
                <th className="p-1.5 text-right">LogLoss</th>
                <th className="p-1.5">Status</th>
                <th className="p-1.5">Action</th>
              </tr>
            </thead>
            <tbody>
              {registry.map((r: any) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-1.5 font-medium">{r.modelName}</td>
                  <td className="p-1.5">{r.version}</td>
                  <td className="p-1.5">{r.trainingWindow}</td>
                  <td className="p-1.5 text-right">{(r.accuracy * 100).toFixed(2)}%</td>
                  <td className="p-1.5 text-right">{r.logLoss}</td>
                  <td className="p-1.5">
                    <span className={`px-1.5 py-0.5 rounded font-semibold ${r.isActive ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                      {r.isActive ? 'ACTIVE' : 'STANDBY'}
                    </span>
                  </td>
                  <td className="p-1.5">
                    {!r.isActive && (
                      <button
                        onClick={() => activateModel(r.id)}
                        className="px-2 py-0.5 rounded border border-gray-300 bg-white hover:bg-gray-50"
                      >
                        Activate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Permitted Cricket News Intelligence */}
      <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
        <div className="flex justify-between items-center">
          <div>
            <h3 className="text-sm font-semibold">Latest Cricket News (BBC Sport Cricket RSS)</h3>
            <p className="text-xs text-gray-500">Permitted RSS headlines, links, and timestamps only — never scraped from restricted sites.</p>
          </div>
          <button
            onClick={refreshNews}
            disabled={refreshingNews}
            className="px-3 py-1 rounded border border-gray-300 bg-white text-xs font-medium disabled:opacity-50"
          >
            {refreshingNews ? 'Refreshing...' : 'Refresh News'}
          </button>
        </div>
        <div className="divide-y text-xs">
          {newsItems.length === 0 ? (
            <div className="py-2 text-gray-500">No cricket news items stored yet. Click Refresh News.</div>
          ) : (
            newsItems.map((n: any) => (
              <div key={n.id} className="py-2 flex flex-wrap justify-between gap-2">
                <div>
                  <a href={n.url} target="_blank" rel="noreferrer" className="font-medium text-blue-700 hover:underline">
                    {n.title}
                  </a>
                  {n.teamsMentioned && <span className="ml-2 text-[11px] px-1.5 py-0.5 bg-gray-100 rounded">{n.teamsMentioned}</span>}
                </div>
                <span className="text-gray-500">{n.publishedAt ? String(n.publishedAt).slice(0, 16).replace('T', ' ') : ''}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
