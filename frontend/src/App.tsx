import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, AuthSession, clearAuthSession, getAuthSession } from './api/client';
import { LoginPage } from './pages/LoginPage';

// Lazy-load authenticated dashboard pages so the Login screen downloads a minimal bundle
const AiAssistantPage = lazy(() => import('./pages/AiAssistantPage').then((m) => ({ default: m.AiAssistantPage })));
const CricketIntelligencePage = lazy(() => import('./pages/CricketIntelligencePage').then((m) => ({ default: m.CricketIntelligencePage })));
const BattingPage = lazy(() => import('./pages/BattingPage').then((m) => ({ default: m.BattingPage })));
const T20Page = lazy(() => import('./pages/T20Page').then((m) => ({ default: m.T20Page })));
const ScorerPage = lazy(() => import('./pages/ScorerPage').then((m) => ({ default: m.ScorerPage })));
const BowlingPage = lazy(() => import('./pages/BowlingPage').then((m) => ({ default: m.BowlingPage })));
const DataSourcesPage = lazy(() => import('./pages/DataSourcesPage').then((m) => ({ default: m.DataSourcesPage })));
const LiveMatchCentrePage = lazy(() => import('./pages/LiveMatchCentrePage').then((m) => ({ default: m.LiveMatchCentrePage })));
const MatchDetailsPage = lazy(() => import('./pages/MatchDetailsPage').then((m) => ({ default: m.MatchDetailsPage })));
const MatchesPage = lazy(() => import('./pages/MatchesPage').then((m) => ({ default: m.MatchesPage })));
const OverAnalysisPage = lazy(() => import('./pages/OverAnalysisPage').then((m) => ({ default: m.OverAnalysisPage })));
const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PlayersPage = lazy(() => import('./pages/PlayersPage').then((m) => ({ default: m.PlayersPage })));
const PlayerVsPlayerPage = lazy(() => import('./pages/PlayerVsPlayerPage').then((m) => ({ default: m.PlayerVsPlayerPage })));
const PredictionAccuracyPage = lazy(() => import('./pages/PredictionAccuracyPage').then((m) => ({ default: m.PredictionAccuracyPage })));
const TeamsPage = lazy(() => import('./pages/TeamsPage').then((m) => ({ default: m.TeamsPage })));
const VenuesPage = lazy(() => import('./pages/VenuesPage').then((m) => ({ default: m.VenuesPage })));
const WeatherPage = lazy(() => import('./pages/WeatherPage').then((m) => ({ default: m.WeatherPage })));

type TabKey =
  | 'overview'
  | 'live'
  | 'matches'
  | 'players'
  | 'pvp'
  | 'overs'
  | 'teams'
  | 'bowling'
  | 'batting'
  | 'venues'
  | 'weather'
  | 'predictions'
  | 'sources'
  | 'ai'
  | 'intelligence'
  | 't20'
  | 'scorer';

const NAV_ITEMS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'matches', label: 'Matches' },
  { key: 't20', label: 'T20' },
  { key: 'scorer', label: 'Live Scorer' },
  { key: 'live', label: 'Live Match Centre' },
  { key: 'players', label: 'Players' },
  { key: 'pvp', label: 'Player vs Player' },
  { key: 'teams', label: 'Team Analytics' },
  { key: 'venues', label: 'Venue Analytics' },
  { key: 'overs', label: 'Over-by-Over' },
  { key: 'bowling', label: 'Bowling Analytics' },
  { key: 'batting', label: 'Batting Analytics' },
  { key: 'weather', label: 'Weather' },
  { key: 'predictions', label: 'Prediction Accuracy' },
  { key: 'sources', label: 'Data Sources & Import' },
  { key: 'ai', label: 'AI Assistant' },
  { key: 'intelligence', label: 'Data Intelligence' },
];

const VALID_TABS = new Set<TabKey>(NAV_ITEMS.map((i) => i.key));

function parseLocationRoute(): {
  tab: TabKey;
  matchId: number | null;
  playerId: number | null;
  venueId: number | null;
  batterId: number | null;
  bowlerId: number | null;
} {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  const params = new URLSearchParams(window.location.search);
  const segments = path ? path.split('/') : [];
  const first = (segments[0] || 'overview') as TabKey;
  const tab: TabKey = VALID_TABS.has(first) ? first : 'overview';

  let matchId: number | null = null;
  if (tab === 'matches' && segments[1] && /^\d+$/.test(segments[1])) {
    matchId = Number(segments[1]);
  }
  const numParam = (k: string) => {
    const v = params.get(k);
    return v && /^\d+$/.test(v) ? Number(v) : null;
  };

  return {
    tab,
    matchId,
    playerId: tab === 'players' ? numParam('id') : null,
    venueId: tab === 'venues' ? numParam('id') : null,
    batterId: tab === 'pvp' ? numParam('batterId') : null,
    bowlerId: tab === 'pvp' ? numParam('bowlerId') : null,
  };
}

