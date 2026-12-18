import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api/client';
import { ErrorState, LoadingState, StatCard } from '../components/States';

interface ExtractionSource {
  code: string;
  name: string;
  type: string;
  url: string;
  connectionStatus: string;
  permissionStatus: string;
  license: string;
  lastSuccessfulSync: string | null;
  matchesCollected: number;
  recordsUpdated: number;
  latestError: string | null;
  enabled: boolean;
  notes: string;
}

interface DataSourceItem {
  id: number;
  code: string;
  name: string;
  baseUrl: string;
  licenseName: string;
  commercialAllowed: boolean;
  isActive: boolean;
  lastSyncedAt?: string | null;
  totalDeliveries: number;
  availableDateRange: { min?: string | null; max?: string | null };
  _count: { matches: number; players: number; competitions: number };
}

interface ImportStatusResponse {
  latestJob: {
    id: number;
    status: string;
    daysBack: number;
    matchesDiscovered: number;
    matchesInRange: number;
    matchesImported: number;
    duplicatesSkipped: number;
    failedCount: number;
    deliveriesImported: number;
    reportPath?: string | null;
    startedAt: string;
    finishedAt?: string | null;
  } | null;
  weatherRecordsMatched: number;
  qualitySummary: Array<{ category: string; severity: string; count: number }>;
}

