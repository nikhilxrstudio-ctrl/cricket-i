import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '../api/client';

interface CohortStats {
  n: number;
  correct?: number;
  incorrect?: number;
  accuracyPct: number;
  wilson95CiPct?: [number, number] | null;
  logLoss: number | null;
  brierScore: number | null;
  ece: number | null;
  sampleLabel?: string;
  label: string;
  bins?: Array<{ bin: string; n: number; meanPredPct: number | null; actualWinPct: number | null }>;
}

interface PerfPayload {
  capturedAt: string;
  calibrationExperimentStatus: string;
  ledger: {
    total_predictions: number;
    total_evaluations: number;
    duplicate_evaluations: number;
    missing_evaluations: number;
    pending_predictions: number;
  };
  cohorts: Record<string, CohortStats>;
  errorAnalysis: {
    totalIncorrect: number;
    countsByCategory: Record<string, number>;
  };
}

export function PredictionPerformancePanel() {
  const [data, setData] = useState<PerfPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<PerfPayload>('/cricket-intelligence/prediction-performance', undefined, { forceRefresh: true });
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load model performance');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) return <div className="bg-white border rounded-lg p-6 text-xs text-slate-500 text-center">Loading model performance &amp; calibration…</div>;
  if (error && !data) return <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 text-xs text-rose-800">{error}</div>;
  if (!data) return null;

  const v18 = data.cohorts.PROSPECTIVE_LIVE_V18;
  const bt = data.cohorts.HISTORICAL_BACKTEST_V1;
  const holdout = data.cohorts.HISTORICAL_HOLDOUT_REF_TASK7;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border rounded-lg p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Prediction Calibration, Error Analysis &amp; Prospective Validation</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Match-winner market only. Strictly separated cohorts — never mixes historical holdout, backtest, and prospective live samples.
            Updated: {new Date(data.capturedAt).toLocaleString()}
          </p>
        </div>
        <button onClick={load} disabled={loading} className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded hover:bg-teal-800 disabled:opacity-50">
          {loading ? 'Refreshing…' : 'Refresh Metrics'}
        </button>
      </div>

      {/* Separated Cohort Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="bg-white border rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">V18 Historical Holdout</span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium">HISTORICAL HOLDOUT</span>
          </div>
          <div className="text-2xl font-semibold text-slate-900 mt-1.5">{holdout.accuracyPct}%</div>
          <div className="text-[11px] text-slate-500 mt-0.5">n={holdout.n.toLocaleString()} · LL={holdout.logLoss} · Brier={holdout.brierScore} · ECE={holdout.ece}</div>
        </div>

        <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">V18 Prospective Live</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-medium">{v18.sampleLabel || 'PROSPECTIVE LIVE'}</span>
          </div>
          <div className="text-2xl font-semibold text-slate-900 mt-1.5">{v18.accuracyPct}%</div>
          <div className="text-[11px] text-slate-600 mt-0.5">
            {v18.correct}/{v18.n} · 95% CI: {v18.wilson95CiPct ? `${v18.wilson95CiPct[0]}–${v18.wilson95CiPct[1]}%` : '—'} · LL={v18.logLoss ?? '—'}
          </div>
        </div>

        <div className="bg-teal-50/60 border border-teal-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">Evaluation Ledger Health</span>
            <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-medium">
              {data.ledger.duplicate_evaluations === 0 && data.ledger.missing_evaluations === 0 ? 'HEALTHY' : 'WARNING'}
            </span>
          </div>
          <div className="text-2xl font-semibold text-teal-900 mt-1.5">{data.ledger.total_evaluations} / {data.ledger.total_predictions}</div>
          <div className="text-[11px] text-teal-800 mt-0.5">
            Pending: {data.ledger.pending_predictions} · Dup: {data.ledger.duplicate_evaluations} · Missing: {data.ledger.missing_evaluations}
          </div>
        </div>
      </div>

      {/* Calibration Bins (Backtest v1 n=80) & Error Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border rounded-lg overflow-x-auto">
          <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">
            Calibration Bins — Backtest v1 (`n={bt.n}`, ECE={bt.ece ?? '—'})
          </div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-3 py-1.5">Confidence Bin</th>
                <th className="px-3 py-1.5 text-right">n</th>
                <th className="px-3 py-1.5 text-right">Mean Pred</th>
                <th className="px-3 py-1.5 text-right">Actual Win</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(bt.bins || []).map((b) => (
                <tr key={b.bin}>
                  <td className="px-3 py-1.5 font-mono text-[11px]">{b.bin}</td>
                  <td className="px-3 py-1.5 text-right">{b.n}</td>
                  <td className="px-3 py-1.5 text-right">{b.meanPredPct !== null ? `${b.meanPredPct}%` : '—'}</td>
                  <td className="px-3 py-1.5 text-right font-semibold">{b.actualWinPct !== null ? `${b.actualWinPct}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border rounded-lg overflow-x-auto">
          <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">
            Evidence-Supported Error Categories (`{data.errorAnalysis.totalIncorrect}` incorrect across evaluated ledger)
          </div>
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100">
              {Object.entries(data.errorAnalysis.countsByCategory)
                .sort((a, b) => b[1] - a[1])
                .map(([cat, cnt]) => (
                  <tr key={cat}>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-800">{cat}</td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-900">{cnt}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <div className="px-3 py-2 border-t text-[11px] text-amber-800 bg-amber-50/50">
            Experimental Calibration: <strong>{data.calibrationExperimentStatus}</strong> (no model promoted).
          </div>
        </div>
      </div>
    </div>
  );
}
