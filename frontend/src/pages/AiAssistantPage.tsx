import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api/client';
import { TeamComparisonData, TeamWinEdgePanel } from '../components/TeamWinEdgePanel';

interface DataCoverage {
  dateRange: { from: string | null; to: string | null };
  matchCount: number;
  source: string;
  limitations: string;
}

interface AskResponse {
  intent: string;
  providerUsed?: string;
  answer: string;
  supportingStats: Array<Record<string, unknown>>;
  teamComparison?: TeamComparisonData;
  dataCoverage: DataCoverage;
}

interface AiStatus {
  mode: string;
  geminiConfigured?: boolean;
  geminiModel?: string;
  ollamaReachable: boolean;
  cost: string;
  note: string;
}

interface PredictionStatus {
  modelTrained: boolean;
  status: string;
  separatedFromHistoricalFacts: boolean;
  message: string;
  leakageSafeguards: string[];
}

interface IntelligenceSummary {
  geminiStatus: {
    mode: string;
    geminiConfigured: boolean;
    model: string;
    usage?: {
      requestsTotal: number;
      requestsSucceeded: number;
      cacheHits: number;
      fallbacksToDeterministic: number;
      totalTokens: number;
      lastSuccessAt: string | null;
      lastErrorCategory: string | null;
    };
    predictionAuthority: string;
  };
  evidence: {
    totalRawEvidence: number;
    lastCollectedAt: string | null;
    sources: Array<{ sourceName: string; count: number }>;
  };
  facts: {
    total: number;
    byStatus: Record<string, number>;
    pointInTimeVerified: number;
  };
  models: {
    activePreMatchModel: string;
    activeLiveT20Model: string;
    geminiModifiesProbabilities: boolean;
  };
}

interface PlayerSummary {
  id: number;
  name: string;
  fullName: string | null;
}

interface PlayerInsights {
  player: { id: number; name: string; fullName: string | null; role: string | null };
  format: string;
  summary: string;
  providerUsed: string;
  strengths: string[];
  weaknesses: string[];
  patterns: string[];
  recentForm: { trend: string; summary: string };
  dataCoverage: DataCoverage & { datasetTotalMatches?: number };
}

const EXAMPLE_QUESTIONS = [
  'Who scored the most runs in the last 10 matches?',
  'Compare Virat Kohli and Rohit Sharma in ODI',
  'Which bowler has the best death-over economy?',
  'Which batter performs better while chasing?',
  'Identify players with improving recent form',
  'Show L Wolvaardt against India',
  'Compare India and Sri Lanka',
  'Which ground has the highest average T20 score?',
  'Is batting first more successful at Dubai International Cricket Stadium?',
  "Compare Edgbaston and Lord's in T20",
  'How many runs did D Padikkal score against K Nuwantha?',
  'Which bowler has dismissed AK Markram most often in the imported dataset?',
];