export function DataSourcesPage() {
  const [sources, setSources] = useState<DataSourceItem[]>([]);
  const [status, setStatus] = useState<ImportStatusResponse | null>(null);
  const [extractionSources, setExtractionSources] = useState<ExtractionSource[]>([]);
  const [syncingCode, setSyncingCode] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = () => {
    Promise.all([
      apiGet<DataSourceItem[]>('/data-sources'),
      apiGet<ImportStatusResponse>('/data-import/status'),
      apiGet<{ sources: ExtractionSource[] }>('/extraction/sources'),
    ])
      .then(([s, st, ex]) => {
        setSources(s);
        setStatus(st);
        setExtractionSources(ex.sources || []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleManualSync = async (code: string) => {
    setSyncingCode(code);
    setSyncNotice(null);
    try {
      const res = await apiPost<any>(`/extraction/sources/${code}/sync`, {});
      setSyncNotice(
        res.synced
          ? `Synced ${res.source?.name}: ${res.upsertedNew ?? res.manifest?.matchInfoRows ?? 0} new/verified.`
          : `Sync failed for ${code}: ${res.error || 'Check source error'}`,
      );
      loadAll();
    } catch (e) {
      setSyncNotice(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setSyncingCode(null);
    }
  };

  const handleToggle = async (code: string, nextEnabled: boolean) => {
    setSyncNotice(null);
    try {
      await apiPost(`/extraction/sources/${code}/toggle`, { enabled: nextEnabled });
      loadAll();
    } catch (e) {
      setSyncNotice(e instanceof Error ? e.message : 'Cannot toggle source');
    }
  };

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-semibold">Data Sources & Import Quality</h2>

      <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
        <h3 className="text-sm font-semibold mb-3">Connected Providers</h3>
        <table className="w-full text-sm text-left">
          <thead className="border-b text-xs text-gray-500">
            <tr>
              <th className="py-2">Provider</th>
              <th className="py-2">Status</th>
              <th className="py-2">License</th>
              <th className="py-2">Matches</th>
              <th className="py-2">Deliveries</th>
              <th className="py-2">Date Range</th>
              <th className="py-2">Last Sync</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id} className="border-b last:border-0">
                <td className="py-2 font-medium">{s.name}</td>
                <td className="py-2">{s.isActive ? 'Active' : 'Inactive'}</td>
                <td className="py-2">{s.licenseName}</td>
                <td className="py-2">{s._count.matches.toLocaleString()}</td>
                <td className="py-2">{s.totalDeliveries.toLocaleString()}</td>
                <td className="py-2">
                  {s.availableDateRange.min?.slice(0, 10) ?? '—'} to {s.availableDateRange.max?.slice(0, 10) ?? '—'}
                </td>
                <td className="py-2">{s.lastSyncedAt ? s.lastSyncedAt.slice(0, 19).replace('T', ' ') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {status?.latestJob && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold">Latest Import Job (#{status.latestJob.id} — {status.latestJob.status})</h3>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <StatCard label="Discovered" value={status.latestJob.matchesDiscovered.toLocaleString()} />
            <StatCard label="In Range" value={status.latestJob.matchesInRange.toLocaleString()} />
            <StatCard label="Imported" value={status.latestJob.matchesImported.toLocaleString()} />
            <StatCard label="Duplicates Skipped" value={status.latestJob.duplicatesSkipped} />
            <StatCard label="Failed" value={status.latestJob.failedCount} />
            <StatCard label="Weather Matched" value={status.weatherRecordsMatched} />
          </div>

          {status.qualitySummary.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4">
              <h4 className="text-sm font-semibold mb-2">Data Quality Logs Summary</h4>
              <table className="w-full text-sm text-left">
                <thead className="border-b text-xs text-gray-500">
                  <tr>
                    <th className="py-1.5">Category</th>
                    <th className="py-1.5">Severity</th>
                    <th className="py-1.5">Count</th>
                  </tr>
                </thead>
                <tbody>
                  {status.qualitySummary.map((q) => (
                    <tr key={`${q.category}-${q.severity}`} className="border-b last:border-0">
                      <td className="py-1.5">{q.category}</td>
                      <td className="py-1.5">{q.severity}</td>
                      <td className="py-1.5">{q.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Admin Source Management — Data Extraction Engine */}
      <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Admin Source Management (Data Extraction Engine)</h3>
            <p className="text-xs text-gray-500">
              Permission-enforced extraction registry — only sources permitting automated access &amp; storage can be enabled or synced.
            </p>
          </div>
          {syncNotice && <span className="text-xs text-blue-700 font-medium">{syncNotice}</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b bg-gray-50 text-gray-600">
              <tr>
                <th className="py-2 px-2">Source</th>
                <th className="py-2 px-2">Type</th>
                <th className="py-2 px-2">Connection</th>
                <th className="py-2 px-2">Permission</th>
                <th className="py-2 px-2">Last Sync</th>
                <th className="py-2 px-2 text-right">Matches</th>
                <th className="py-2 px-2 text-right">Updated</th>
                <th className="py-2 px-2">Latest Error</th>
                <th className="py-2 px-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {extractionSources.map((src) => (
                <tr key={src.code} className="hover:bg-gray-50">
                  <td className="py-2 px-2 font-medium text-gray-900">{src.name}</td>
                  <td className="py-2 px-2 text-gray-600">{src.type}</td>
                  <td className="py-2 px-2">
                    <span
                      className={`px-1.5 py-0.5 rounded font-medium ${
                        src.connectionStatus === 'CONNECTED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : src.connectionStatus === 'BLOCKED'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {src.connectionStatus}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-gray-700">{src.permissionStatus}</td>
                  <td className="py-2 px-2 text-gray-500">
                    {src.lastSuccessfulSync ? new Date(src.lastSuccessfulSync).toLocaleString() : 'Never'}
                  </td>
                  <td className="py-2 px-2 text-right font-medium">{src.matchesCollected.toLocaleString()}</td>
                  <td className="py-2 px-2 text-right">{src.recordsUpdated.toLocaleString()}</td>
                  <td className="py-2 px-2 text-red-600 max-w-[220px] truncate" title={src.latestError || ''}>
                    {src.latestError || '—'}
                  </td>
                  <td className="py-2 px-2 whitespace-nowrap space-x-1">
                    <button
                      disabled={!src.enabled || syncingCode === src.code}
                      onClick={() => handleManualSync(src.code)}
                      className="px-2 py-1 rounded bg-blue-600 text-white disabled:opacity-40"
                    >
                      {syncingCode === src.code ? 'Syncing...' : 'Sync'}
                    </button>
                    <button
                      disabled={src.permissionStatus !== 'PERMITTED'}
                      onClick={() => handleToggle(src.code, !src.enabled)}
                      className="px-2 py-1 rounded border border-gray-300 bg-white disabled:opacity-40"
                    >
                      {src.enabled ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
