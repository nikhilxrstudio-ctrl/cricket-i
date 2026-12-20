import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, apiPost } from '../api/client';
import { TeamLogo } from './Media';
import { EmptyState, ErrorState, LoadingState, StatCard } from './States';

type PredSubTab = 'prediction' | 'form' | 'players' | 'h2h' | 'venue' | 'weather' | 'news' | 'sources';

interface TeamFormBucket {
  played: number;
  wins: number;
  losses: number;
  tiesOrNr: number;
  winPct: number | null;
  battingFirst: { matches: number; wins: number; winPct: number | null };
  chasing: { matches: number; wins: number; winPct: number | null };
  avgRunsScored: number | null;
  avgWicketsLost: number | null;
  avgRunsConceded: number | null;
  avgWicketsTaken: number | null;
  highestTotal: number | null;
  lowestTotal: number | null;
  recentResults: Array<{ matchId: number; date: string; format: string; opponent: string; result: string }>;
}

interface PredictionPayload {
  predictionId: number;
  matchId: number;
  matchDate: string;
  format: string;
  competition: string | null;
  venue: { id: number; name: string; city: string | null; country: string | null } | null;
  team1: { id: number; name: string; logoUrl: string | null };
  team2: { id: number; name: string; logoUrl: string | null };
  modelVersion: string;
  predictionStage: string;
  predictedWinner: string;
  teamAWinProbability: number;
  teamBWinProbability: number;
  tieOrNoResultProb: number;
  confidenceLevel: string;
  confidenceReason: string;
  missingData: string[];
  generatedAt: string;
  isStale?: boolean;
  staleReason?: string | null;
  factors: Array<{
    factorName: string;
    factorValue: string;
    factorWeight: number;
    factorContribution: number;
    sourceReferences: string;
    explanation: string;
  }>;
  team1Form: { effectiveFormat: string; dateRange: { from: string; to: string }; last5: TeamFormBucket; last10: TeamFormBucket; last12Months: TeamFormBucket };
  team2Form: { effectiveFormat: string; dateRange: { from: string; to: string }; last5: TeamFormBucket; last10: TeamFormBucket; last12Months: TeamFormBucket };
  team1Squad: {
    lineupStatus: string;
    keyBatters: Array<{ playerId: number; name: string; innings: number; runs: number; average: number | null; strikeRate: number | null }>;
    keyBowlers: Array<{ playerId: number; name: string; innings: number; wickets: number; economy: number | null; average: number | null }>;
  };
  team2Squad: {
    lineupStatus: string;
    keyBatters: Array<{ playerId: number; name: string; innings: number; runs: number; average: number | null; strikeRate: number | null }>;
    keyBowlers: Array<{ playerId: number; name: string; innings: number; wickets: number; economy: number | null; average: number | null }>;
  };
  headToHead: {
    overall: { total: number; team1Wins: number; team2Wins: number; tiesOrNr: number };
    last5: { total: number; team1Wins: number; team2Wins: number; tiesOrNr: number };
    last10: { total: number; team1Wins: number; team2Wins: number; tiesOrNr: number };
    sameFormat: { total: number; team1Wins: number; team2Wins: number; tiesOrNr: number };
    atVenue: { total: number; team1Wins: number; team2Wins: number; tiesOrNr: number };
    recentMeetings: Array<{ matchId: number; date: string; format: string; winner: string; venue: string | null }>;
  };
  venueAndPitch: {
    pitchReportStatus: string;
    verifiedPitchReports: Array<{ id: number; reportDate: string; pitchType: string | null; surfaceDescription: string | null; publisher: string | null; sourceUrl: string | null }>;
    historicalVenueTendencies: {
      label: string;
      avgFirstInningsScore: number | null;
      avgSecondInningsScore: number | null;
      battingFirstWinPct: number | null;
      chasingWinPct: number | null;
      completedMatchesWithWinner: number;
    } | null;
  };
  previous3DaysWeather: Array<{
    date: string;
    temperatureC: number | null;
    relativeHumidityPct: number | null;
    precipitationMm: number | null;
    windSpeedKmh: number | null;
    cloudCoverPct: number | null;
    source: string;
    dataType: string;
  }>;
  matchDayWeather: {
    available: boolean;
    message?: string;
    weather: {
      dataType: string;
      sourceName: string;
      temperatureC: number | null;
      tempMinC: number | null;
      tempMaxC: number | null;
      relativeHumidityPct: number | null;
      precipitationMm: number | null;
      precipProbPct: number | null;
      windSpeedKmh: number | null;
      cloudCoverPct: number | null;
      retrievedAt: string;
    } | null;
    indicators: {
      rainRiskIndicator: { level: string; note: string };
      dewRiskIndicator: { level: string; note: string };
      dataTypeLabel: string;
    } | null;
  };
}

