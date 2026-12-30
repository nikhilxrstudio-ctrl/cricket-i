import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '../api/client';

interface FreshnessPolicy {
  dataset: string;
  expectedIntervalHours: number;
  maxAcceptableAgeHours: number;
  lastRefresh: string | null;
  ageHours: number | null;
  source: string;
  status: string;
}

interface CoverageRow {
  domain: string;
  covered: number;
  denominator: number;
  pct: number;
}

interface HealthData {
  capturedAt: string;
  overallStatus: string;
  summary: {
    healthyPolicies: number;
    stalePolicies: number;
    blockedPolicies: number;
    totalPolicies: number;
    openConflicts: number;
    pastDatedScheduled: number;
    duplicateScheduledPairs: number;
  };
  freshnessPolicies: FreshnessPolicy[];
  coverage: CoverageRow[];
  weatherCohorts: Record<string, number>;
  matchLifecycle: Array<{ status: string; count: number }>;
  scheduler: { totalJobs: number; byStatus: Record<string, number> };
  sources: {
    ciSources: Array<{
      code: string;
      name: string;
      enabled: boolean;
      licenseName: string;
      commercialPermission: string;
      reliabilityStatus: string;
      lastSuccessAt: string | null;
    }>;
    dataSources: Array<{
      code: string;
      name: string;
      license_name: string;
      commercial_allowed: boolean;
      is_active: boolean;
      total_matches: number;
      scheduled_matches: number;
    }>;
  };
  predictionIntegrity: {
    totalPredictions: number;
    totalEvaluations: number;
    duplicateEvaluations: number;
    missingEvaluations: number;
    status: string;
  };
}

interface PriorityItem {
  rank: number;
  entityType: string;
  missingInfo: string;
  gapCount: number;
  denominator: number;
  priorityScore: number;
  reason: string;
  sourceSelected: string;
  commercialPermission: string;
  status: string;
  retryEligible: boolean;
}

interface PerfData {
  totals: {
    totalRuns: number;
    completed: number;
    failed: number;
    running: number;
    collected: number;
    validated: number;
    duplicatesPrevented: number;
    conflictsDetected: number;
    successRatePct: number;
    failureRatePct: number;
  };
  byJobType: Array<{
    job_type: string;
    total_runs: number;
    completed: number;
    failed: number;
    running: number;
    collected: number;
    validated: number;
    duplicates_prevented: number;
    conflicts_detected: number;
    avg_duration_ms: number | null;
  }>;
}

