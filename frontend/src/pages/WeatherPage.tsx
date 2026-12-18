import React, { useEffect, useState } from 'react';
import { apiGet } from '../api/client';
import { EmptyState, ErrorState, LoadingState } from '../components/States';

interface VenueOption {
  id: number;
  name: string;
  city?: string | null;
}

interface WeatherResponse {
  venue: VenueOption;
  disclaimer: string;
  records: Array<{
    id: number;
    weatherDate: string;
    temperatureC: number | null;
    relativeHumidityPct: number | null;
    precipitationMm: number | null;
    rainMm: number | null;
    windSpeedKmh: number | null;
    windDirectionDeg: number | null;
    match: { format: string; team1: { name: string }; team2: { name: string } };
  }>;
}

export function WeatherPage() {
  const [venues, setVenues] = useState<VenueOption[]>([]);
  const [venueId, setVenueId] = useState<number | ''>('');
  const [data, setData] = useState<WeatherResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ data: VenueOption[] }>('/venues', { limit: 50 }).then((r) => {
      setVenues(r.data);
      if (r.data.length > 0) setVenueId(r.data[0].id);
    });
  }, []);

  useEffect(() => {
    if (!venueId) return;
    setLoading(true);
    setError(null);
    apiGet<WeatherResponse>(`/venues/${venueId}/weather`)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [venueId]);

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Weather Analytics</h2>

      <div className="bg-white border border-gray-200 rounded p-4">
        <label className="block text-xs text-gray-500 mb-1">Select Venue</label>
        <select value={venueId} onChange={(e) => setVenueId(Number(e.target.value))} className="border rounded px-3 py-1.5 text-sm w-80">
          {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </div>

      {error && <ErrorState message={error} />}
      {loading && <LoadingState />}

      {data && !loading && (
        <div className="space-y-3">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">
            {data.disclaimer}
          </div>
          {data.records.length === 0 ? (
            <EmptyState message="No external weather records synced for this venue yet (weather sync was skipped during initial fast import, or venue coordinates are unavailable)." />
          ) : (
            <div className="bg-white border border-gray-200 rounded overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b text-xs text-gray-500">
                  <tr>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Match</th>
                    <th className="p-2.5">Temp (°C)</th>
                    <th className="p-2.5">Humidity (%)</th>
                    <th className="p-2.5">Rain (mm)</th>
                    <th className="p-2.5">Wind (km/h)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.records.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="p-2.5">{r.weatherDate.slice(0, 10)}</td>
                      <td className="p-2.5">{r.match.team1.name} vs {r.match.team2.name}</td>
                      <td className="p-2.5">{r.temperatureC ?? '—'}</td>
                      <td className="p-2.5">{r.relativeHumidityPct ?? '—'}</td>
                      <td className="p-2.5">{r.rainMm ?? '—'}</td>
                      <td className="p-2.5">{r.windSpeedKmh ?? '—'}</td>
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
