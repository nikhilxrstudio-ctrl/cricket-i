import React from 'react';

export type LiveEventKind = 'FOUR' | 'SIX' | 'WICKET' | 'SCORE_UPDATE';

export interface LiveEventNotification {
  key: string;
  kind: LiveEventKind;
  title: string;
  detail?: string;
}

const STYLE_MAP: Record<LiveEventKind, { bg: string; badge: string }> = {
  FOUR: {
    bg: 'bg-blue-600 text-white border-blue-700',
    badge: '4 • BOUNDARY',
  },
  SIX: {
    bg: 'bg-purple-600 text-white border-purple-700',
    badge: '6 • MAXIMUM',
  },
  WICKET: {
    bg: 'bg-red-600 text-white border-red-700',
    badge: 'W • WICKET',
  },
  SCORE_UPDATE: {
    bg: 'bg-emerald-600 text-white border-emerald-700',
    badge: 'LIVE UPDATE',
  },
};

export function LiveEventBanner({ event }: { event: LiveEventNotification | null }) {
  if (!event) return null;
  const st = STYLE_MAP[event.kind];
  return (
    <div
      role="status"
      aria-live="polite"
      className={`border rounded-md px-4 py-2.5 shadow-sm flex items-center justify-between gap-3 motion-safe:animate-pulse motion-reduce:animate-none ${st.bg}`}
    >
      <div className="flex items-center gap-2.5">
        <span className="text-[11px] font-bold tracking-wider uppercase bg-white/20 px-2 py-0.5 rounded">
          {st.badge}
        </span>
        <span className="text-sm font-semibold">{event.title}</span>
      </div>
      {event.detail && <span className="text-xs opacity-90">{event.detail}</span>}
    </div>
  );
}
