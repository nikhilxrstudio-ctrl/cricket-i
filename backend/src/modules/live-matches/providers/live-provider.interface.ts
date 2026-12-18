export type LiveProviderCode = 'cricketdata' | 'sportstats' | 'sportmonks';

export type ProviderAuthStatus = 'CONFIGURED' | 'NOT_CONFIGURED' | 'AUTH_FAILED';

export interface NormalizedProviderStatus {
  provider: LiveProviderCode;
  displayName: string;
  configured: boolean;
  authStatus: ProviderAuthStatus;
  baseUrl: string;
  docsUrl: string;
  coverageNotes: string;
  capabilities: {
    liveScores: boolean;
    scorecards: boolean;
    ballByBall: boolean;
  };
  remainingRequests?: number | null;
  hitsLimit?: number | null;
  reason?: string;
}

export interface NormalizedLiveInnings {
  inningsNumber: number;
  battingTeamName: string;
  runs: number;
  wickets: number;
  overs: number;
}

export interface NormalizedLiveMatch {
  externalMatchId: string;
  name: string;
  competitionName: string | null;
  format: string;
  venueName: string | null;
  startDatetime: Date;
  statusText: string;
  isLive: boolean;
  team1: {
    externalId: string;
    name: string;
    shortName: string | null;
    logoUrl: string | null;
  };
  team2: {
    externalId: string;
    name: string;
    shortName: string | null;
    logoUrl: string | null;
  };
  innings: NormalizedLiveInnings[];
}

export interface ProviderLiveSyncResponse {
  ok: boolean;
  configured: boolean;
  httpStatus: number | null;
  durationMs: number;
  errorCategory: string;
  matches: NormalizedLiveMatch[];
  remainingRequests?: number | null;
  hitsLimit?: number | null;
  error?: string;
}