function statusPill(status: string) {
  if (status === 'HEALTHY' || status === 'ACTIVE_AUTO') return 'bg-teal-100 text-teal-800 border-teal-200';
  if (status === 'PARTIAL' || status === 'WARNING' || status === 'OPEN' || status === 'RETRY_ELIGIBLE') return 'bg-amber-100 text-amber-800 border-amber-200';
  if (status === 'STALE' || status === 'FAILED' || status === 'BLOCKED') return 'bg-rose-100 text-rose-800 border-rose-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export function DataHealthPanel() {
  const [data, setData] = useState<HealthData | null>(null);
  const [priority, setPriority] = useState<PriorityItem[]>([]);
  const [perf, setPerf] = useState<PerfData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, pr, pf] = await Promise.all([
        apiGet<HealthData>('/cricket-intelligence/data-health', undefined, { forceRefresh: true }),
        apiGet<{ queue: PriorityItem[] }>('/cricket-intelligence/research-priority', undefined, { forceRefresh: true }),
        apiGet<PerfData>('/cricket-intelligence/research-performance', undefined, { forceRefresh: true }),
      ]);
      setData(res);
      setPriority(pr.queue || []);
      setPerf(pf);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load data health');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return <div className="bg-white border rounded-lg p-6 text-xs text-slate-500 text-center">Loading live data health monitoring…</div>;
  }
  if (error && !data) {
    return <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 text-xs text-rose-800">{error}</div>;
  }
  if (!data) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border rounded-lg p-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Automated Data Health &amp; Quality Monitor</h2>
            <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusPill(data.overallStatus)}`}>
              {data.overallStatus}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Live PostgreSQL-backed monitoring across freshness policies, exact coverage denominators, both source registries &amp; ledger integrity.
            Updated: {new Date(data.capturedAt).toLocaleString()}
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded hover:bg-teal-800 disabled:opacity-50"
        >
          {loading ? 'Refreshing…' : 'Refresh Health'}
        </button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
        <div className="bg-teal-50/70 border border-teal-200 rounded-lg p-3">
          <div className="text-teal-700">Freshness Healthy</div>
          <div className="text-lg font-semibold text-teal-900 mt-0.5">{data.summary.healthyPolicies} / {data.summary.totalPolicies}</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Stale / Blocked</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">{data.summary.stalePolicies} / {data.summary.blockedPolicies}</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Open Conflicts</div>
          <div className="text-lg font-semibold text-amber-700 mt-0.5">{data.summary.openConflicts}</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Past-Dated Scheduled</div>
          <div className="text-lg font-semibold text-rose-700 mt-0.5">{data.summary.pastDatedScheduled}</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Scheduler Jobs</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">{data.scheduler.byStatus.COMPLETED ?? 0} / {data.scheduler.totalJobs}</div>
          <div className="text-[11px] text-rose-600">Failed: {data.scheduler.byStatus.FAILED ?? 0}</div>
        </div>
        <div className="bg-white border rounded-lg p-3">
          <div className="text-slate-500">Prediction Ledger</div>
          <div className="text-lg font-semibold text-slate-900 mt-0.5">{data.predictionIntegrity.totalEvaluations} / {data.predictionIntegrity.totalPredictions}</div>
          <div className="text-[11px] text-teal-700">Dup: {data.predictionIntegrity.duplicateEvaluations} · Miss: {data.predictionIntegrity.missingEvaluations}</div>
        </div>
      </div>

      {/* Freshness policies */}
      <div className="bg-white border rounded-lg overflow-x-auto">
        <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">Dataset Freshness Policies</div>
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 text-slate-600 border-b">
            <tr>
              <th className="px-3 py-2">Dataset</th>
              <th className="px-3 py-2">Expected / Max Age</th>
              <th className="px-3 py-2">Actual Age</th>
              <th className="px-3 py-2">Source</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.freshnessPolicies.map((fp) => (
              <tr key={fp.dataset}>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-900">{fp.dataset}</td>
                <td className="px-3 py-2 text-slate-600">{fp.expectedIntervalHours}h / {fp.maxAcceptableAgeHours}h</td>
                <td className="px-3 py-2 text-slate-700">{fp.ageHours !== null ? `${fp.ageHours}h` : '—'}</td>
                <td className="px-3 py-2 text-slate-600">{fp.source}</td>
                <td className="px-3 py-2">
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${statusPill(fp.status)}`}>{fp.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Coverage & Lifecycle */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border rounded-lg overflow-x-auto">
          <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">Exact Coverage (Verified Denominators)</div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-3 py-2">Domain</th>
                <th className="px-3 py-2 text-right">Covered / Denom</th>
                <th className="px-3 py-2 text-right">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.coverage.map((r) => (
                <tr key={r.domain}>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-slate-800">{r.domain}</td>
                  <td className="px-3 py-1.5 text-right text-slate-700">{r.covered.toLocaleString()} / {r.denominator.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-right font-semibold text-slate-900">{r.pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-4">
          <div className="bg-white border rounded-lg overflow-x-auto">
            <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">Match Lifecycle Breakdown</div>
            <table className="w-full text-xs text-left">
              <tbody className="divide-y divide-slate-100">
                {data.matchLifecycle.map((m) => (
                  <tr key={m.status}>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-slate-800">{m.status}</td>
                    <td className="px-3 py-1.5 text-right font-semibold text-slate-900">{m.count.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border rounded-lg overflow-x-auto">
            <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">Fixture Registry (`data_sources`)</div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b">
                <tr>
                  <th className="px-3 py-1.5">Code</th>
                  <th className="px-3 py-1.5">Commercial</th>
                  <th className="px-3 py-1.5 text-right">Total / Sched</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.sources.dataSources.map((s) => (
                  <tr key={s.code}>
                    <td className="px-3 py-1.5 font-mono text-[11px]">{s.code}</td>
                    <td className="px-3 py-1.5 text-slate-600">{s.commercial_allowed ? 'PERMITTED' : 'NON_COMMERCIAL'}</td>
                    <td className="px-3 py-1.5 text-right font-medium">{s.total_matches.toLocaleString()} / {s.scheduled_matches}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Task 20: Research Priority Queue */}
      {priority.length > 0 && (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">
            Autonomous Research Priority Queue (Deterministic, Live DB Gaps)
          </div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-3 py-2">Score</th>
                <th className="px-3 py-2">Entity</th>
                <th className="px-3 py-2">Missing Information</th>
                <th className="px-3 py-2 text-right">Gap</th>
                <th className="px-3 py-2">Selected Source</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {priority.map((it) => (
                <tr key={it.entityType}>
                  <td className="px-3 py-1.5 font-semibold text-slate-900">{it.priorityScore}</td>
                  <td className="px-3 py-1.5 font-mono text-[11px]">{it.entityType}</td>
                  <td className="px-3 py-1.5 text-slate-700">{it.missingInfo}</td>
                  <td className="px-3 py-1.5 text-right text-slate-700">{it.gapCount.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-slate-600">{it.sourceSelected}</td>
                  <td className="px-3 py-1.5">
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${statusPill(it.status)}`}>{it.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Task 20: Research Performance & Contribution Ledger */}
      {perf && (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <div className="px-3 py-2 border-b text-xs font-semibold text-slate-800">
            Research Performance Ledger — Success {perf.totals.successRatePct}% ({perf.totals.completed}/{perf.totals.totalRuns}) · Validated: {perf.totals.validated.toLocaleString()} · Dupes Prevented: {perf.totals.duplicatesPrevented.toLocaleString()}
          </div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-3 py-1.5">Job Type</th>
                <th className="px-3 py-1.5 text-right">Runs</th>
                <th className="px-3 py-1.5 text-right">OK / Fail / Run</th>
                <th className="px-3 py-1.5 text-right">Collected</th>
                <th className="px-3 py-1.5 text-right">Validated</th>
                <th className="px-3 py-1.5 text-right">Dupes Prev.</th>
                <th className="px-3 py-1.5 text-right">Avg ms</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {perf.byJobType.map((r) => (
                <tr key={r.job_type}>
                  <td className="px-3 py-1.5 font-mono text-[11px]">{r.job_type}</td>
                  <td className="px-3 py-1.5 text-right">{r.total_runs}</td>
                  <td className="px-3 py-1.5 text-right">{r.completed} / <span className="text-rose-600">{r.failed}</span> / {r.running}</td>
                  <td className="px-3 py-1.5 text-right">{r.collected.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-right">{r.validated.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-right">{r.duplicates_prevented.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-right text-slate-500">{r.avg_duration_ms ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
