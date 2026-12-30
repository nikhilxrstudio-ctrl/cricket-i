import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api/client';
import { DataHealthPanel } from '../components/DataHealthPanel';
import { PerformanceEngineCard } from '../components/PerformanceEngineCard';
import { PlayerIntelligencePanel } from '../components/PlayerIntelligencePanel';
import { PredictionPerformancePanel } from '../components/PredictionPerformancePanel';
import { UpcomingMatchIntelligencePanel } from '../components/UpcomingMatchIntelligencePanel';

interface OverviewData {
  sources: { total: number; active: number };
  jobs: { total: number; completed: number; failed: number; paused: boolean };
  automation?: {
    schedulerRunning: boolean;
    workerBusy: boolean;
    rssIntervalMinutes: number;
    matchIntervalMinutes: number;
    lastRssRunAt: string | null;
    lastMatchRunAt: string | null;
    nextRssRunAt: string | null;
    nextMatchRunAt: string | null;
    lastError: string | null;
    searchDiscoveryStatus: string;
  };
  records: { total: number; validated: number; conflicted: number; rejected: number; duplicatesPrevented: number };
  openConflicts: number;
  lastSuccessfulCollection: string | null;
  aiProviderReused: { mode: string; geminiConfigured: boolean; model: string };
  protectedChampions: { preMatch: string; liveT20: string };
}

interface SourceRow {
  id: number;
  code: string;
  name: string;
  category: string;
  baseUrl: string;
  accessMethod: string;
  licenseName: string;
  commercialPermission: string;
  rateLimitNote: string | null;
  reliabilityStatus: string;
  enabled: boolean;
  lastSuccessAt: string | null;
  _count?: { jobs: number; records: number };
}

interface JobRow {
  id: number;
  jobType: string;
  status: string;
  recordsCollected: number;
  recordsValidated: number;
  duplicatesPrevented: number;
  conflictsDetected: number;
  durationMs: number | null;
  finishedAt: string | null;
  source?: { name: string } | null;
}

interface RecordRow {
  id: number;
  canonicalKey: string;
  entityType: string;
  validationStatus: string;
  sourceUrl: string | null;
  collectedAt: string;
  aiAssisted: boolean;
  source?: { name: string; commercialPermission: string };
}

interface PromotionBatch {
  id: number;
  batchKey: string;
  mode: string;
  totalInspected: number;
  eligibleToInsert: number;
  duplicatesPrevented: number;
  conflictsFound: number;
  rejectedCount: number;
  payloadChecksum: string;
  createdAt: string;
}

