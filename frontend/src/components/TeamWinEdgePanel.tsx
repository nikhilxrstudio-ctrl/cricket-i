import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface TeamComparisonTeam {
  name: string;
  formEdgeSharePct: number;
  overallWinPct: number;
  recent5WinPct: number;
  matches: number;
  wins: number;
  h2hWins: number;
  topBatters: Array<{ name: string; innings: number; runs: number; strikeRate: number }>;
  topBowlers: Array<{ name: string; innings: number; wickets: number; economy: number }>;
  recentMatches: Array<{
    matchId: number;
    date: string;
    format: string;
    opponent: string;
    venue: string | null;
    outcome: string;
  }>;
}

export interface TeamComparisonData {
  edgeChartLabel: string;
  analysisScopeLabel?: string;
  teams: TeamComparisonTeam[];
  weatherSummary: {
    recordedMatches: number;
    avgTempC: number | null;
    avgHumidity: number | null;
    rainAffected: number;
  } | null;
}

const CHART_COLORS = ['#2563eb', '#0d9488'];

export function TeamWinEdgePanel({ teamComparison }: { teamComparison: TeamComparisonData }) {
  if (!teamComparison || teamComparison.teams.length !== 2) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40">
          <h3 className="text-xs font-semibold text-slate-700 mb-1">Historical Win-Edge Share (%)</h3>
          <p className="text-[11px] text-slate-500 mb-1">{teamComparison.edgeChartLabel}</p>
          {teamComparison.analysisScopeLabel && (
            <p className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-100 rounded px-2 py-0.5 inline-block mb-2">
              {teamComparison.analysisScopeLabel}
            </p>
          )}
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={teamComparison.teams.map((t) => ({
                    name: `${t.name} (${t.formEdgeSharePct}%)`,
                    value: t.formEdgeSharePct,
                  }))}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="48%"
                  startAngle={90}
                  endAngle={-270}
                  paddingAngle={3}
                  innerRadius={46}
                  outerRadius={72}
                  labelLine={false}
                >
                  {teamComparison.teams.map((t, idx) => (
                    <Cell key={t.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(val: number) => `${val}%`} />
                <Legend verticalAlign="bottom" height={28} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2">
            <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-slate-200">
              {teamComparison.teams.map((t, idx) => (
                <div
                  key={t.name}
                  style={{
                    width: `${t.formEdgeSharePct}%`,
                    backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40">
          <h3 className="text-xs font-semibold text-slate-700 mb-1">1-Year Win % vs Recent 5 Matches Win %</h3>
          <p className="text-[11px] text-slate-500 mb-2">Computed directly from PostgreSQL match results</p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={teamComparison.teams.map((t) => ({
                  team: t.name,
                  '1-Year Win %': t.overallWinPct,
                  'Last 5 Matches %': t.recent5WinPct,
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="team" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val: number) => `${val}%`} />
                <Legend />
                <Bar dataKey="1-Year Win %" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Last 5 Matches %" fill="#0d9488" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {teamComparison.weatherSummary && (
        <div className="text-xs bg-sky-50 border border-sky-200 text-sky-900 rounded p-2.5">
          <strong>Recorded Weather Context ({teamComparison.weatherSummary.recordedMatches} matches):</strong> Avg Temp{' '}
          {teamComparison.weatherSummary.avgTempC ?? 'N/A'}°C · Avg Humidity{' '}
          {teamComparison.weatherSummary.avgHumidity ?? 'N/A'}% · Rain-affected matches:{' '}
          {teamComparison.weatherSummary.rainAffected}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {teamComparison.teams.map((team, idx) => (
          <div key={team.name} className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                />
                {team.name}
              </h4>
              <span className="text-xs text-slate-600">
                {team.wins}/{team.matches} wins ({team.overallWinPct}%)
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="font-semibold text-slate-700 mb-1">Top Batters (1Y)</div>
                <ul className="space-y-1 text-slate-600">
                  {team.topBatters.map((b) => (
                    <li key={b.name} className="flex justify-between gap-1">
                      <span className="truncate">{b.name}</span>
                      <span className="font-medium text-slate-800 whitespace-nowrap">
                        {b.runs} ({b.strikeRate} SR)
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-700 mb-1">Top Bowlers (1Y)</div>
                <ul className="space-y-1 text-slate-600">
                  {team.topBowlers.map((bw) => (
                    <li key={bw.name} className="flex justify-between gap-1">
                      <span className="truncate">{bw.name}</span>
                      <span className="font-medium text-slate-800 whitespace-nowrap">
                        {bw.wickets}w ({bw.economy} Econ)
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-700 mb-1">Last 5 Matches</div>
              <div className="space-y-1 text-xs">
                {team.recentMatches.map((rm) => (
                  <div key={rm.matchId} className="flex items-center justify-between bg-slate-50 rounded px-2 py-1">
                    <span className="text-slate-600 truncate">
                      {rm.date} · {rm.format} vs {rm.opponent}
                    </span>
                    <span
                      className={`font-medium ml-2 ${
                        rm.outcome === 'Won'
                          ? 'text-emerald-700'
                          : rm.outcome === 'Lost'
                          ? 'text-rose-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {rm.outcome}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
