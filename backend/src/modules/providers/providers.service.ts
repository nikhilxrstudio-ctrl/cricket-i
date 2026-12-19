import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CricketDataProvider } from '../live-matches/providers/cricketdata.provider';
import { SportmonksAdapter } from '../live-matches/providers/sportmonks.adapter';
import { SportStatsProvider } from '../live-matches/providers/sportstats.provider';
import { OpenCricketAdapter } from './adapters/opencricket.adapter';
import { TigzigAdapter } from './adapters/tigzig.adapter';
import { CapabilityStatus, CricketProviderDescriptor } from './interfaces/cricket-provider.interface';

@Injectable()
export class ProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tigzig: TigzigAdapter,
    private readonly openCricket: OpenCricketAdapter,
    private readonly cricketData: CricketDataProvider,
    private readonly sportStats: SportStatsProvider,
    private readonly sportmonks: SportmonksAdapter,
  ) {}

  async getCapabilitiesSummary() {
    const [snap, upcomingCount, fallbackMatchCount] = await Promise.all([
      this.prisma.dashboardSummarySnapshot.findUnique({
        where: { summaryKey: 'overview_heavy_aggregates' },
        select: { totalMatches: true, totalDeliveries: true },
      }),
      this.prisma.match.count({
        where: {
          isLive: false,
          lifecycleStatus: 'SCHEDULED',
        },
      }),
      this.prisma.match.count(),
    ]);
    const matchCount = snap?.totalMatches ?? fallbackMatchCount;
    const deliveryCount = snap?.totalDeliveries ?? 0;

    const anyLiveConfigured =
      this.cricketData.isConfigured() ||
      this.sportStats.isConfigured() ||
      this.sportmonks.isConfigured();

    const liveStatus: CapabilityStatus = anyLiveConfigured ? 'CONNECTED' : 'HISTORICAL_ONLY';

    const providers: CricketProviderDescriptor[] = [
      {
        code: 'cricsheet',
        name: 'Cricsheet (Primary Local Archive)',
        requiresKey: false,
        configured: matchCount > 0,
        status: matchCount > 0 ? 'CONNECTED' : 'PROVIDER_ERROR',
        license: 'ODC-BY 1.0',
        quotaNotes: `${matchCount.toLocaleString()} matches & ${deliveryCount.toLocaleString()} deliveries stored in PostgreSQL.`,
        docsUrl: 'https://cricsheet.org/format/',
        capabilities: {
          historicalData: true,
          liveScores: false,
          liveBallByBall: false,
          upcomingFixtures: false,
          scorecards: true,
          playerInfo: true,
        },
        lastCheckedAt: null,
      },
      this.tigzig.getDescriptor(),
      {
        code: 'thesportsdb',
        name: 'TheSportsDB Cricket Schedule (Free v1)',
        requiresKey: false,
        configured: upcomingCount > 0,
        status: upcomingCount > 0 ? 'CONNECTED' : 'HISTORICAL_ONLY',
        license: 'Free v1 test key (123) — schedule only',
        quotaNotes: `${upcomingCount} upcoming scheduled fixtures synced in PostgreSQL (BBL, ODI, T20I, etc.). Live scores require paid v2.`,
        docsUrl: 'https://www.thesportsdb.com/api.php',
        capabilities: {
          historicalData: false,
          liveScores: false,
          liveBallByBall: false,
          upcomingFixtures: true,
          scorecards: false,
          playerInfo: false,
        },
        lastCheckedAt: new Date().toISOString(),
      },
      this.openCricket.getDescriptor(),
      {
        code: 'cricketdata',
        name: 'CricketData.org (CricAPI)',
        requiresKey: true,
        configured: this.cricketData.isConfigured(),
        status: this.cricketData.isConfigured() ? 'CONNECTED' : 'AUTHENTICATION_REQUIRED',
        license: 'Free Tier (Non-commercial)',
        quotaNotes: 'Free: 100 hits/day. Live match scores; no live ball-by-ball.',
        docsUrl: 'https://cricketdata.org/live-data-and-api-guide/',
        capabilities: {
          historicalData: false,
          liveScores: true,
          liveBallByBall: false,
          upcomingFixtures: true,
          scorecards: false,
          playerInfo: false,
        },
        lastCheckedAt: null,
      },
      {
        code: 'sportstats',
        name: 'SportStatsAPI',
        requiresKey: true,
        configured: this.sportStats.isConfigured(),
        status: this.sportStats.isConfigured() ? 'CONNECTED' : 'AUTHENTICATION_REQUIRED',
        license: 'Free Tier (until 31 Dec 2026)',
        quotaNotes: 'Free: 100 req/day, up to 15-min delay until 31 Dec 2026.',
        docsUrl: 'https://sportstatsapi.com/developers/free-cricket-api/',
        capabilities: {
          historicalData: false,
          liveScores: true,
          liveBallByBall: false,
          upcomingFixtures: true,
          scorecards: false,
          playerInfo: false,
        },
        lastCheckedAt: null,
      },
      {
        code: 'sportmonks',
        name: 'Sportmonks Cricket API',
        requiresKey: true,
        configured: this.sportmonks.isConfigured(),
        status: this.sportmonks.isConfigured() ? 'CONNECTED' : 'AUTHENTICATION_REQUIRED',
        license: 'Commercial Subscription / 14-day Trial',
        quotaNotes: 'Paid plans (€29–€75+/mo). Full live scores, scorecards & ball-by-ball.',
        docsUrl: 'https://docs.sportmonks.com/v2/cricket-api/',
        capabilities: {
          historicalData: true,
          liveScores: true,
          liveBallByBall: true,
          upcomingFixtures: true,
          scorecards: true,
          playerInfo: true,
        },
        lastCheckedAt: null,
      },
    ];

    return {
      mode: anyLiveConfigured ? 'LIVE_AND_HISTORICAL' : 'HISTORICAL_ONLY',
      capabilityMatrix: {
        historicalData: 'CONNECTED' as CapabilityStatus,
        scorecards: 'CONNECTED' as CapabilityStatus,
        playerInfo: 'CONNECTED' as CapabilityStatus,
        liveScores: liveStatus,
        liveBallByBall: this.sportmonks.isConfigured() ? ('CONNECTED' as CapabilityStatus) : ('HISTORICAL_ONLY' as CapabilityStatus),
        upcomingFixtures: anyLiveConfigured || upcomingCount > 0 ? ('CONNECTED' as CapabilityStatus) : ('HISTORICAL_ONLY' as CapabilityStatus),
      },
      providers,
    };
  }
}