export function CricketIntelligencePage() {
  const [subtab, setSubtab] = useState<'overview' | 'health' | 'performance' | 'upcoming' | 'players' | 'sources' | 'jobs' | 'records' | 'promotion'>('overview');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [batches, setBatches] = useState<PromotionBatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [ov, sr, jb, rc, bt] = await Promise.all([
        apiGet<OverviewData>('/cricket-intelligence/overview', undefined, { forceRefresh: true }),
        apiGet<SourceRow[]>('/cricket-intelligence/sources', undefined, { forceRefresh: true }),
        apiGet<JobRow[]>('/cricket-intelligence/jobs', undefined, { forceRefresh: true }),
        apiGet<{ items: RecordRow[] }>('/cricket-intelligence/records', { limit: 25 }, { forceRefresh: true }),
        apiGet<PromotionBatch[]>('/cricket-intelligence/promotion/batches', undefined, { forceRefresh: true }),
      ]);
      setOverview(ov);
      setSources(sr);
      setJobs(jb);
      setRecords(rc.items || []);
      setBatches(bt);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Failed to load intelligence module data');
    }
  }, []);

  useEffect(() => {
    loadAll();
    const t = setInterval(() => {
      void loadAll();
    }, 15000);
    return () => clearInterval(t);
  }, [loadAll]);

  const handleRunSync = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiPost<JobRow>('/cricket-intelligence/jobs/run-local-sync', {});
      setNotice(`Job #${res.id} ${res.status}: collected=${res.recordsCollected}, new=${res.recordsValidated}, duplicatesPrevented=${res.duplicatesPrevented}`);
      await loadAll();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async () => {
    if (!overview) return;
    setBusy(true);
    try {
      await apiPost('/cricket-intelligence/jobs/pause', { paused: !overview.jobs.paused });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSource = async (s: SourceRow) => {
    setBusy(true);
    setNotice(null);
    try {
      await apiPost(`/cricket-intelligence/sources/${s.id}/toggle`, { enabled: !s.enabled });
      await loadAll();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Cannot toggle source');
    } finally {
      setBusy(false);
    }
  };

  const handleDryRun = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const batch = await apiPost<PromotionBatch>('/cricket-intelligence/promotion/dry-run', {});
      setNotice(`DRY-RUN batch ${batch.batchKey}: eligible=${batch.eligibleToInsert}, duplicatesPrevented=${batch.duplicatesPrevented}, conflicts=${batch.conflictsFound}`);
      await loadAll();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Dry-run failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PerformanceEngineCard />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">AI/ML Cricket Data Intelligence Engine</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Isolated local-dev research, source registry, validation, SHA-256 deduplication &amp; Dev→Prod dry-run promotion.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleRunSync}
            disabled={busy}
            className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-50"
          >
            Run Local Evidence Sync
          </button>
          <button
            onClick={handleTogglePause}
            disabled={busy || !overview}
            className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50 disabled:opacity-50"
          >
            {overview?.jobs.paused ? 'Resume Collection' : 'Pause Collection'}
          </button>
          <button
            onClick={handleDryRun}
            disabled={busy}
            className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800 disabled:opacity-50"
          >
            Run Promotion Dry-Run
          </button>
        </div>
      </div>

      {notice && (
        <div className="text-xs px-3 py-2 rounded border border-blue-200 bg-blue-50 text-blue-900">{notice}</div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {(['overview', 'health', 'performance', 'upcoming', 'players', 'sources', 'jobs', 'records', 'promotion'] as const).map((k) => (
          <button
            key={k}
            onClick={() => setSubtab(k)}
            className={`px-3 py-2 text-xs font-medium border-b-2 capitalize ${
              subtab === k ? 'border-teal-700 text-teal-700' : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {k === 'promotion' ? 'Dev → Prod Promotion' : k === 'players' ? 'Player Intelligence' : k === 'upcoming' ? 'Upcoming Intelligence' : k === 'health' ? 'Data Health' : k === 'performance' ? 'Model Performance' : k}
          </button>
        ))}
      </div>

      {subtab === 'health' && <DataHealthPanel />}
      {subtab === 'performance' && <PredictionPerformancePanel />}
      {subtab === 'upcoming' && <UpcomingMatchIntelligencePanel />}
      {subtab === 'players' && <PlayerIntelligencePanel />}

      {subtab === 'overview' && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="bg-white border rounded-lg p-3">
              <div className="text-slate-500">Sources (Active/Total)</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">{overview.sources.active} / {overview.sources.total}</div>
            </div>
            <div className="bg-white border rounded-lg p-3">
              <div className="text-slate-500">Research Jobs</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">{overview.jobs.completed} / {overview.jobs.total}</div>
              <div className="text-[11px] text-rose-600">Failed: {overview.jobs.failed}</div>
            </div>
            <div className="bg-white border rounded-lg p-3">
              <div className="text-slate-500">Records Collected</div>
              <div className="text-lg font-semibold text-slate-900 mt-0.5">{overview.records.total}</div>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
              <div className="text-emerald-700">Validated</div>
              <div className="text-lg font-semibold text-emerald-900 mt-0.5">{overview.records.validated}</div>
            </div>
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3">
              <div className="text-amber-700">Open Conflicts</div>
              <div className="text-lg font-semibold text-amber-900 mt-0.5">{overview.openConflicts}</div>
            </div>
            <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3">
              <div className="text-blue-700">Reused AI Provider</div>
              <div className="text-sm font-semibold text-blue-900 mt-1">{overview.aiProviderReused.mode}</div>
              <div className="text-[10px] text-blue-700 truncate">{overview.aiProviderReused.model}</div>
            </div>
          </div>
          <div className="bg-white border rounded-lg p-4 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-800">Automatic Background Scheduler &amp; Worker Status</div>
            <div>Scheduler: <span className={`font-semibold ${overview.automation?.schedulerRunning ? 'text-emerald-700' : 'text-amber-700'}`}>{overview.automation?.schedulerRunning ? 'RUNNING AUTOMATICALLY' : 'PAUSED'}</span> · Worker: <span className="font-medium">{overview.automation?.workerBusy ? 'COLLECTING NOW' : 'IDLE'}</span></div>
            <div>Intervals: RSS every <span className="font-medium">{overview.automation?.rssIntervalMinutes ?? 30}m</span> · Matches every <span className="font-medium">{overview.automation?.matchIntervalMinutes ?? 10}m</span></div>
            <div>Next RSS Run: <span className="font-mono">{overview.automation?.nextRssRunAt ? overview.automation.nextRssRunAt.slice(11, 19) + 'Z' : '—'}</span> · Next Match Run: <span className="font-mono">{overview.automation?.nextMatchRunAt ? overview.automation.nextMatchRunAt.slice(11, 19) + 'Z' : '—'}</span></div>
            <div>Search API Discovery: <span className="font-medium">{overview.automation?.searchDiscoveryStatus ?? 'NOT_CONFIGURED'}</span></div>
          </div>
          <div className="bg-white border rounded-lg p-4 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-800">Protected Champion Models (Read-Only Isolation)</div>
            <div>Pre-match Champion: <span className="font-mono text-slate-900">{overview.protectedChampions.preMatch}</span></div>
            <div>Live T20 Champion: <span className="font-mono text-slate-900">{overview.protectedChampions.liveT20}</span></div>
            <div>Last Successful Collection: <span className="font-medium">{overview.lastSuccessfulCollection ? overview.lastSuccessfulCollection.slice(0, 19).replace('T', ' ') + 'Z' : 'None yet'}</span></div>
          </div>
        </div>
      )}

      {subtab === 'sources' && (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600">
              <tr>
                <th className="p-2.5">Source</th>
                <th className="p-2.5">Category</th>
                <th className="p-2.5">License / Commercial</th>
                <th className="p-2.5">Reliability</th>
                <th className="p-2.5">Records</th>
                <th className="p-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id} className="border-b last:border-0">
                  <td className="p-2.5">
                    <div className="font-medium text-slate-900">{s.name}</div>
                    <div className="text-[10px] text-slate-500">{s.rateLimitNote}</div>
                  </td>
                  <td className="p-2.5">{s.category}</td>
                  <td className="p-2.5">
                    <div>{s.licenseName}</div>
                    <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      s.commercialPermission === 'PERMITTED' ? 'bg-emerald-100 text-emerald-800' :
                      s.commercialPermission === 'RESTRICTED' ? 'bg-rose-100 text-rose-800' :
                      'bg-amber-100 text-amber-800'
                    }`}>{s.commercialPermission}</span>
                  </td>
                  <td className="p-2.5">{s.reliabilityStatus}</td>
                  <td className="p-2.5">{s._count?.records ?? 0}</td>
                  <td className="p-2.5">
                    <button
                      onClick={() => handleToggleSource(s)}
                      disabled={busy || s.commercialPermission === 'RESTRICTED'}
                      className={`px-2 py-1 rounded text-[11px] font-medium disabled:opacity-40 ${
                        s.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {s.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subtab === 'jobs' && (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600">
              <tr>
                <th className="p-2.5">ID</th>
                <th className="p-2.5">Type</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Collected</th>
                <th className="p-2.5">New</th>
                <th className="p-2.5">Dups Prevented</th>
                <th className="p-2.5">Conflicts</th>
                <th className="p-2.5">Duration</th>
              </tr>
            </thead>
            <tbody>
              {jobs.length === 0 ? (
                <tr><td colSpan={8} className="p-4 text-center text-slate-500">No research jobs executed yet. Click &quot;Run Local Evidence Sync&quot;.</td></tr>
              ) : jobs.map((j) => (
                <tr key={j.id} className="border-b last:border-0">
                  <td className="p-2.5 font-mono">#{j.id}</td>
                  <td className="p-2.5">{j.jobType}</td>
                  <td className="p-2.5 font-medium">{j.status}</td>
                  <td className="p-2.5">{j.recordsCollected}</td>
                  <td className="p-2.5">{j.recordsValidated}</td>
                  <td className="p-2.5">{j.duplicatesPrevented}</td>
                  <td className="p-2.5">{j.conflictsDetected}</td>
                  <td className="p-2.5">{j.durationMs != null ? `${j.durationMs}ms` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subtab === 'records' && (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600">
              <tr>
                <th className="p-2.5">ID</th>
                <th className="p-2.5">Entity</th>
                <th className="p-2.5">Canonical Key</th>
                <th className="p-2.5">Source</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Collected</th>
              </tr>
            </thead>
            <tbody>
              {records.length === 0 ? (
                <tr><td colSpan={6} className="p-4 text-center text-slate-500">No extracted records stored yet.</td></tr>
              ) : records.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-2.5 font-mono">#{r.id}</td>
                  <td className="p-2.5">{r.entityType}</td>
                  <td className="p-2.5 max-w-xs truncate font-mono text-[11px]">{r.canonicalKey}</td>
                  <td className="p-2.5">{r.source?.name}</td>
                  <td className="p-2.5 font-medium">{r.validationStatus}</td>
                  <td className="p-2.5">{r.collectedAt.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subtab === 'promotion' && (
        <div className="bg-white border rounded-lg overflow-x-auto">
          <div className="p-3 bg-emerald-50/60 border-b text-xs text-emerald-900">
            Strictly <strong>DRY-RUN ONLY</strong> in this module — never connects to Neon Production or deploys automatically.
          </div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600">
              <tr>
                <th className="p-2.5">Batch Key</th>
                <th className="p-2.5">Mode</th>
                <th className="p-2.5">Inspected</th>
                <th className="p-2.5">Eligible</th>
                <th className="p-2.5">Dups</th>
                <th className="p-2.5">Conflicts</th>
                <th className="p-2.5">Checksum</th>
              </tr>
            </thead>
            <tbody>
              {batches.length === 0 ? (
                <tr><td colSpan={7} className="p-4 text-center text-slate-500">No promotion dry-runs executed yet.</td></tr>
              ) : batches.map((b) => (
                <tr key={b.id} className="border-b last:border-0">
                  <td className="p-2.5 font-mono text-[11px]">{b.batchKey}</td>
                  <td className="p-2.5">{b.mode}</td>
                  <td className="p-2.5">{b.totalInspected}</td>
                  <td className="p-2.5 font-semibold text-emerald-700">{b.eligibleToInsert}</td>
                  <td className="p-2.5">{b.duplicatesPrevented}</td>
                  <td className="p-2.5">{b.conflictsFound}</td>
                  <td className="p-2.5 font-mono text-[10px]">{b.payloadChecksum.slice(0, 12)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
