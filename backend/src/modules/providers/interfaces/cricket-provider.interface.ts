export type CapabilityStatus =
  | 'CONNECTED'
  | 'NO_LIVE_MATCHES'
  | 'HISTORICAL_ONLY'
  | 'AUTHENTICATION_REQUIRED'
  | 'RATE_LIMITED'
  | 'PROVIDER_ERROR';

export interface CricketProviderCapabilities {
  historicalData: boolean;
  liveScores: boolean;
  liveBallByBall: boolean;
  upcomingFixtures: boolean;
  scorecards: boolean;
  playerInfo: boolean;
}

export interface CricketProviderDescriptor {
  code: string;
  name: string;
  requiresKey: boolean;
  configured: boolean;
  status: CapabilityStatus;
  license: string;
  quotaNotes: string;
  docsUrl: string;
  capabilities: CricketProviderCapabilities;
  lastCheckedAt: string | null;
  errorMessage?: string | null;
}