export default function App() {
  const initial = parseLocationRoute();
  const [tab, setTab] = useState<TabKey>(initial.tab);
  const [selectedMatchId, setSelectedMatchId] = useState<number | null>(initial.matchId);
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(initial.playerId);
  const [selectedVenueId, setSelectedVenueId] = useState<number | null>(initial.venueId);
  const [pvpBatterId, setPvpBatterId] = useState<number | null>(initial.batterId);
  const [pvpBowlerId, setPvpBowlerId] = useState<number | null>(initial.bowlerId);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(() => getAuthSession());
  const [expiredMsg, setExpiredMsg] = useState<string | null>(null);
  const justLoggedInRef = useRef(false);

  useEffect(() => {
    const onExpired = () => {
      clearAuthSession();
      setSession(null);
      setExpiredMsg('Your 1-hour session has expired. Please sign in again.');
    };
    window.addEventListener('ci:session-expired', onExpired);
    return () => window.removeEventListener('ci:session-expired', onExpired);
  }, []);

  useEffect(() => {
    if (!session) return;
    if (justLoggedInRef.current) {
      justLoggedInRef.current = false;
    } else {
      apiGet<{ authenticated: boolean }>('/auth/me', undefined, { forceRefresh: true }).catch(() => {
        clearAuthSession();
        setSession(null);
        setExpiredMsg('Your 1-hour session has expired. Please sign in again.');
      });
    }
    const msLeft = new Date(session.expiresAt).getTime() - Date.now();
    if (msLeft <= 0) {
      clearAuthSession();
      setSession(null);
      setExpiredMsg('Your 1-hour session has expired. Please sign in again.');
      return;
    }
    const timer = window.setTimeout(() => {
      clearAuthSession();
      setSession(null);
      setExpiredMsg('Your 1-hour session has expired. Please sign in again.');
    }, msLeft);
    return () => window.clearTimeout(timer);
  }, [session]);

  const handleLogout = () => {
    apiPost('/auth/logout', {}).catch(() => {});
    clearAuthSession();
    setSession(null);
    setExpiredMsg(null);
  };

  const navigateUrl = (path: string) => {
    if (window.location.pathname + window.location.search !== path) {
      window.history.pushState(null, '', path);
    }
  };

  useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState(null, '', '/overview');
    }
    const onPopState = () => {
      const r = parseLocationRoute();
      setTab(r.tab);
      setSelectedMatchId(r.matchId);
      setSelectedPlayerId(r.playerId);
      setSelectedVenueId(r.venueId);
      setPvpBatterId(r.batterId);
      setPvpBowlerId(r.bowlerId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openTab = (nextTab: TabKey) => {
    setSelectedMatchId(null);
    setDrawerOpen(false);
    setTab(nextTab);
    navigateUrl(`/${nextTab}`);
  };

  const openMatch = (matchId: number) => {
    setSelectedMatchId(matchId);
    setTab('matches');
    navigateUrl(`/matches/${matchId}`);
  };

  const openPlayer = (playerId: number) => {
    setSelectedMatchId(null);
    setSelectedPlayerId(playerId);
    setTab('players');
    navigateUrl(`/players?id=${playerId}`);
  };

  const openVenue = (venueId: number) => {
    setSelectedMatchId(null);
    setSelectedVenueId(venueId);
    setTab('venues');
    navigateUrl(`/venues?id=${venueId}`);
  };

  if (!session) {
    return (
      <LoginPage
        expiredMessage={expiredMsg}
        onSuccess={(s) => {
          justLoggedInRef.current = true;
          setExpiredMsg(null);
          setSession(s);
        }}
      />
    );
  }

  const openPvp = (batterId?: number, bowlerId?: number) => {
    setSelectedMatchId(null);
    setPvpBatterId(batterId ?? null);
    setPvpBowlerId(bowlerId ?? null);
    setTab('pvp');
    const q = new URLSearchParams();
    if (batterId) q.set('batterId', String(batterId));
    if (bowlerId) q.set('bowlerId', String(bowlerId));
    const qs = q.toString();
    navigateUrl(qs ? `/pvp?${qs}` : '/pvp');
  };

  const activeLabel = NAV_ITEMS.find((i) => i.key === tab)?.label || 'Overview';

  return (
    <div className="h-screen overflow-hidden flex flex-col lg:flex-row bg-gray-100">
      {/* Mobile & Tablet Top Bar */}
      <header className="lg:hidden flex items-center justify-between bg-white border-b border-gray-200 px-3 py-2.5 flex-shrink-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            className="p-1.5 rounded border border-gray-200 text-gray-700 hover:bg-gray-100"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <div className="min-w-0">
            <div className="text-sm font-bold text-gray-900 truncate">Cricket Intelligence</div>
            <div className="text-[11px] text-blue-700 font-medium truncate">{activeLabel}</div>
          </div>
        </div>
        <button
          onClick={() => openTab('ai')}
          className="text-xs bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1 rounded font-medium"
        >
          AI
        </button>
      </header>

      {/* Mobile & Tablet Slide-over Drawer */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] h-full bg-white border-r border-gray-200 flex flex-col z-50 overflow-y-auto">
            <div className="p-4 border-b border-gray-200 flex items-center justify-between sticky top-0 bg-white">
              <div>
                <h1 className="text-sm font-bold text-gray-900">Cricket Intelligence</h1>
                <p className="text-xs text-gray-500 mt-0.5">Real PostgreSQL Analytics</p>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="p-1 rounded text-gray-500 hover:bg-gray-100"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <nav className="p-2 space-y-1">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.key}
                  onClick={() => openTab(item.key)}
                  className={`w-full text-left px-3 py-2 rounded text-sm ${
                    tab === item.key ? 'bg-blue-700 text-white font-medium' : 'text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <div className="p-3 mt-4 border-t border-gray-200 text-xs space-y-2">
              <div className="text-gray-600 truncate" title={session.email}>
                {session.email}
              </div>
              <div className="text-[11px] text-gray-400">
                Session expires {new Date(session.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
              <button
                onClick={handleLogout}
                className="w-full px-2.5 py-1.5 rounded border border-gray-300 text-gray-700 hover:bg-gray-100 text-xs font-medium"
              >
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Fixed Left Sidebar */}
      <aside className="hidden lg:block w-56 h-screen overflow-y-auto bg-white border-r border-gray-200 flex-shrink-0">
        <div className="p-4 border-b border-gray-200 sticky top-0 bg-white z-10">
          <h1 className="text-sm font-bold text-gray-900">Cricket Intelligence</h1>
          <p className="text-xs text-gray-500 mt-0.5">Real PostgreSQL Analytics</p>
        </div>
        <nav className="p-2 space-y-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              onClick={() => openTab(item.key)}
              className={`w-full text-left px-3 py-2 rounded text-sm ${
                tab === item.key ? 'bg-blue-700 text-white font-medium' : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="p-3 mt-4 border-t border-gray-200 text-xs space-y-2">
          <div className="text-gray-600 truncate" title={session.email}>
            {session.email}
          </div>
          <div className="text-[11px] text-gray-400">
            Session expires {new Date(session.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
          <button
            onClick={handleLogout}
            className="w-full px-2.5 py-1.5 rounded border border-gray-300 text-gray-700 hover:bg-gray-100 text-xs font-medium"
          >
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 h-full overflow-y-auto p-3 sm:p-4 lg:p-6 pb-20 lg:pb-6">
        <Suspense
          fallback={
            <div className="flex items-center justify-center h-48 text-sm text-gray-500">
              Loading section...
            </div>
          }
        >
        {selectedMatchId !== null ? (
          <MatchDetailsPage
            matchId={selectedMatchId}
            onBack={() => openTab('matches')}
            onSelectPlayer={openPlayer}
            onSelectVenue={openVenue}
          />
        ) : (
          <>
            {tab === 'overview' && <OverviewPage onSelectMatch={openMatch} onSelectVenue={openVenue} onSelectPvp={openPvp} />}
            {tab === 'live' && <LiveMatchCentrePage />}
            {tab === 'matches' && <MatchesPage onSelectMatch={openMatch} />}
            {tab === 'players' && <PlayersPage initialPlayerId={selectedPlayerId} onOpenPvp={openPvp} />}
            {tab === 'pvp' && (
              <PlayerVsPlayerPage
                initialBatterId={pvpBatterId}
                initialBowlerId={pvpBowlerId}
                onSelectMatch={openMatch}
              />
            )}
            {tab === 'overs' && <OverAnalysisPage />}
            {tab === 'teams' && <TeamsPage />}
            {tab === 'bowling' && <BowlingPage onOpenMatch={openMatch} onOpenPvp={openPvp} />}
            {tab === 'batting' && <BattingPage onOpenMatch={openMatch} />}
            {tab === 'venues' && <VenuesPage initialVenueId={selectedVenueId} />}
            {tab === 'weather' && <WeatherPage />}
            {tab === 'predictions' && <PredictionAccuracyPage />}
            {tab === 'sources' && <DataSourcesPage />}
            {tab === 'ai' && <AiAssistantPage />}
            {tab === 'intelligence' && <CricketIntelligencePage />}
            {tab === 't20' && <T20Page />}
            {tab === 'scorer' && <ScorerPage />}
          </>
        )}
        </Suspense>
      </main>

      {/* Mobile & Tablet Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-gray-200 grid grid-cols-5 z-30">
        {(
          [
            { key: 'overview', label: 'Overview' },
            { key: 'matches', label: 'Matches' },
            { key: 't20', label: 'T20' },
            { key: 'players', label: 'Players' },
          ] as Array<{ key: TabKey; label: string }>
        ).map((item) => (
          <button
            key={item.key}
            onClick={() => openTab(item.key)}
            className={`py-2.5 text-[11px] font-medium text-center ${
              tab === item.key ? 'text-blue-700 bg-blue-50/70 border-t-2 border-blue-700' : 'text-gray-600'
            }`}
          >
            {item.label}
          </button>
        ))}
        <button
          onClick={() => setDrawerOpen(true)}
          className="py-2.5 text-[11px] font-medium text-center text-gray-700 hover:bg-gray-50"
        >
          More ☰
        </button>
      </nav>
    </div>
  );
}
