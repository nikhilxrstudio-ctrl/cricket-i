import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';

interface PerformanceSummary {
  derivationVersion: string;
  careerBatting: { rows: number; players: number };
  careerBowling: { rows: number; players: number };
  phaseStats: { rows: number; players: number };
  fieldingStats: { rows: number; players: number };
  splits: { rows: number; players: number };
  batterBowlerMatchups: { rows: number };
  watermark: {
    status: string;
    last_max_match_id: number | null;
    last_max_delivery_id: string | number | null;
    last_run_at: string | null;
    players_processed: number;
  } | null;
}

export function PerformanceEngineCard() {
  const [data, setData] = useState<PerformanceSummary | null>(null);
  const [queue, setQueue] = useState<{ totals: { total: number; researched: number } } | null>(null);

  useEffect(() => {
    apiGet<PerformanceSummary>('/cricket-intelligence/performance/summary')
      .then(setData)
      .catch(() => setData(null));
    apiGet<{ totals: { total: number; researched: number } }>('/cricket-intelligence/collection/queue-summary')
      .then(setQueue)
      .catch(() => setQueue(null));
  }, []);

  if (!data) return null;

  const cards = [
    { label: 'Career Batting', value: data.careerBatting.players.toLocaleString(), sub: `${data.careerBatting.rows.toLocaleString()} format rows` },
    { label: 'Career Bowling', value: data.careerBowling.players.toLocaleString(), sub: `${data.careerBowling.rows.toLocaleString()} format rows` },
    { label: 'Phase Stats', value: data.phaseStats.players.toLocaleString(), sub: `${data.phaseStats.rows.toLocaleString()} phase rows` },
    { label: 'Fielding Stats', value: data.fieldingStats.players.toLocaleString(), sub: `${data.fieldingStats.rows.toLocaleString()} format rows` },
    { label: 'Splits & Styles', value: data.splits.players.toLocaleString(), sub: `${data.splits.rows.toLocaleString()} split rows` },
    { label: 'Matchups', value: data.batterBowlerMatchups.rows.toLocaleString(), sub: 'batter vs bowler' },
    ...(queue ? [{ label: 'Harvest Queue', value: queue.totals.researched.toLocaleString(), sub: `of ${queue.totals.total.toLocaleString()} players` }] : []),
  ];

  return (
    <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 10, padding: '14px 16px', marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ fontWeight: 600, color: '#0f766e', fontSize: 14 }}>
          Player Performance Intelligence Engine ({data.derivationVersion})
        </div>
        <div style={{ fontSize: 12, color: '#115e59' }}>
          Watermark: {data.watermark?.status ?? 'pending'}
          {data.watermark?.last_run_at ? ` · ${new Date(data.watermark.last_run_at).toLocaleString()}` : ''}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
        {cards.map((c) => (
          <div key={c.label} style={{ background: '#ffffff', border: '1px solid #ccfbf1', borderRadius: 8, padding: '10px 12px' }}>
            <div style={{ fontSize: 11, color: '#64748b', marginBottom: 2 }}>{c.label}</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: '#0f172a' }}>{c.value}</div>
            <div style={{ fontSize: 11, color: '#0f766e' }}>{c.sub}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