export function AiAssistantPage() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [predStatus, setPredStatus] = useState<PredictionStatus | null>(null);
  const [question, setQuestion] = useState('Who scored the most runs in the last 10 matches?');
  const [askLoading, setAskLoading] = useState(false);
  const [askResult, setAskResult] = useState<AskResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const [playerSearch, setPlayerSearch] = useState('');
  const [players, setPlayers] = useState<PlayerSummary[]>([]);
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | ''>('');
  const [format, setFormat] = useState('');
  const [insights, setInsights] = useState<PlayerInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [upcomingPreds, setUpcomingPreds] = useState<any[]>([]);
  const [intelSummary, setIntelSummary] = useState<IntelligenceSummary | null>(null);

  useEffect(() => {
    apiGet<AiStatus>('/ai/status').then(setStatus).catch(() => {});
    apiGet<PredictionStatus>('/ai/predictions/status').then(setPredStatus).catch(() => {});
    apiGet<IntelligenceSummary>('/ai/intelligence-summary').then(setIntelSummary).catch(() => {});
    apiGet<{ data: any[] }>('/predictions/upcoming')
      .then((res) => setUpcomingPreds(res.data || []))
      .catch(() => {});
    apiGet<{ data: PlayerSummary[] }>('/players', { limit: 25 })
      .then((res) => {
        setPlayers(res.data || []);
        if (res.data?.length) setSelectedPlayerId(res.data[0].id);
      })
      .catch(() => {});
  }, []);

  const handleAsk = async (q?: string) => {
    const query = (q ?? question).trim();
    if (!query) return;
    if (q) setQuestion(q);
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await apiPost<AskResponse>('/ai/ask', { question: query });
      setAskResult(res);
    } catch (e) {
      setAskError(e instanceof Error ? e.message : 'Query failed');
    } finally {
      setAskLoading(false);
    }
  };

  const handleSearchPlayers = async () => {
    const res = await apiGet<{ data: PlayerSummary[] }>('/players', {
      search: playerSearch.trim() || undefined,
      limit: 25,
    });
    setPlayers(res.data || []);
    if (res.data?.length) {
      setSelectedPlayerId(res.data[0].id);
    }
  };

  useEffect(() => {
    if (!selectedPlayerId) return;
    setInsightsLoading(true);
    apiGet<PlayerInsights>(`/ai/players/${selectedPlayerId}/insights`, {
      format: format || undefined,
    })
      .then(setInsights)
      .catch(() => setInsights(null))
      .finally(() => setInsightsLoading(false));
  }, [selectedPlayerId, format]);

  const statColumns =
    askResult && askResult.supportingStats.length > 0
      ? Object.keys(askResult.supportingStats[0]).filter((k) => {
          const val = askResult.supportingStats[0][k];
          return typeof val !== 'object' || val === null;
        })
      : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">AI Cricket Intelligence</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Grounded strictly in PostgreSQL Cricsheet records — all numbers are computed by backend queries.
          </p>
        </div>
        {status && (
          <div className="text-xs bg-slate-100 border border-slate-200 rounded px-3 py-1.5 text-slate-700">
            Mode: <span className="font-medium">{status.mode}{status.mode === 'gemini' && status.geminiModel ? ` (${status.geminiModel})` : ''}</span> · Cost:{' '}
            <span className="font-medium text-emerald-700">{status.cost}</span>
          </div>
        )}
      </div>

      {/* Verified Cricket Intelligence & Dual-AI Transparency Panel */}
      {intelSummary && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">Verified Cricket Intelligence Status</h2>
              <p className="text-xs text-slate-500">
                Gemini is a research &amp; extraction assistant only — it does not calculate or overwrite ML win probabilities.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                Pre-match: {intelSummary.models.activePreMatchModel}
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                Live T20: {intelSummary.models.activeLiveT20Model}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
            <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
              <div className="text-slate-500 text-[11px]">Gemini</div>
              <div className="font-semibold text-slate-900">
                {intelSummary.geminiStatus.geminiConfigured ? intelSummary.geminiStatus.mode : 'Not configured'}
              </div>
              <div className="text-[10px] text-slate-500 truncate">{intelSummary.geminiStatus.model}</div>
            </div>
            <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
              <div className="text-slate-500 text-[11px]">Raw Evidence</div>
              <div className="font-semibold text-slate-900">{intelSummary.evidence.totalRawEvidence}</div>
              <div className="text-[10px] text-slate-500">
                {intelSummary.evidence.lastCollectedAt ? intelSummary.evidence.lastCollectedAt.slice(0, 10) : 'None'}
              </div>
            </div>
            <div className="border border-slate-200 rounded p-2.5 bg-emerald-50/60">
              <div className="text-emerald-700 text-[11px]">Verified Facts</div>
              <div className="font-semibold text-emerald-900">{intelSummary.facts.byStatus.VERIFIED ?? 0}</div>
              <div className="text-[10px] text-emerald-700">PIT: {intelSummary.facts.pointInTimeVerified}</div>
            </div>
            <div className="border border-slate-200 rounded p-2.5 bg-amber-50/60">
              <div className="text-amber-700 text-[11px]">Pending Review</div>
              <div className="font-semibold text-amber-900">{intelSummary.facts.byStatus.PENDING_REVIEW ?? 0}</div>
              <div className="text-[10px] text-amber-700">Not used in ML</div>
            </div>
            <div className="border border-slate-200 rounded p-2.5 bg-rose-50/60">
              <div className="text-rose-700 text-[11px]">Conflicted / Rejected</div>
              <div className="font-semibold text-rose-900">
                {(intelSummary.facts.byStatus.CONFLICTED ?? 0)} / {(intelSummary.facts.byStatus.REJECTED ?? 0)}
              </div>
              <div className="text-[10px] text-rose-700">Expired: {intelSummary.facts.byStatus.EXPIRED ?? 0}</div>
            </div>
            <div className="border border-slate-200 rounded p-2.5 bg-slate-50">
              <div className="text-slate-500 text-[11px]">Sources</div>
              <div className="font-semibold text-slate-900">{intelSummary.evidence.sources.length}</div>
              <div className="text-[10px] text-slate-500 truncate">
                {intelSummary.evidence.sources.map((s) => s.sourceName).slice(0, 2).join(', ') || 'None'}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Unified Upcoming Match AI Predictions (Single Source of Truth) */}
      {upcomingPreds.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">Unified Upcoming Match AI Predictions</h2>
              <p className="text-xs text-slate-500">
                Powered by the same stored MatchPrediction records shown on Match Details &amp; AI Prediction subtab
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {upcomingPreds.slice(0, 6).map((m: any) => (
              <div key={m.matchId ?? m.id} className="border rounded p-3 bg-slate-50 space-y-1">
                <div className="font-semibold text-slate-900">
                  {m.team1?.name} vs {m.team2?.name}
                </div>
                <div className="text-slate-500">
                  {String(m.matchDate).slice(0, 10)} • {m.format}
                </div>
                {m.teamAWinProbability !== undefined ? (
                  <div className="pt-1 space-y-0.5">
                    <div className="font-medium text-blue-800">
                      {m.teamAWinProbability}% vs {m.teamBWinProbability}% ({m.confidenceLevel})
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Prediction #{m.predictionId} • {m.modelVersion} • {m.predictionStage}
                    </div>
                  </div>
                ) : (
                  <div className="text-slate-500">Pending generation</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Natural Language Cricket Assistant */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-800">Natural Language Cricket Assistant</h2>
        <div className="flex gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAsk()}
            placeholder="Ask a cricket analytics question..."
            className="flex-1 border border-slate-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            onClick={() => handleAsk()}
            disabled={askLoading}
            className="bg-blue-600 text-white text-sm font-medium px-4 py-2 rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {askLoading ? 'Querying...' : 'Ask'}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {EXAMPLE_QUESTIONS.map((ex) => (
            <button
              key={ex}
              onClick={() => handleAsk(ex)}
              className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded border border-slate-200"
            >
              {ex}
            </button>
          ))}
        </div>

        {askError && (
          <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">{askError}</div>
        )}

        {askResult && (
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Intent: <code className="text-slate-700">{askResult.intent}</code></span>
              {askResult.providerUsed && <span>Engine: {askResult.providerUsed}</span>}
            </div>
            <p className="text-sm text-slate-900 bg-blue-50/60 border border-blue-100 rounded p-3">
              {askResult.answer}
            </p>

            {askResult.supportingStats.length > 0 && statColumns.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      {statColumns.map((col) => (
                        <th key={col} className="px-3 py-2 font-medium">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {askResult.supportingStats.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        {statColumns.map((col) => (
                          <td key={col} className="px-3 py-2 text-slate-800">
                            {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {askResult.teamComparison && <TeamWinEdgePanel teamComparison={askResult.teamComparison} />}

            <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-2.5">
              <strong>Data Coverage:</strong> {askResult.dataCoverage.matchCount} matches · Date range:{' '}
              {askResult.dataCoverage.dateRange.from || 'N/A'} to {askResult.dataCoverage.dateRange.to || 'N/A'} ·{' '}
              {askResult.dataCoverage.limitations}
            </div>
          </div>
        )}
      </section>

      {/* AI Player Intelligence */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-800">AI Player Intelligence Report</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={playerSearch}
              onChange={(e) => setPlayerSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearchPlayers()}
              placeholder="Search player..."
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
            />
            <button
              onClick={handleSearchPlayers}
              className="bg-slate-800 text-white text-xs px-3 py-1.5 rounded hover:bg-slate-900"
            >
              Find
            </button>
            <select
              value={selectedPlayerId}
              onChange={(e) => setSelectedPlayerId(Number(e.target.value))}
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
            >
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName || p.name}
                </option>
              ))}
            </select>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
            >
              <option value="">All Formats</option>
              <option value="T20">T20</option>
              <option value="ODI">ODI</option>
              <option value="Test">Test</option>
            </select>
          </div>
        </div>

        {insightsLoading && <div className="text-xs text-slate-500">Generating verified player report...</div>}

        {insights && !insightsLoading && (
          <div className="space-y-4">
            <p className="text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded p-3">
              {insights.summary}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="border border-emerald-200 bg-emerald-50/40 rounded p-3 space-y-1.5">
                <h3 className="text-xs font-semibold text-emerald-900 uppercase">Strengths</h3>
                <ul className="text-xs text-slate-700 space-y-1 list-disc pl-4">
                  {insights.strengths.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="border border-amber-200 bg-amber-50/40 rounded p-3 space-y-1.5">
                <h3 className="text-xs font-semibold text-amber-900 uppercase">Watchouts / Weaknesses</h3>
                {insights.weaknesses.length > 0 ? (
                  <ul className="text-xs text-slate-700 space-y-1 list-disc pl-4">
                    {insights.weaknesses.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No major statistical weaknesses flagged for this sample.</p>
                )}
              </div>
              <div className="border border-blue-200 bg-blue-50/40 rounded p-3 space-y-1.5">
                <h3 className="text-xs font-semibold text-blue-900 uppercase">
                  Patterns & Form ({insights.recentForm.trend})
                </h3>
                <p className="text-xs text-slate-700">{insights.recentForm.summary}</p>
                <ul className="text-xs text-slate-700 space-y-1 list-disc pl-4">
                  {insights.patterns.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="text-xs text-slate-500">
              Coverage: {insights.dataCoverage.matchCount} player matches · {insights.dataCoverage.dateRange.from} to{' '}
              {insights.dataCoverage.dateRange.to} · {insights.dataCoverage.limitations}
            </div>
          </div>
        )}
      </section>

      {/* Predictions — Strictly Separated */}
      {predStatus && (
        <section className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Predictive Models (Separate from Historical Facts)
            </h2>
            <span className="text-xs font-medium bg-amber-100 text-amber-800 px-2 py-0.5 rounded">
              {predStatus.status}
            </span>
          </div>
          <p className="text-xs text-slate-600">{predStatus.message}</p>
        </section>
      )}
    </div>
  );
}
