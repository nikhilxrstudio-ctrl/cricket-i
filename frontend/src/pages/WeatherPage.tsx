import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, apiPost } from '../api/client';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/States';

type WeatherTab = 'overview' | 'upcoming' | 'venues' | 'pitch' | 'ai';

interface OverviewData {
  summary: {
    totalMatches: number;
    matchesWithWeather: number;
    missingWeatherRecords: number;
    historicalWeatherCount: number;
    upcomingForecastCount: number;
    hourlyRecordsStored: number;
    totalVenues: number;
    venuesWithVerifiedCoords: number;
    venuesMissingCoords: number;
    pitchReportsCount: number;
    verifiedPitchReportsCount: number;
    lastSyncAt: string | null;
    lastSyncSource: string | null;
  };
  sources: Array<{
    code: string;
    name: string;
    dataType: string;
    recordsImported: number;
    license: string;
    attribution: string;
    limitations: string;
  }>;
}

interface UpcomingForecastRow {
  matchId: number;
  matchDate: string;
  format: string;
  team1: string;
  team2: string;
  venue: { id: number; name: string; city: string | null; coordinateVerified: boolean } | null;
  forecastAvailable: boolean;
  statusLabel: string;
  forecast: {
    temperatureC: number | null;
    tempMinC: number | null;
    tempMaxC: number | null;
    precipProbPct: number | null;
    precipitationMm: number | null;
    windSpeedKmh: number | null;
    relativeHumidityPct: number | null;
    cloudCoverPct: number | null;
    sourceName: string;
    retrievedAt: string;
  } | null;
}

interface VenueOption {
  id: number;
  name: string;
  city?: string | null;
}

interface VenueHistoryResponse {
  venue: VenueOption & { latitude: number | null; longitude: number | null; coordinateVerified: boolean };
  disclaimer: string;
  summary: {
    totalRecords: number;
    avgTempC: number | null;
    avgHumidityPct: number | null;
    totalPrecipitationMm: number | null;
    rainyMatches: number;
    avgWindSpeedKmh: number | null;
  };
  records: Array<{
    id: number;
    weatherDate: string;
    dataType: string;
    sourceName: string;
    temperatureC: number | null;
    relativeHumidityPct: number | null;
    precipitationMm: number | null;
    windSpeedKmh: number | null;
    match: { format: string; team1: { name: string }; team2: { name: string } };
  }>;
}

interface PitchReportRow {
  id: number;
  reportDate: string;
  pitchType: string | null;
  surfaceDescription: string | null;
  grassCoverage: string | null;
  moistureInfo: string | null;
  expectedPaceBounce: string | null;
  spinObservations: string | null;
  sourceUrl: string | null;
  publisher: string | null;
  isVerified: boolean;
  venue: { id: number; name: string };
}

