import React, { useEffect, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, apiPost } from '../api/client';
import { EmptyState, ErrorState, LoadingState, StatCard } from './States';

interface MatchWeatherResponse {
  matchId: number;
  matchDate: string;
  teams?: string;
  available: boolean;
  message?: string;
  venue?: { id: number; name: string; city: string | null; country: string | null; latitude: number | null; longitude: number | null } | null;
  weather: {
    dataType: string;
    sourceName: string;
    datasetModel: string | null;
    timezone: string | null;
    temperatureC: number | null;
    tempMinC: number | null;
    tempMaxC: number | null;
    relativeHumidityPct: number | null;
    dewPointC: number | null;
    precipitationMm: number | null;
    rainMm: number | null;
    precipProbPct: number | null;
    windSpeedKmh: number | null;
    windGustsKmh: number | null;
    cloudCoverPct: number | null;
    retrievedAt: string;
  } | null;
  indicators: {
    rainRiskIndicator: { level: string; note: string };
    dewRiskIndicator: { level: string; note: string };
    dataTypeLabel: string;
  } | null;
  hourly: Array<{
    localTime: string;
    temperatureC: number | null;
    relativeHumidityPct: number | null;
    precipitationMm: number | null;
    windSpeedKmh: number | null;
  }>;
}

interface MatchPitchResponse {
  pitchReportStatus: string;
  verifiedPitchReports: Array<{
    id: number;
    reportDate: string;
    pitchType: string | null;
    surfaceDescription: string | null;
    publisher: string | null;
    sourceUrl: string | null;
  }>;
  historicalVenueTendencies: {
    label: string;
    avgFirstInningsScore: number | null;
    avgSecondInningsScore: number | null;
    battingFirstWinPct: number | null;
    chasingWinPct: number | null;
  } | null;
}

export function MatchWeatherPanel({ matchId }: { matchId: number }) {
  const [data, setData] = useState<MatchWeatherResponse | null>(null);
  const [pitch, setPitch] = useState<MatchPitchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet<MatchWeatherResponse>(`/weather/matches/${matchId}`),
      apiGet<MatchPitchResponse>(`/pitch-reports/matches/${matchId}`),
    ])
      .then(([w, p]) => {
        setData(w);
        setPitch(p);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [matchId]);

  const syncNow = () => {
    setSyncing(true);
    apiPost(`/weather/sync/match/${matchId}?force=true`, {})
      .then(() => load())
      .catch((e) => setError(e.message))
      .finally(() => setSyncing(false));
  };

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Match-Day Weather &amp; Conditions</h3>
            <div className="text-xs text-gray-500">
              Venue: {data?.venue?.name ?? 'Unknown'} • Date: {data?.matchDate} • Timezone: {data?.weather?.timezone ?? 'N/A'}
            </div>
          </div>
          <button
            onClick={syncNow}
            disabled={syncing}
            className="px-3 py-1 rounded bg-blue-700 text-white text-xs disabled:opacity-50"
          >
            {syncing ? 'Syncing...' : 'Refresh / Fetch Hourly'}
          </button>
        </div>

        {!data?.available || !data.weather ? (
          <EmptyState message={data?.message || 'Weather data unavailable for this match.'} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`px-2 py-0.5 rounded font-medium ${
                  data.weather.dataType === 'forecast'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {data.indicators?.dataTypeLabel}
              </span>
              <span className="text-gray-500">Retrieved: {data.weather.retrievedAt.slice(0, 16)}Z</span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              <StatCard label="Avg Temp (°C)" value={data.weather.temperatureC ?? '—'} />
              <StatCard label="Min / Max (°C)" value={`${data.weather.tempMinC ?? '—'} / ${data.weather.tempMaxC ?? '—'}`} />
              <StatCard label="Humidity (%)" value={data.weather.relativeHumidityPct ?? '—'} />
              <StatCard label="Precip (mm)" value={data.weather.precipitationMm ?? '—'} />
              <StatCard label="Wind (km/h)" value={data.weather.windSpeedKmh ?? '—'} />
              <StatCard label="Cloud Cover (%)" value={data.weather.cloudCoverPct ?? '—'} />
            </div>

            {data.indicators && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 bg-gray-50 border rounded">
                  <strong>Rain Indicator: {data.indicators.rainRiskIndicator.level.toUpperCase()}</strong>
                  <div className="text-gray-500 mt-0.5">{data.indicators.rainRiskIndicator.note}</div>
                </div>
                <div className="p-2.5 bg-gray-50 border rounded">
                  <strong>Dew Heuristic: {data.indicators.dewRiskIndicator.level.toUpperCase()}</strong>
                  <div className="text-gray-500 mt-0.5">{data.indicators.dewRiskIndicator.note}</div>
                </div>
              </div>
            )}

            {data.hourly.length > 0 && (
              <div className="pt-2">
                <h4 className="text-xs font-semibold mb-2">Hourly Temperature &amp; Precipitation</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.hourly.map((h) => ({ ...h, hour: h.localTime.slice(11, 16) }))}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="hour" tick={{ fontSize: 10 }} />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="temperatureC" stroke="#1d4ed8" name="Temp (°C)" dot={false} />
                      <Line type="monotone" dataKey="precipitationMm" stroke="#0f766e" name="Precip (mm)" dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {pitch && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-3">
          <h3 className="text-sm font-semibold">Pitch Intelligence (Separate from Weather)</h3>
          <div className="text-xs text-gray-600">
            <strong>Pitch Report Status:</strong> {pitch.pitchReportStatus}
          </div>
          {pitch.verifiedPitchReports.map((pr) => (
            <div key={pr.id} className="p-2.5 border rounded bg-green-50/50 text-xs">
              <strong>{pr.pitchType ?? 'Verified Report'}</strong> ({pr.publisher}, {pr.reportDate.slice(0, 10)}): {pr.surfaceDescription}
            </div>
          ))}
          {pitch.historicalVenueTendencies && (
            <div className="space-y-2">
              <div className="text-[11px] text-gray-500">{pitch.historicalVenueTendencies.label}</div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <StatCard label="Avg 1st Inn" value={pitch.historicalVenueTendencies.avgFirstInningsScore ?? '—'} />
                <StatCard label="Avg 2nd Inn" value={pitch.historicalVenueTendencies.avgSecondInningsScore ?? '—'} />
                <StatCard label="Bat First Win %" value={pitch.historicalVenueTendencies.battingFirstWinPct !== null ? `${pitch.historicalVenueTendencies.battingFirstWinPct}%` : '—'} />
                <StatCard label="Chasing Win %" value={pitch.historicalVenueTendencies.chasingWinPct !== null ? `${pitch.historicalVenueTendencies.chasingWinPct}%` : '—'} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