interface HistoryRow {
  id: number;
  changeSummary: string;
  generatedAt: string;
  prediction: { predictionStage: string; teamAWinProbability: number; teamBWinProbability: number; confidenceLevel: string };
}

export function MatchPredictionWorkspace({ matchId }: { matchId: number }) {
  const [subTab, setSubTab] = useState<PredSubTab>('prediction');
  const [data, setData] = useState<PredictionPayload | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet<PredictionPayload>(`/predictions/matches/${matchId}`),
      apiGet<HistoryRow[]>(`/predictions/matches/${matchId}/history`),
    ])
      .then(([p, h]) => {
        setData(p);
        setHistory(h);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [matchId]);

  const handleRefresh = () => {
    setRefreshing(true);
    apiPost<PredictionPayload>(`/predictions/matches/${matchId}/refresh`, {})
      .then(() => load())
      .catch((e) => setError(e.message))
      .finally(() => setRefreshing(false));
  };

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;
  if (!data) return <EmptyState message="Prediction unavailable." />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2">
        {(
          [
            ['prediction', 'AI Prediction'],
            ['form', 'Team Form'],
            ['players', 'Player Analysis'],
            ['h2h', 'Head-to-Head'],
            ['venue', 'Venue & Pitch'],
            ['weather', 'Weather (3-Day + Match Day)'],
            ['news', 'News Intelligence'],
            ['sources', 'Sources & Data Quality'],
          ] as Array<[PredSubTab, string]>
        ).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setSubTab(k)}
            className={`px-3 py-1.5 rounded text-xs font-medium ${
              subTab === k ? 'bg-blue-700 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {subTab === 'prediction' && (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold">
                  {data.team1.name} vs {data.team2.name} — Match Prediction
                </h3>
                <div className="text-xs text-gray-500 flex flex-wrap items-center gap-1.5">
                  <span>
                    Prediction #{data.predictionId} • Stage: <strong className="uppercase">{data.predictionStage}</strong> • Model: {data.modelVersion} • Updated: {data.generatedAt.slice(0, 16)}Z
                  </span>
                  {data.isStale && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold border border-amber-300" title={data.staleReason || 'Cached prediction'}>
                      STALE
                    </span>
                  )}
                </div>
              </div>
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {refreshing ? 'Refreshing...' : 'Refresh Prediction'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              <div className="flex items-center gap-3 p-3 bg-blue-50 border border-blue-200 rounded">
                <TeamLogo name={data.team1.name} logoUrl={data.team1.logoUrl} size={36} />
                <div>
                  <div className="text-xs text-gray-600">{data.team1.name}</div>
                  <div className="text-2xl font-bold text-blue-800">{data.teamAWinProbability}%</div>
                </div>
              </div>
              <div className="text-center p-3 bg-gray-50 border rounded text-xs space-y-1">
                <div className="text-gray-500">Confidence Level</div>
                <div className="text-base font-bold">{data.confidenceLevel}</div>
                <div className="text-[11px] text-gray-500">{data.confidenceReason}</div>
              </div>
              <div className="flex items-center justify-end gap-3 p-3 bg-emerald-50 border border-emerald-200 rounded">
                <div className="text-right">
                  <div className="text-xs text-gray-600">{data.team2.name}</div>
                  <div className="text-2xl font-bold text-emerald-800">{data.teamBWinProbability}%</div>
                </div>
                <TeamLogo name={data.team2.name} logoUrl={data.team2.logoUrl} size={36} />
              </div>
            </div>

            <div className="w-full h-3 bg-emerald-500 rounded overflow-hidden flex">
              <div className="bg-blue-700 h-full" style={{ width: `${data.teamAWinProbability}%` }} />
            </div>

            {data.missingData.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
                <strong>Missing / Pending Information (What Could Change the Prediction):</strong>{' '}
                {data.missingData.join(' • ')}
              </div>
            )}
          </div>

          <div className="bg-white border border-gray-200 rounded p-4 overflow-x-auto">
            <h4 className="text-sm font-semibold mb-2">Prediction Factor Breakdown &amp; Explanations</h4>
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-gray-50">
                <tr>
                  <th className="p-2">Factor</th>
                  <th className="p-2">Observed Value</th>
                  <th className="p-2 text-right">Weight</th>
                  <th className="p-2 text-right">Contribution</th>
                  <th className="p-2">Explanation</th>
                </tr>
              </thead>
              <tbody>
                {data.factors.map((f, i) => (
                  <tr key={i} className="border-b">
                    <td className="p-2 font-medium">{f.factorName}</td>
                    <td className="p-2">{f.factorValue}</td>
                    <td className="p-2 text-right">{(f.factorWeight * 100).toFixed(0)}%</td>
                    <td className="p-2 text-right font-mono">{f.factorContribution > 0 ? `+${f.factorContribution}` : f.factorContribution}</td>
                    <td className="p-2 text-gray-600">{f.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {history.length > 0 && (
            <div className="bg-white border border-gray-200 rounded p-4 text-xs space-y-1">
              <h4 className="text-sm font-semibold mb-1">Prediction Version History</h4>
              {history.map((h) => (
                <div key={h.id} className="border-b py-1 flex justify-between">
                  <span>{h.changeSummary}</span>
                  <span className="text-gray-500">{h.generatedAt.slice(0, 16)}Z</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'form' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[
            { name: data.team1.name, form: data.team1Form },
            { name: data.team2.name, form: data.team2Form },
          ].map(({ name, form }) => (
            <div key={name} className="bg-white border border-gray-200 rounded p-4 space-y-3 text-xs">
              <div className="flex justify-between items-center">
                <h4 className="text-sm font-semibold">{name} ({form.effectiveFormat})</h4>
                <span className="text-gray-500">{form.dateRange.from} to {form.dateRange.to}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <StatCard label="Last 5 (W-L)" value={`${form.last5.wins}-${form.last5.losses}`} />
                <StatCard label="Last 10 (W-L)" value={`${form.last10.wins}-${form.last10.losses}`} />
                <StatCard label="12m Win %" value={form.last12Months.winPct !== null ? `${form.last12Months.winPct}%` : '—'} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-gray-700">
                <div><strong>Bat First:</strong> {form.last12Months.battingFirst.wins}/{form.last12Months.battingFirst.matches} wins ({form.last12Months.battingFirst.winPct ?? '—'}%)</div>
                <div><strong>Chasing:</strong> {form.last12Months.chasing.wins}/{form.last12Months.chasing.matches} wins ({form.last12Months.chasing.winPct ?? '—'}%)</div>
                <div><strong>Avg Runs Scored:</strong> {form.last12Months.avgRunsScored ?? '—'}</div>
                <div><strong>Avg Runs Conceded:</strong> {form.last12Months.avgRunsConceded ?? '—'}</div>
                <div><strong>Highest / Lowest:</strong> {form.last12Months.highestTotal ?? '—'} / {form.last12Months.lowestTotal ?? '—'}</div>
              </div>
              <div>
                <strong>Chronological Recent Results:</strong>
                <div className="flex flex-wrap gap-1 mt-1">
                  {form.last10.recentResults.map((r) => (
                    <span
                      key={r.matchId}
                      title={`${r.date} vs ${r.opponent} (${r.format})`}
                      className={`px-2 py-0.5 rounded font-semibold ${
                        r.result === 'W' ? 'bg-green-100 text-green-800' : r.result === 'L' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      {r.result}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'players' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[
            { name: data.team1.name, sq: data.team1Squad },
            { name: data.team2.name, sq: data.team2Squad },
          ].map(({ name, sq }) => (
            <div key={name} className="bg-white border border-gray-200 rounded p-4 space-y-3 text-xs">
              <div className="flex justify-between items-center">
                <h4 className="text-sm font-semibold">{name}</h4>
                <span className="px-2 py-0.5 rounded bg-gray-100 border">{sq.lineupStatus}</span>
              </div>
              <div>
                <div className="font-semibold mb-1">Key Batters</div>
                {sq.keyBatters.length === 0 ? (
                  <div className="text-gray-500">No batting records available.</div>
                ) : (
                  <table className="w-full text-left">
                    <thead className="border-b bg-gray-50">
                      <tr><th className="p-1.5">Batter</th><th className="p-1.5 text-right">Runs</th><th className="p-1.5 text-right">Avg</th><th className="p-1.5 text-right">SR</th></tr>
                    </thead>
                    <tbody>
                      {sq.keyBatters.map((b) => (
                        <tr key={b.playerId} className="border-b">
                          <td className="p-1.5">{b.name}</td>
                          <td className="p-1.5 text-right">{b.runs}</td>
                          <td className="p-1.5 text-right">{b.average ?? '—'}</td>
                          <td className="p-1.5 text-right">{b.strikeRate ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div>
                <div className="font-semibold mb-1">Key Bowlers</div>
                {sq.keyBowlers.length === 0 ? (
                  <div className="text-gray-500">No bowling records available.</div>
                ) : (
                  <table className="w-full text-left">
                    <thead className="border-b bg-gray-50">
                      <tr><th className="p-1.5">Bowler</th><th className="p-1.5 text-right">Wkts</th><th className="p-1.5 text-right">Econ</th><th className="p-1.5 text-right">Avg</th></tr>
                    </thead>
                    <tbody>
                      {sq.keyBowlers.map((b) => (
                        <tr key={b.playerId} className="border-b">
                          <td className="p-1.5">{b.name}</td>
                          <td className="p-1.5 text-right">{b.wickets}</td>
                          <td className="p-1.5 text-right">{b.economy ?? '—'}</td>
                          <td className="p-1.5 text-right">{b.average ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'h2h' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Total Meetings" value={data.headToHead.overall.total} />
            <StatCard label={`${data.team1.name} Wins`} value={data.headToHead.overall.team1Wins} />
            <StatCard label={`${data.team2.name} Wins`} value={data.headToHead.overall.team2Wins} />
            <StatCard label="Same Format" value={`${data.headToHead.sameFormat.team1Wins}-${data.headToHead.sameFormat.team2Wins} (${data.headToHead.sameFormat.total})`} />
          </div>
          {data.headToHead.recentMeetings.length === 0 ? (
            <EmptyState message="No historical head-to-head meetings in imported dataset." />
          ) : (
            <table className="w-full text-left">
              <thead className="border-b bg-gray-50">
                <tr><th className="p-2">Date</th><th className="p-2">Format</th><th className="p-2">Venue</th><th className="p-2">Result</th></tr>
              </thead>
              <tbody>
                {data.headToHead.recentMeetings.map((m) => (
                  <tr key={m.matchId} className="border-b">
                    <td className="p-2">{m.date}</td>
                    <td className="p-2">{m.format}</td>
                    <td className="p-2">{m.venue ?? '—'}</td>
                    <td className="p-2 font-medium">{m.winner}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'venue' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-3 text-xs">
          <div><strong>Pitch Report Status:</strong> {data.venueAndPitch.pitchReportStatus}</div>
          {data.venueAndPitch.verifiedPitchReports.map((pr) => (
            <div key={pr.id} className="p-2.5 border rounded bg-green-50/50">
              <strong>{pr.pitchType}</strong> ({pr.publisher}, {pr.reportDate.slice(0, 10)}): {pr.surfaceDescription}
            </div>
          ))}
          {data.venueAndPitch.historicalVenueTendencies && (
            <div className="space-y-2 pt-2">
              <div className="text-gray-500">{data.venueAndPitch.historicalVenueTendencies.label}</div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatCard label="Avg 1st Inn" value={data.venueAndPitch.historicalVenueTendencies.avgFirstInningsScore ?? '—'} />
                <StatCard label="Avg 2nd Inn" value={data.venueAndPitch.historicalVenueTendencies.avgSecondInningsScore ?? '—'} />
                <StatCard label="Bat First Win %" value={data.venueAndPitch.historicalVenueTendencies.battingFirstWinPct !== null ? `${data.venueAndPitch.historicalVenueTendencies.battingFirstWinPct}%` : '—'} />
                <StatCard label="Chasing Win %" value={data.venueAndPitch.historicalVenueTendencies.chasingWinPct !== null ? `${data.venueAndPitch.historicalVenueTendencies.chasingWinPct}%` : '—'} />
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'weather' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
            <h4 className="text-sm font-semibold">Previous 3 Days&apos; Weather (Venue Context Only, Not Pitch Report)</h4>
            {data.previous3DaysWeather.length === 0 ? (
              <div className="text-gray-500">Previous 3 days weather unavailable for this venue/date.</div>
            ) : (
              <table className="w-full text-left">
                <thead className="border-b bg-gray-50">
                  <tr>
                    <th className="p-2">Date</th>
                    <th className="p-2 text-right">Temp (°C)</th>
                    <th className="p-2 text-right">Humidity (%)</th>
                    <th className="p-2 text-right">Precip (mm)</th>
                    <th className="p-2 text-right">Wind (km/h)</th>
                    <th className="p-2">Source / Type</th>
                  </tr>
                </thead>
                <tbody>
                  {data.previous3DaysWeather.map((w) => (
                    <tr key={w.date} className="border-b">
                      <td className="p-2">{w.date}</td>
                      <td className="p-2 text-right">{w.temperatureC ?? '—'}</td>
                      <td className="p-2 text-right">{w.relativeHumidityPct ?? '—'}</td>
                      <td className="p-2 text-right">{w.precipitationMm ?? '—'}</td>
                      <td className="p-2 text-right">{w.windSpeedKmh ?? '—'}</td>
                      <td className="p-2">{w.source} ({w.dataType})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="bg-white border border-gray-200 rounded p-4 space-y-2">
            <h4 className="text-sm font-semibold">Match-Day Forecast</h4>
            {!data.matchDayWeather.available || !data.matchDayWeather.weather ? (
              <div className="text-gray-500">{data.matchDayWeather.message || 'Forecast not yet available.'}</div>
            ) : (
              <>
                <div className="text-gray-500">
                  {data.matchDayWeather.indicators?.dataTypeLabel} • Retrieved: {data.matchDayWeather.weather.retrievedAt.slice(0, 16)}Z
                </div>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                  <StatCard label="Temp (°C)" value={data.matchDayWeather.weather.temperatureC ?? '—'} />
                  <StatCard label="Rain Prob" value={data.matchDayWeather.weather.precipProbPct !== null ? `${data.matchDayWeather.weather.precipProbPct}%` : '—'} />
                  <StatCard label="Precip (mm)" value={data.matchDayWeather.weather.precipitationMm ?? '—'} />
                  <StatCard label="Humidity (%)" value={data.matchDayWeather.weather.relativeHumidityPct ?? '—'} />
                  <StatCard label="Wind (km/h)" value={data.matchDayWeather.weather.windSpeedKmh ?? '—'} />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {subTab === 'news' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-3 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-2">
            <div>
              <h4 className="text-sm font-semibold">Match-Specific 5-Day News Intelligence</h4>
              <p className="text-gray-500">
                Checked {(data as any).newsIntelligence?.totalChecked ?? 0} articles • Included (relevant):{' '}
                <strong>{(data as any).newsIntelligence?.includedCount ?? 0}</strong> • Excluded (irrelevant):{' '}
                {(data as any).newsIntelligence?.excludedCount ?? 0}
              </p>
            </div>
          </div>

          {[
            ['Last 24 Hours (Priority)', (data as any).newsIntelligence?.last24h ?? []],
            ['Previous 2–3 Days', (data as any).newsIntelligence?.days2to3 ?? []],
            ['4–5 Days Before Match', (data as any).newsIntelligence?.days4to5 ?? []],
          ].map(([bucketLabel, list]) => (
            <div key={String(bucketLabel)} className="space-y-1.5">
              <div className="font-semibold text-gray-700">{bucketLabel}</div>
              {(list as any[]).length === 0 ? (
                <div className="p-2 bg-gray-50 border rounded text-gray-500">
                  No directly relevant articles found in this window.
                </div>
              ) : (
                (list as any[]).map((item: any) => (
                  <div key={item.id} className="p-2 border rounded space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <a href={item.url} target="_blank" rel="noreferrer" className="font-medium text-blue-700 hover:underline">
                        {item.title}
                      </a>
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                        {item.relevanceCategory} • {item.impactLevel}
                      </span>
                    </div>
                    {item.summary && <div className="text-gray-600">{item.summary}</div>}
                    <div className="text-[11px] text-gray-500">
                      Source: {item.sourceName} • Published: {item.publishedAt ? String(item.publishedAt).slice(0, 16) : 'Unknown'}
                    </div>
                  </div>
                ))
              )}
            </div>
          ))}

          <div className="p-2 bg-slate-50 border rounded text-gray-600">
            {(data as any).newsIntelligence?.historicalNewsNote}
          </div>
        </div>
      )}

      {subTab === 'sources' && (
        <div className="bg-white border border-gray-200 rounded p-4 space-y-2 text-xs">
          <h4 className="text-sm font-semibold">Data Sources, Freshness &amp; Missing Information</h4>
          <ul className="list-disc pl-5 space-y-1 text-gray-700">
            <li><strong>Historical Matches &amp; Players:</strong> Cricsheet JSON (ODC-By) in PostgreSQL</li>
            <li><strong>Upcoming Schedule:</strong> TheSportsDB Free Public v1 API</li>
            <li><strong>Weather Forecast &amp; 3-Day Context:</strong> Open-Meteo Forecast / ERA5 Archive (CC BY 4.0)</li>
            <li><strong>Pitch Reports:</strong> Verified admin / official source URLs only (never inferred from weather)</li>
          </ul>
          <div className="pt-2">
            <strong>Missing Data Flagged:</strong> {data.missingData.length > 0 ? data.missingData.join('; ') : 'None'}
          </div>
        </div>
      )}
    </div>
  );
}