export function WeatherPage() {
  const [tab, setTab] = useState<WeatherTab>('overview');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [coverage, setCoverage] = useState<{
    missingVenues: Array<{ id: number; name: string; city: string | null; country: string | null }>;
  } | null>(null);
  const [upcoming, setUpcoming] = useState<UpcomingForecastRow[]>([]);
  const [venues, setVenues] = useState<VenueOption[]>([]);
  const [venueId, setVenueId] = useState<number | ''>('');
  const [venueFormat, setVenueFormat] = useState('');
  const [venueHistory, setVenueHistory] = useState<VenueHistoryResponse | null>(null);
  const [venueTrends, setVenueTrends] = useState<Array<{ month: string; avgTempC: number | null; totalRainMm: number | null }>>([]);
  const [venuePitch, setVenuePitch] = useState<{
    verifiedPitchReports: PitchReportRow[];
    unverifiedPitchReports: PitchReportRow[];
    historicalVenueTendencies: {
      label: string;
      avgFirstInningsScore: number | null;
      avgSecondInningsScore: number | null;
      battingFirstWinPct: number | null;
      chasingWinPct: number | null;
      completedMatchesWithWinner: number;
    };
  } | null>(null);
  const [pitchList, setPitchList] = useState<PitchReportRow[]>([]);

  // Admin pitch form
  const [newPitchType, setNewPitchType] = useState('');
  const [newSurface, setNewSurface] = useState('');
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [newPublisher, setNewPublisher] = useState('');

  // AI
  const [aiQuestion, setAiQuestion] = useState('What is the historical rainfall pattern at this venue?');
  const [aiAnswer, setAiAnswer] = useState<{ answer: string; providerUsed: string } | null>(null);

  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = () => {
    apiGet<OverviewData>('/weather/overview').then(setOverview).catch((e) => setError(e.message));
    apiGet<typeof coverage>('/weather/venues-coverage').then(setCoverage).catch(() => {});
  };

  useEffect(() => {
    loadOverview();
    apiGet<{ data: VenueOption[] }>('/venues', { limit: 100 })
      .then((r) => {
        setVenues(r.data);
        if (r.data.length > 0) setVenueId(r.data[0].id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (tab !== 'upcoming') return;
    setLoading(true);
    apiGet<{ data: UpcomingForecastRow[] }>('/weather/forecasts/upcoming')
      .then((r) => setUpcoming(r.data))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [tab]);

  useEffect(() => {
    if (!venueId || (tab !== 'venues' && tab !== 'pitch')) return;
    setLoading(true);
    Promise.all([
      apiGet<VenueHistoryResponse>(`/weather/venues/${venueId}/history`, { format: venueFormat }),
      apiGet<{ monthlyTrends: typeof venueTrends }>(`/weather/venues/${venueId}/trends`, { format: venueFormat }),
      apiGet<typeof venuePitch>(`/pitch-reports/venues/${venueId}`, { format: venueFormat }),
      apiGet<{ data: PitchReportRow[] }>('/pitch-reports'),
    ])
      .then(([hist, tr, vp, allP]) => {
        setVenueHistory(hist);
        setVenueTrends(tr.monthlyTrends);
        setVenuePitch(vp);
        setPitchList(allP.data);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [venueId, venueFormat, tab]);

  const handleSyncUpcoming = () => {
    setSyncMsg('Syncing upcoming Open-Meteo forecasts...');
    apiPost<{ syncedCount: number; totalUpcomingChecked: number }>('/weather/sync/upcoming', {})
      .then((r) => {
        setSyncMsg(`Synced ${r.syncedCount} of ${r.totalUpcomingChecked} upcoming fixtures.`);
        loadOverview();
        if (tab === 'upcoming') {
          apiGet<{ data: UpcomingForecastRow[] }>('/weather/forecasts/upcoming').then((u) => setUpcoming(u.data));
        }
      })
      .catch((e) => setError(e.message));
  };

  const handleGeocodeMissing = () => {
    setSyncMsg('Resolving missing venue coordinates...');
    apiPost<{ resolvedCount: number; attempted: number }>('/weather/venues/geocode-missing', {})
      .then((r) => {
        setSyncMsg(`Resolved ${r.resolvedCount} of ${r.attempted} missing venue coordinates.`);
        loadOverview();
      })
      .catch((e) => setError(e.message));
  };

  const handleCreatePitchReport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!venueId) return;
    apiPost<PitchReportRow>('/pitch-reports', {
      venueId: Number(venueId),
      reportDate: new Date().toISOString().slice(0, 10),
      pitchType: newPitchType || undefined,
      surfaceDescription: newSurface || undefined,
      sourceUrl: newSourceUrl || undefined,
      publisher: newPublisher || undefined,
      isVerified: Boolean(newSourceUrl),
    })
      .then(() => {
        setNewPitchType('');
        setNewSurface('');
        setNewSourceUrl('');
        setNewPublisher('');
        setSyncMsg('Pitch report saved.');
        apiGet<typeof venuePitch>(`/pitch-reports/venues/${venueId}`).then(setVenuePitch);
        apiGet<{ data: PitchReportRow[] }>('/pitch-reports').then((r) => setPitchList(r.data));
      })
      .catch((err) => setError(err.message));
  };

  const askWeatherAi = (qText?: string) => {
    const q = (qText ?? aiQuestion).trim();
    if (!q) return;
    if (qText) setAiQuestion(qText);
    apiPost<{ answer: string; providerUsed: string }>('/ai/ask', {
      question: q,
      venueId: venueId ? Number(venueId) : undefined,
    })
      .then(setAiAnswer)
      .catch((e) => setError(e.message));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Weather Analytics, Conditions & Pitch Intelligence</h2>
          <p className="text-xs text-gray-500">
            Open-Meteo ERA5 Reanalysis (historical) & Open-Meteo Forecast (upcoming) • Pitch reports stored separately
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={handleSyncUpcoming} className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-medium">
            Sync Upcoming Forecasts
          </button>
          <button onClick={handleGeocodeMissing} className="px-3 py-1.5 rounded border border-gray-300 bg-white text-xs font-medium">
            Resolve Missing Coords
          </button>
        </div>
      </div>

      {syncMsg && <div className="p-2.5 bg-blue-50 border border-blue-200 rounded text-xs text-blue-800">{syncMsg}</div>}
      {error && <ErrorState message={error} />}

      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2">
        {(
          [
            ['overview', 'Overview & Sources'],
            ['upcoming', 'Upcoming Forecasts'],
            ['venues', 'Venue Weather History'],
            ['pitch', 'Pitch Intelligence'],
            ['ai', 'AI Weather & Pitch'],
          ] as Array<[WeatherTab, string]>
        ).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded text-sm font-medium ${
              tab === k ? 'bg-blue-700 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {tab === 'overview' && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <StatCard label="Matches w/ Weather" value={overview.summary.matchesWithWeather.toLocaleString()} />
            <StatCard label="Historical Reanalysis" value={overview.summary.historicalWeatherCount.toLocaleString()} />
            <StatCard label="Upcoming Forecasts" value={overview.summary.upcomingForecastCount} />
            <StatCard label="Hourly Records" value={overview.summary.hourlyRecordsStored.toLocaleString()} />
            <StatCard label="Verified Coords" value={`${overview.summary.venuesWithVerifiedCoords}/${overview.summary.totalVenues}`} />
            <StatCard label="Verified Pitch Reports" value={`${overview.summary.verifiedPitchReportsCount}/${overview.summary.pitchReportsCount}`} />
          </div>

          <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
            <h3 className="text-sm font-semibold mb-2">Weather Data Sources & Attribution</h3>
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-gray-50">
                <tr>
                  <th className="p-2">Source</th>
                  <th className="p-2">Data Type</th>
                  <th className="p-2 text-right">Records</th>
                  <th className="p-2">License</th>
                  <th className="p-2">Limitations</th>
                </tr>
              </thead>
              <tbody>
                {overview.sources.map((s) => (
                  <tr key={s.code} className="border-b">
                    <td className="p-2 font-medium">{s.name}</td>
                    <td className="p-2 font-mono">{s.dataType}</td>
                    <td className="p-2 text-right">{s.recordsImported.toLocaleString()}</td>
                    <td className="p-2">{s.license}</td>
                    <td className="p-2 text-gray-600">{s.limitations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {coverage && coverage.missingVenues.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4">
              <h3 className="text-sm font-semibold mb-2">Venues Missing Coordinates ({coverage.missingVenues.length})</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-1 text-xs text-gray-600">
                {coverage.missingVenues.map((v) => (
                  <div key={v.id}>
                    #{v.id}: {v.name} ({v.city ?? 'Unknown city'}, {v.country ?? 'Unknown country'})
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'upcoming' && (
        <div className="space-y-3">
          {loading ? (
            <LoadingState />
          ) : upcoming.length === 0 ? (
            <EmptyState message="No upcoming fixtures found." />
          ) : (
            <div className="bg-white border border-gray-200 rounded overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b bg-gray-50">
                  <tr>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Match</th>
                    <th className="p-2.5">Venue</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5 text-right">Temp (°C)</th>
                    <th className="p-2.5 text-right">Rain Prob</th>
                    <th className="p-2.5 text-right">Rain (mm)</th>
                    <th className="p-2.5 text-right">Wind (km/h)</th>
                    <th className="p-2.5">Retrieved</th>
                  </tr>
                </thead>
                <tbody>
                  {upcoming.map((u) => (
                    <tr key={u.matchId} className="border-b">
                      <td className="p-2.5">{u.matchDate}</td>
                      <td className="p-2.5 font-medium">{u.team1} vs {u.team2} ({u.format})</td>
                      <td className="p-2.5">{u.venue?.name ?? 'TBA'}</td>
                      <td className="p-2.5">
                        <span className={`px-1.5 py-0.5 rounded text-[11px] ${u.forecastAvailable ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                          {u.statusLabel}
                        </span>
                      </td>
                      <td className="p-2.5 text-right">{u.forecast?.temperatureC ?? '—'}</td>
                      <td className="p-2.5 text-right">{u.forecast?.precipProbPct !== null && u.forecast?.precipProbPct !== undefined ? `${u.forecast.precipProbPct}%` : '—'}</td>
                      <td className="p-2.5 text-right">{u.forecast?.precipitationMm ?? '—'}</td>
                      <td className="p-2.5 text-right">{u.forecast?.windSpeedKmh ?? '—'}</td>
                      <td className="p-2.5 text-gray-500">{u.forecast?.retrievedAt ? u.forecast.retrievedAt.slice(0, 16) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {(tab === 'venues' || tab === 'pitch') && (
        <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Select Venue</label>
            <select value={venueId} onChange={(e) => setVenueId(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm w-80">
              {venues.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Format</label>
            <select value={venueFormat} onChange={(e) => setVenueFormat(e.target.value)} className="border rounded px-3 py-1.5 text-sm">
              <option value="">All Formats</option>
              <option value="T20">T20</option>
              <option value="ODI">ODI</option>
              <option value="Test">Test</option>
            </select>
          </div>
        </div>
      )}

      {tab === 'venues' && venueHistory && (
        <div className="space-y-4">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">{venueHistory.disclaimer}</div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <StatCard label="Matches w/ Weather" value={venueHistory.summary.totalRecords} />
            <StatCard label="Avg Temp (°C)" value={venueHistory.summary.avgTempC ?? '—'} />
            <StatCard label="Avg Humidity (%)" value={venueHistory.summary.avgHumidityPct ?? '—'} />
            <StatCard label="Total Precip (mm)" value={venueHistory.summary.totalPrecipitationMm ?? '—'} />
            <StatCard label="Rainy Matches (>=1mm)" value={venueHistory.summary.rainyMatches} />
          </div>

          {venueTrends.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4">
              <h3 className="text-sm font-semibold mb-2">Monthly Weather Trends</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={venueTrends}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="avgTempC" stroke="#1d4ed8" name="Avg Temp (°C)" />
                    <Line type="monotone" dataKey="totalRainMm" stroke="#0f766e" name="Total Rain (mm)" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="bg-white border border-gray-200 rounded overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-gray-50">
                <tr>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Match</th>
                  <th className="p-2.5">Type</th>
                  <th className="p-2.5 text-right">Temp (°C)</th>
                  <th className="p-2.5 text-right">Humidity (%)</th>
                  <th className="p-2.5 text-right">Precip (mm)</th>
                  <th className="p-2.5 text-right">Wind (km/h)</th>
                </tr>
              </thead>
              <tbody>
                {venueHistory.records.map((r) => (
                  <tr key={r.id} className="border-b">
                    <td className="p-2.5">{r.weatherDate.slice(0, 10)}</td>
                    <td className="p-2.5">{r.match.team1.name} vs {r.match.team2.name} ({r.match.format})</td>
                    <td className="p-2.5">{r.dataType}</td>
                    <td className="p-2.5 text-right">{r.temperatureC ?? '—'}</td>
                    <td className="p-2.5 text-right">{r.relativeHumidityPct ?? '—'}</td>
                    <td className="p-2.5 text-right">{r.precipitationMm ?? '—'}</td>
                    <td className="p-2.5 text-right">{r.windSpeedKmh ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'pitch' && venuePitch && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
            <div className="text-xs font-semibold text-blue-800 uppercase">Historical Venue Scoring Pattern (Not Official Pitch Report)</div>
            <div className="text-xs text-gray-500">{venuePitch.historicalVenueTendencies.label}</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2">
              <StatCard label="Avg 1st Inn Score" value={venuePitch.historicalVenueTendencies.avgFirstInningsScore ?? '—'} />
              <StatCard label="Avg 2nd Inn Score" value={venuePitch.historicalVenueTendencies.avgSecondInningsScore ?? '—'} />
              <StatCard label="Bat First Win %" value={venuePitch.historicalVenueTendencies.battingFirstWinPct !== null ? `${venuePitch.historicalVenueTendencies.battingFirstWinPct}%` : '—'} />
              <StatCard label="Chasing Win %" value={venuePitch.historicalVenueTendencies.chasingWinPct !== null ? `${venuePitch.historicalVenueTendencies.chasingWinPct}%` : '—'} />
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
            <h3 className="text-sm font-semibold">Verified Pitch Reports ({venuePitch.verifiedPitchReports.length})</h3>
            {venuePitch.verifiedPitchReports.length === 0 ? (
              <div className="text-xs text-gray-500">No verified pitch reports stored for this venue yet.</div>
            ) : (
              venuePitch.verifiedPitchReports.map((pr) => (
                <div key={pr.id} className="border rounded p-3 text-xs space-y-1 bg-green-50/40">
                  <div className="font-semibold">{pr.reportDate.slice(0, 10)} — {pr.pitchType ?? 'Pitch Report'} ({pr.publisher ?? 'Verified Source'})</div>
                  <div>{pr.surfaceDescription}</div>
                  {pr.sourceUrl && <div className="text-blue-700 break-all">Source: {pr.sourceUrl}</div>}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleCreatePitchReport} className="bg-white border border-gray-200 rounded p-4 space-y-3">
            <h3 className="text-sm font-semibold">Admin: Add Pitch Report (Separate from Weather)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              <input value={newPitchType} onChange={(e) => setNewPitchType(e.target.value)} placeholder="Pitch Type (e.g. Dry / Batting / Pace)" className="border rounded px-2.5 py-1.5" />
              <input value={newPublisher} onChange={(e) => setNewPublisher(e.target.value)} placeholder="Publisher (e.g. ICC / BCCI)" className="border rounded px-2.5 py-1.5" />
              <input value={newSourceUrl} onChange={(e) => setNewSourceUrl(e.target.value)} placeholder="Source URL (required for Verified status)" className="border rounded px-2.5 py-1.5" />
              <input value={newSurface} onChange={(e) => setNewSurface(e.target.value)} placeholder="Surface observations" className="border rounded px-2.5 py-1.5" />
            </div>
            <button type="submit" className="px-3 py-1.5 bg-blue-700 text-white rounded text-xs">Save Pitch Report</button>
          </form>

          {pitchList.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4 text-xs">
              <h4 className="font-semibold mb-2">All Stored Pitch Reports ({pitchList.length})</h4>
              {pitchList.map((p) => (
                <div key={p.id} className="border-b py-1.5 flex justify-between">
                  <span>{p.venue.name} ({p.reportDate.slice(0, 10)}) — {p.pitchType ?? p.surfaceDescription ?? 'Report'}</span>
                  <span className={p.isVerified ? 'text-green-700 font-semibold' : 'text-gray-500'}>
                    {p.isVerified ? 'Verified' : 'Unverified'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'ai' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
          <h3 className="text-sm font-semibold">AI Weather & Pitch Intelligence</h3>
          <div className="flex flex-wrap gap-2">
            {[
              'What is the historical rainfall pattern at this venue?',
              'What historical scoring patterns exist at this venue?',
              'What is the upcoming match forecast?',
            ].map((preset) => (
              <button key={preset} onClick={() => askWeatherAi(preset)} className="px-2.5 py-1 border rounded text-xs hover:bg-gray-50">
                {preset}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input value={aiQuestion} onChange={(e) => setAiQuestion(e.target.value)} className="border rounded px-3 py-1.5 text-sm flex-1" />
            <button onClick={() => askWeatherAi()} className="px-4 py-1.5 bg-blue-700 text-white rounded text-sm">Ask AI</button>
          </div>
          {aiAnswer && (
            <div className="p-3 bg-gray-50 border rounded text-xs space-y-1">
              <div className="text-gray-500">Engine: {aiAnswer.providerUsed}</div>
              <div>{aiAnswer.answer}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
