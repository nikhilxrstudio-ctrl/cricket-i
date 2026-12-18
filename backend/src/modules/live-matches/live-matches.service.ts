import { Injectable, Logger, MessageEvent, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Observable, Subject, finalize, map } from 'rxjs';
import { normalizeProviderImageUrl } from '../../common/image-url.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CricketDataProvider } from './providers/cricketdata.provider';
import { LiveProviderCode, NormalizedProviderStatus } from './providers/live-provider.interface';
import { SportmonksAdapter } from './providers/sportmonks.adapter';
import { SportStatsProvider } from './providers/sportstats.provider';

export interface SyncDiagnosticEntry {
  provider: string;
  endpoint: string;
  fixtureId: string | number | null;
  requestedAt: string;
  httpStatus: number | null;
  durationMs: number;
  fixturesCount: number;
  inningsCount: number;
  deliveriesCount: number;
  result: 'SUCCESS' | 'UNCONFIGURED' | 'FAILED';
  errorCategory: string;
  errorMessage?: string;
}

export function formatBallBadge(d: {
  isWicket: boolean;
  wideRuns: number;
  noballRuns: number;
  byeRuns: number;
  legbyeRuns: number;
  runsBatter: number;
  runsTotal: number;
}): string {
  if (d.isWicket) return 'W';
  if (d.wideRuns > 0) return d.wideRuns > 1 ? `${d.wideRuns}Wd` : 'Wd';
  if (d.noballRuns > 0) return d.runsBatter > 0 ? `${d.runsBatter}Nb` : 'Nb';
  if (d.byeRuns > 0) return `${d.byeRuns}B`;
  if (d.legbyeRuns > 0) return `${d.legbyeRuns}Lb`;
  return String(d.runsTotal);
}

export function formatCommentaryLine(d: {
  overNumber: number;
  deliveryNumber: number;
  bowler: { name: string };
  batter: { name: string };
  runsBatter: number;
  runsTotal: number;
  wideRuns: number;
  noballRuns: number;
  byeRuns: number;
  legbyeRuns: number;
  isWicket: boolean;
  wicketKind?: string | null;
  commentary?: string | null;
}): string {
  if (d.commentary) return d.commentary;

  let outcome = 'No run';
  if (d.isWicket) {
    outcome = `WICKET (${d.wicketKind ?? 'out'})`;
  } else if (d.wideRuns > 0) {
    outcome = d.wideRuns > 1 ? `${d.wideRuns} wides` : 'Wide';
  } else if (d.noballRuns > 0) {
    outcome = d.runsBatter > 0 ? `No-ball + ${d.runsBatter} runs` : 'No-ball';
  } else if (d.byeRuns > 0) {
    outcome = `${d.byeRuns} bye${d.byeRuns > 1 ? 's' : ''}`;
  } else if (d.legbyeRuns > 0) {
    outcome = `${d.legbyeRuns} leg bye${d.legbyeRuns > 1 ? 's' : ''}`;
  } else if (d.runsBatter === 4) {
    outcome = 'FOUR';
  } else if (d.runsBatter === 6) {
    outcome = 'SIX';
  } else if (d.runsBatter > 0) {
    outcome = `${d.runsBatter} run${d.runsBatter > 1 ? 's' : ''}`;
  }

  return `${d.overNumber}.${d.deliveryNumber} — ${d.bowler.name} to ${d.batter.name} — ${outcome}`;
}

@Injectable()
export class LiveMatchesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiveMatchesService.name);
  private readonly pollIntervalSeconds: number;
  private readonly staleAfterSeconds: number;
  private readonly autoSyncSeconds: number;
  private readonly minSyncCooldownSeconds: number;
  private readonly diagnostics: SyncDiagnosticEntry[] = [];
  private isSyncing = false;
  private inFlightSync: Promise<any> | null = null;
  private lastSuccessfulUpdateAt: Date | null = null;
  private lastSyncAttemptAt: Date | null = null;
  private lastViewerActivityAt: Date | null = null;
  private activeSseClients = 0;
  private readonly liveUpdates$ = new Subject<{ type: string; updatedAt: string; fixturesReturned: number }>();
  private syncTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cricketData: CricketDataProvider,
    private readonly sportStats: SportStatsProvider,
    private readonly sportmonks: SportmonksAdapter,
    private readonly config: ConfigService,
  ) {
    this.pollIntervalSeconds = Number(this.config.get('LIVE_POLL_INTERVAL_SECONDS') ?? 30);
    this.staleAfterSeconds = Number(this.config.get('LIVE_STALE_AFTER_SECONDS') ?? 120);
    this.autoSyncSeconds = Number(this.config.get('LIVE_AUTO_SYNC_SECONDS') ?? 120);
    this.minSyncCooldownSeconds = Number(this.config.get('LIVE_MIN_SYNC_COOLDOWN_SECONDS') ?? 60);
  }

  recordViewerActivity() {
    this.lastViewerActivityAt = new Date();
  }

  getLiveStream(): Observable<MessageEvent> {
    this.activeSseClients += 1;
    this.recordViewerActivity();
    this.logger.debug(`Live SSE client connected (active=${this.activeSseClients})`);
    return this.liveUpdates$.asObservable().pipe(
      map((payload) => ({ data: payload }) as MessageEvent),
      finalize(() => {
        this.activeSseClients = Math.max(0, this.activeSseClients - 1);
        this.logger.debug(`Live SSE client disconnected (active=${this.activeSseClients})`);
      }),
    );
  }

  onModuleInit() {
    if (this.autoSyncSeconds > 0 && this.getActiveProviderStatus().configured) {
      this.logger.log(
        `Starting demand-aware live-sync scheduler (checks every 60s; syncs only when viewers are active and quota > 5)`,
      );
      this.syncTimer = setInterval(() => {
        this.runDemandAwareSync().catch((err) =>
          this.logger.warn(`Scheduled live sync failed: ${err instanceof Error ? err.message : String(err)}`),
        );
      }, 60 * 1000);
    }
  }

  private async runDemandAwareSync() {
    const status = this.getActiveProviderStatus();
    if (!status.configured) return;

    // Protect daily free-tier quota: reserve last 5 requests for manual user syncs
    if (typeof status.remainingRequests === 'number' && status.remainingRequests <= 5) {
      return;
    }

    // Do NOT call external API when nobody is viewing live pages
    const hasRecentViewer =
      this.activeSseClients > 0 ||
      (this.lastViewerActivityAt !== null && Date.now() - this.lastViewerActivityAt.getTime() < 180_000);
    if (!hasRecentViewer) return;

    const liveCount = await this.prisma.match.count({ where: { isLive: true } });
    const requiredIntervalSec = liveCount > 0 ? Math.max(this.autoSyncSeconds, 120) : 600;
    if (this.lastSyncAttemptAt) {
      const elapsedSec = (Date.now() - this.lastSyncAttemptAt.getTime()) / 1000;
      if (elapsedSec < requiredIntervalSec) return;
    }

    await this.syncFromProvider();
  }

  onModuleDestroy() {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  private resolveActiveProviderCode(): LiveProviderCode {
    const configured = (this.config.get<string>('CRICKET_DATA_PROVIDER') ?? '').trim().toLowerCase();
    const isCodeReady = (code: LiveProviderCode) => {
      if (code === 'cricketdata') return this.cricketData.isConfigured();
      if (code === 'sportstats') return this.sportStats.isConfigured();
      return this.sportmonks.isConfigured();
    };
    if (
      (configured === 'cricketdata' || configured === 'sportstats' || configured === 'sportmonks') &&
      isCodeReady(configured)
    ) {
      return configured;
    }
    if (this.cricketData.isConfigured()) return 'cricketdata';
    if (this.sportStats.isConfigured()) return 'sportstats';
    if (this.sportmonks.isConfigured()) return 'sportmonks';
    if (configured === 'sportstats' || configured === 'sportmonks') return configured;
    return 'cricketdata';
  }

  private getSportmonksNormalizedStatus(): NormalizedProviderStatus {
    const sm = this.sportmonks.getStatus();
    return {
      provider: 'sportmonks',
      displayName: 'Sportmonks Cricket API',
      configured: sm.configured,
      authStatus: sm.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      baseUrl: sm.baseUrl,
      docsUrl: 'https://docs.sportmonks.com/v2/cricket-api/',
      coverageNotes: 'Commercial plan (14-day trial available). Full live scores, scorecards, and ball-by-ball.',
      capabilities: { liveScores: true, scorecards: true, ballByBall: true },
      reason: sm.reason,
    };
  }

  getActiveProviderStatus(): NormalizedProviderStatus {
    const code = this.resolveActiveProviderCode();
    if (code === 'cricketdata') return this.cricketData.getStatus();
    if (code === 'sportstats') return this.sportStats.getStatus();
    return this.getSportmonksNormalizedStatus();
  }

  getAvailableProviders(): NormalizedProviderStatus[] {
    return [
      this.cricketData.getStatus(),
      this.sportStats.getStatus(),
      this.getSportmonksNormalizedStatus(),
    ];
  }

  private computeIsStale(lastSyncAt?: Date | null, thresholdSec?: number): boolean {
    if (!lastSyncAt) return true;
    const limitMs = (thresholdSec ?? this.staleAfterSeconds) * 1000;
    return Date.now() - lastSyncAt.getTime() > limitMs;
  }

  async getLiveMatches() {
    this.recordViewerActivity();
    const matches = await this.prisma.match.findMany({
      where: { isLive: true },
      orderBy: { providerUpdatedAt: 'desc' },
      include: {
        competition: { select: { id: true, name: true } },
        venue: { select: { id: true, name: true, city: true } },
        team1: { select: { id: true, name: true } },
        team2: { select: { id: true, name: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
          include: {
            battingTeam: { select: { id: true, name: true } },
          },
        },
        liveState: true,
      },
    });

    const formatted = matches.map((m) => {
      const currentInn =
        m.innings.find((i) => i.inningsNumber === m.currentInningsNumber) ??
        m.innings[m.innings.length - 1] ??
        null;
      const crr =
        currentInn && currentInn.legalBalls > 0
          ? Number((currentInn.totalRuns / (currentInn.legalBalls / m.ballsPerOver)).toFixed(2))
          : null;

      let requiredRunRate: number | null = null;
      if (m.targetRuns && currentInn && m.oversLimit) {
        const remainingBalls = m.oversLimit * m.ballsPerOver - currentInn.legalBalls;
        const runsNeeded = Math.max(0, m.targetRuns - currentInn.totalRuns);
        if (remainingBalls > 0) {
          requiredRunRate = Number((runsNeeded / (remainingBalls / m.ballsPerOver)).toFixed(2));
        }
      }

      const lastSync = m.liveState?.lastSuccessfulSyncAt ?? m.providerUpdatedAt;
      return {
        ...m,
        currentInnings: currentInn,
        currentRunRate: crr,
        requiredRunRate,
        isStale: this.computeIsStale(lastSync, m.liveState?.staleAfterSeconds),
        lastSuccessfulSyncAt: lastSync,
      };
    });

    return {
      providerStatus: this.getActiveProviderStatus(),
      availableProviders: this.getAvailableProviders(),
      pollIntervalSeconds: this.pollIntervalSeconds,
      staleAfterSeconds: this.staleAfterSeconds,
      matches: formatted,
    };
  }

  async getLiveMatchDetail(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        source: true,
        competition: true,
        venue: true,
        team1: true,
        team2: true,
        liveState: true,
        innings: {
          orderBy: { inningsNumber: 'asc' },
          include: {
            battingTeam: { select: { id: true, name: true } },
            bowlingTeam: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const currentInn =
      match.innings.find((i) => i.inningsNumber === match.currentInningsNumber) ??
      match.innings[match.innings.length - 1] ??
      null;

    const currentRunRate =
      currentInn && currentInn.legalBalls > 0
        ? Number((currentInn.totalRuns / (currentInn.legalBalls / match.ballsPerOver)).toFixed(2))
        : null;

    let requiredRunRate: number | null = null;
    if (match.targetRuns && currentInn && match.oversLimit) {
      const remainingBalls = match.oversLimit * match.ballsPerOver - currentInn.legalBalls;
      const runsNeeded = Math.max(0, match.targetRuns - currentInn.totalRuns);
      if (remainingBalls > 0) {
        requiredRunRate = Number((runsNeeded / (remainingBalls / match.ballsPerOver)).toFixed(2));
      }
    }

    // Active batters (striker & non-striker) and active bowler from LiveFixtureState or latest delivery
    let strikerCard: Record<string, unknown> | null = null;
    let nonStrikerCard: Record<string, unknown> | null = null;
    let activeBowlerCard: Record<string, unknown> | null = null;
    let currentOverNumber: number | null = null;
    let currentOverDeliveries: Array<Record<string, unknown>> = [];

    if (currentInn) {
      const latestDelivery = await this.prisma.matchDelivery.findFirst({
        where: { matchId, inningsNumber: currentInn.inningsNumber },
        orderBy: [{ overNumber: 'desc' }, { deliveryNumber: 'desc' }],
      });

      const strikerId = match.liveState?.strikerId ?? latestDelivery?.batterId ?? null;
      const nonStrikerId = match.liveState?.nonStrikerId ?? latestDelivery?.nonStrikerId ?? null;
      const activeBowlerId = match.liveState?.activeBowlerId ?? latestDelivery?.bowlerId ?? null;

      if (strikerId) {
        strikerCard = await this.prisma.battingScorecard.findUnique({
          where: { inningsId_playerId: { inningsId: currentInn.id, playerId: strikerId } },
          include: { player: { select: { id: true, name: true } } },
        });
      }
      if (nonStrikerId) {
        nonStrikerCard = await this.prisma.battingScorecard.findUnique({
          where: { inningsId_playerId: { inningsId: currentInn.id, playerId: nonStrikerId } },
          include: { player: { select: { id: true, name: true } } },
        });
      }
      if (activeBowlerId) {
        activeBowlerCard = await this.prisma.bowlingScorecard.findUnique({
          where: { inningsId_playerId: { inningsId: currentInn.id, playerId: activeBowlerId } },
          include: { player: { select: { id: true, name: true } } },
        });
      }

      if (latestDelivery) {
        currentOverNumber = latestDelivery.overNumber;
        const overBalls = await this.prisma.matchDelivery.findMany({
          where: {
            matchId,
            inningsNumber: currentInn.inningsNumber,
            overNumber: currentOverNumber,
          },
          orderBy: { deliveryNumber: 'asc' },
          include: {
            batter: { select: { id: true, name: true } },
            bowler: { select: { id: true, name: true } },
          },
        });
        currentOverDeliveries = overBalls.map((d) => ({
          ...d,
          badge: formatBallBadge(d),
          formattedCommentary: formatCommentaryLine(d),
        }));
      }
    }

    const lastSync = match.liveState?.lastSuccessfulSyncAt ?? match.providerUpdatedAt;
    return {
      providerStatus: this.getActiveProviderStatus(),
      match,
      currentInnings: currentInn,
      currentRunRate,
      requiredRunRate,
      striker: strikerCard ? { ...strikerCard, isOnStrike: true } : null,
      nonStriker: nonStrikerCard ? { ...nonStrikerCard, isOnStrike: false } : null,
      activeBowler: activeBowlerCard,
      currentOverNumber,
      currentOverDeliveries,
      isStale: this.computeIsStale(lastSync, match.liveState?.staleAfterSeconds),
      lastSuccessfulSyncAt: lastSync,
      lastError: match.liveState?.lastError ?? null,
    };
  }

  async getScorecard(matchId: number) {
    const match = await this.prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    return this.prisma.matchInnings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
      include: {
        battingTeam: { select: { id: true, name: true } },
        bowlingTeam: { select: { id: true, name: true } },
        battingCards: {
          orderBy: { battingPosition: 'asc' },
          include: {
            player: { select: { id: true, name: true } },
            bowler: { select: { id: true, name: true } },
          },
        },
        bowlingCards: {
          orderBy: [{ wickets: 'desc' }, { runsConceded: 'asc' }],
          include: { player: { select: { id: true, name: true } } },
        },
      },
    });
  }

  async getOvers(matchId: number, inningsNumber?: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, currentInningsNumber: true, ballsPerOver: true },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const targetInn = inningsNumber ?? match.currentInningsNumber ?? 1;
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, inningsNumber: targetInn },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      include: {
        batter: { select: { id: true, name: true } },
        bowler: { select: { id: true, name: true } },
      },
    });

    const overMap = new Map<
      number,
      {
        overNumber: number;
        runs: number;
        wickets: number;
        legalBalls: number;
        extras: number;
        bowlers: Set<string>;
        batters: Set<string>;
        deliveries: Array<Record<string, unknown>>;
      }
    >();

    for (const d of deliveries) {
      const ov = overMap.get(d.overNumber) ?? {
        overNumber: d.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        extras: 0,
        bowlers: new Set<string>(),
        batters: new Set<string>(),
        deliveries: [],
      };
      ov.runs += d.runsTotal;
      ov.extras += d.runsExtras;
      if (d.isLegalDelivery) ov.legalBalls += 1;
      if (d.isWicket) ov.wickets += 1;
      ov.bowlers.add(d.bowler.name);
      ov.batters.add(d.batter.name);
      ov.deliveries.push({
        ...d,
        badge: formatBallBadge(d),
        formattedCommentary: formatCommentaryLine(d),
      });
      overMap.set(d.overNumber, ov);
    }

    let cumulative = 0;
    return Array.from(overMap.values()).map((ov) => {
      cumulative += ov.runs;
      return {
        overNumber: ov.overNumber,
        runs: ov.runs,
        cumulativeRuns: cumulative,
        wickets: ov.wickets,
        legalBalls: ov.legalBalls,
        extras: ov.extras,
        runRate: ov.legalBalls > 0 ? Number((ov.runs / (ov.legalBalls / match.ballsPerOver)).toFixed(2)) : 0,
        bowlers: Array.from(ov.bowlers),
        batters: Array.from(ov.batters),
        deliveries: ov.deliveries,
      };
    });
  }

  async getDeliveries(matchId: number, inningsNumber?: number, overNumber?: number, page = 1, limit = 50) {
    const match = await this.prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const where = {
      matchId,
      ...(inningsNumber !== undefined ? { inningsNumber } : {}),
      ...(overNumber !== undefined ? { overNumber } : {}),
    };
    const skip = (page - 1) * limit;

    const [total, items] = await this.prisma.$transaction([
      this.prisma.matchDelivery.count({ where }),
      this.prisma.matchDelivery.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ inningsNumber: 'desc' }, { overNumber: 'desc' }, { deliveryNumber: 'desc' }],
        include: {
          batter: { select: { id: true, name: true } },
          nonStriker: { select: { id: true, name: true } },
          bowler: { select: { id: true, name: true } },
          playerOut: { select: { id: true, name: true } },
        },
      }),
    ]);

    return {
      data: items.map((d) => ({
        ...d,
        badge: formatBallBadge(d),
        formattedCommentary: formatCommentaryLine(d),
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  getDiagnostics() {
    return {
      providerStatus: this.getActiveProviderStatus(),
      availableProviders: this.getAvailableProviders(),
      isSyncing: this.isSyncing,
      lastSuccessfulUpdateAt: this.lastSuccessfulUpdateAt,
      recentSyncs: this.diagnostics.slice(0, 20),
    };
  }

  private recordDiagnostic(entry: SyncDiagnosticEntry) {
    this.diagnostics.unshift(entry);
    if (this.diagnostics.length > 50) this.diagnostics.pop();
  }

  private async upsertTeamFromSportmonks(sourceId: number, t: Record<string, unknown>, gender = 'male'): Promise<number> {
    const extId = String(t.id);
    const name = String(t.name ?? `Team ${extId}`);
    const code = t.code ? String(t.code) : null;
    const logoUrl = normalizeProviderImageUrl(t.image_path as string | undefined, 'sportmonks');

    const existingMap = await this.prisma.providerEntityMap.findUnique({
      where: { sourceCode_entityType_externalId: { sourceCode: 'sportmonks', entityType: 'team', externalId: extId } },
    });
    if (existingMap) {
      await this.prisma.team.update({
        where: { id: existingMap.internalId },
        data: {
          ...(logoUrl ? { logoUrl, imageSource: 'sportmonks' } : {}),
          ...(code ? { shortName: code } : {}),
        },
      });
      return existingMap.internalId;
    }

    const team = await this.prisma.team.upsert({
      where: { name_gender: { name, gender } },
      update: {
        ...(logoUrl ? { logoUrl, imageSource: 'sportmonks' } : {}),
        ...(code ? { shortName: code } : {}),
      },
      create: {
        sourceId,
        externalId: extId,
        name,
        shortName: code,
        logoUrl,
        imageSource: logoUrl ? 'sportmonks' : null,
        gender,
      },
    });

    await this.prisma.providerEntityMap.upsert({
      where: { sourceCode_entityType_externalId: { sourceCode: 'sportmonks', entityType: 'team', externalId: extId } },
      update: { internalId: team.id },
      create: { sourceCode: 'sportmonks', entityType: 'team', externalId: extId, internalId: team.id },
    });
    return team.id;
  }

  private async upsertPlayerFromSportmonks(sourceId: number, p: Record<string, unknown>): Promise<number> {
    const extId = String(p.id);
    const fullname = String(p.fullname ?? p.firstname ?? `Player ${extId}`);
    const imageUrl = normalizeProviderImageUrl(p.image_path as string | undefined, 'sportmonks');
    const posName = (p.position as Record<string, unknown> | undefined)?.name as string | undefined;
    const role = SportmonksAdapter.normalizePlayerRole(posName);

    const existingMap = await this.prisma.providerEntityMap.findUnique({
      where: { sourceCode_entityType_externalId: { sourceCode: 'sportmonks', entityType: 'player', externalId: extId } },
    });
    if (existingMap) {
      await this.prisma.player.update({
        where: { id: existingMap.internalId },
        data: {
          fullName: fullname,
          ...(imageUrl ? { imageUrl, imageSource: 'sportmonks' } : {}),
          ...(role ? { role } : {}),
        },
      });
      return existingMap.internalId;
    }

    const created = await this.prisma.player.create({
      data: {
        sourceId,
        externalId: extId,
        name: fullname,
        fullName: fullname,
        role,
        battingStyle: p.battingstyle ? String(p.battingstyle) : null,
        bowlingStyle: p.bowlingstyle ? String(p.bowlingstyle) : null,
        imageUrl,
        imageSource: imageUrl ? 'sportmonks' : null,
      },
    });

    await this.prisma.providerEntityMap.create({
      data: { sourceCode: 'sportmonks', entityType: 'player', externalId: extId, internalId: created.id },
    });
    return created.id;
  }

  async syncFromProvider() {
    if (this.inFlightSync) {
      return this.inFlightSync;
    }
    const activeCode = this.resolveActiveProviderCode();
    const status = this.getActiveProviderStatus();
    if (status.configured && this.lastSyncAttemptAt) {
      const elapsedSec = (Date.now() - this.lastSyncAttemptAt.getTime()) / 1000;
      if (elapsedSec < this.minSyncCooldownSeconds) {
        const cooldownRemainingSeconds = Math.ceil(this.minSyncCooldownSeconds - elapsedSec);
        return {
          synced: true,
          cached: true,
          cooldownRemainingSeconds,
          providerStatus: status,
          lastSuccessfulUpdateAt: this.lastSuccessfulUpdateAt?.toISOString() ?? null,
          message: `Serving cached PostgreSQL live state (cooldown ${cooldownRemainingSeconds}s remaining to protect free quota).`,
        };
      }
    }
    this.lastSyncAttemptAt = new Date();
    const task = (
      activeCode === 'sportmonks'
        ? this.syncFromSportmonks()
        : this.syncFromNormalizedProvider(activeCode)
    ).finally(() => {
      this.inFlightSync = null;
    });
    this.inFlightSync = task;
    return task;
  }

  private async syncFromNormalizedProvider(code: 'cricketdata' | 'sportstats') {
    const status = this.getActiveProviderStatus();
    const endpoint = code === 'cricketdata' ? '/v1/currentMatches' : '/api/v1/cricket/matches/live';

    if (!status.configured) {
      this.recordDiagnostic({
        provider: code,
        endpoint,
        fixtureId: null,
        requestedAt: new Date().toISOString(),
        httpStatus: null,
        durationMs: 0,
        fixturesCount: 0,
        inningsCount: 0,
        deliveriesCount: 0,
        result: 'UNCONFIGURED',
        errorCategory: 'UNCONFIGURED',
        errorMessage: status.reason,
      });
      return {
        synced: false,
        providerStatus: status,
        message: `${status.displayName} is not configured. Add ${code === 'cricketdata' ? 'CRICKETDATA_API_KEY' : 'SPORTSTATS_API_KEY'} to backend/.env.`,
      };
    }

    if (this.isSyncing) {
      return { synced: false, providerStatus: status, message: 'Synchronization already in progress' };
    }

    this.isSyncing = true;
    try {
      const res =
        code === 'cricketdata'
          ? await this.cricketData.fetchLiveMatches()
          : await this.sportStats.fetchLiveMatches();

      if (!res.ok) {
        this.recordDiagnostic({
          provider: code,
          endpoint,
          fixtureId: null,
          requestedAt: new Date().toISOString(),
          httpStatus: res.httpStatus,
          durationMs: res.durationMs,
          fixturesCount: 0,
          inningsCount: 0,
          deliveriesCount: 0,
          result: 'FAILED',
          errorCategory: res.errorCategory,
          errorMessage: res.error,
        });
        return {
          synced: false,
          providerStatus: this.getActiveProviderStatus(),
          errorCategory: res.errorCategory,
          message: res.error ?? `Failed to fetch live matches from ${status.displayName}`,
        };
      }

      const source = await this.prisma.dataSource.upsert({
        where: { code },
        update: { lastSyncedAt: new Date() },
        create: {
          code,
          name: status.displayName,
          baseUrl: status.baseUrl,
          licenseName: 'Free / API Terms',
          commercialAllowed: false,
          isActive: true,
        },
      });

      const activeExternalIds = new Set<string>();
      let inningsSynced = 0;

      for (const fx of res.matches) {
        activeExternalIds.add(fx.externalMatchId);

        const t1 = await this.prisma.team.upsert({
          where: { name_gender: { name: fx.team1.name, gender: 'male' } },
          update: {
            ...(fx.team1.logoUrl ? { logoUrl: fx.team1.logoUrl, imageSource: code } : {}),
            ...(fx.team1.shortName ? { shortName: fx.team1.shortName } : {}),
          },
          create: {
            sourceId: source.id,
            externalId: fx.team1.externalId,
            name: fx.team1.name,
            shortName: fx.team1.shortName,
            logoUrl: fx.team1.logoUrl,
            imageSource: fx.team1.logoUrl ? code : null,
            gender: 'male',
          },
        });

        const t2 = await this.prisma.team.upsert({
          where: { name_gender: { name: fx.team2.name, gender: 'male' } },
          update: {
            ...(fx.team2.logoUrl ? { logoUrl: fx.team2.logoUrl, imageSource: code } : {}),
            ...(fx.team2.shortName ? { shortName: fx.team2.shortName } : {}),
          },
          create: {
            sourceId: source.id,
            externalId: fx.team2.externalId,
            name: fx.team2.name,
            shortName: fx.team2.shortName,
            logoUrl: fx.team2.logoUrl,
            imageSource: fx.team2.logoUrl ? code : null,
            gender: 'male',
          },
        });

        const match = await this.prisma.match.upsert({
          where: { sourceId_externalMatchId: { sourceId: source.id, externalMatchId: fx.externalMatchId } },
          update: {
            isLive: true,
            matchStatus: fx.statusText,
            providerUpdatedAt: new Date(),
            liveNote: fx.statusText,
          },
          create: {
            sourceId: source.id,
            externalMatchId: fx.externalMatchId,
            format: fx.format,
            matchType: fx.format,
            matchDate: fx.startDatetime,
            startDatetime: fx.startDatetime,
            team1Id: t1.id,
            team2Id: t2.id,
            isLive: true,
            matchStatus: fx.statusText,
            providerUpdatedAt: new Date(),
            liveNote: fx.statusText,
          },
        });

        for (const inn of fx.innings) {
          const batTeamId = inn.battingTeamName === fx.team2.name ? t2.id : t1.id;
          const bowlTeamId = batTeamId === t1.id ? t2.id : t1.id;
          await this.prisma.matchInnings.upsert({
            where: { matchId_inningsNumber: { matchId: match.id, inningsNumber: inn.inningsNumber } },
            update: {
              totalRuns: inn.runs,
              totalWickets: inn.wickets,
              oversBowled: inn.overs,
            },
            create: {
              matchId: match.id,
              inningsNumber: inn.inningsNumber,
              battingTeamId: batTeamId,
              bowlingTeamId: bowlTeamId,
              totalRuns: inn.runs,
              totalWickets: inn.wickets,
              oversBowled: inn.overs,
            },
          });
          inningsSynced += 1;
        }

        await this.prisma.liveFixtureState.upsert({
          where: { matchId: match.id },
          update: {
            lastSuccessfulSyncAt: new Date(),
            lastAttemptedSyncAt: new Date(),
            lastError: null,
            staleAfterSeconds: this.staleAfterSeconds,
          },
          create: {
            matchId: match.id,
            sourceCode: code,
            lastSuccessfulSyncAt: new Date(),
            lastAttemptedSyncAt: new Date(),
            staleAfterSeconds: this.staleAfterSeconds,
          },
        });
      }

      await this.prisma.match.updateMany({
        where: {
          sourceId: source.id,
          isLive: true,
          externalMatchId: { notIn: Array.from(activeExternalIds) },
        },
        data: { isLive: false, matchStatus: 'Finished' },
      });

      this.lastSuccessfulUpdateAt = new Date();
      this.recordDiagnostic({
        provider: code,
        endpoint,
        fixtureId: null,
        requestedAt: new Date().toISOString(),
        httpStatus: res.httpStatus,
        durationMs: res.durationMs,
        fixturesCount: res.matches.length,
        inningsCount: inningsSynced,
        deliveriesCount: 0,
        result: 'SUCCESS',
        errorCategory: 'OK',
      });

      this.liveUpdates$.next({
        type: 'live_sync',
        updatedAt: this.lastSuccessfulUpdateAt.toISOString(),
        fixturesReturned: res.matches.length,
      });

      return {
        synced: true,
        providerStatus: this.getActiveProviderStatus(),
        fixturesReturned: res.matches.length,
        inningsSynced,
        deliveriesSynced: 0,
        lastSuccessfulUpdateAt: this.lastSuccessfulUpdateAt,
      };
    } finally {
      this.isSyncing = false;
    }
  }

  private async syncFromSportmonks() {
    const status = this.sportmonks.getStatus();
    if (!status.configured) {
      this.recordDiagnostic({
        provider: 'sportmonks',
        endpoint: '/livescores',
        fixtureId: null,
        requestedAt: new Date().toISOString(),
        httpStatus: null,
        durationMs: 0,
        fixturesCount: 0,
        inningsCount: 0,
        deliveriesCount: 0,
        result: 'UNCONFIGURED',
        errorCategory: 'UNCONFIGURED',
        errorMessage: status.reason,
      });
      return {
        synced: false,
        providerStatus: status,
        message: 'Live provider credentials are not configured. Set SPORTMONKS_API_TOKEN in backend/.env to enable live synchronization.',
      };
    }

    if (this.isSyncing) {
      return { synced: false, providerStatus: status, message: 'Synchronization already in progress' };
    }

    this.isSyncing = true;
    try {
      const liveRes = await this.sportmonks.fetchLiveScores();
      if (!liveRes.ok || !liveRes.data) {
        this.recordDiagnostic({
          provider: 'sportmonks',
          endpoint: '/livescores',
          fixtureId: null,
          requestedAt: new Date().toISOString(),
          httpStatus: liveRes.httpStatus,
          durationMs: liveRes.durationMs,
          fixturesCount: 0,
          inningsCount: 0,
          deliveriesCount: 0,
          result: 'FAILED',
          errorCategory: liveRes.errorCategory,
          errorMessage: liveRes.error,
        });
        return {
          synced: false,
          providerStatus: status,
          errorCategory: liveRes.errorCategory,
          message: liveRes.error ?? 'Failed to fetch live scores from Sportmonks',
        };
      }

      const source = await this.prisma.dataSource.upsert({
        where: { code: 'sportmonks' },
        update: { lastSyncedAt: new Date() },
        create: {
          code: 'sportmonks',
          name: 'Sportmonks Cricket API',
          baseUrl: status.baseUrl,
          licenseName: 'Commercial Subscription',
          commercialAllowed: true,
          isActive: true,
        },
      });

      const activeExternalIds = new Set<string>();
      let totalInningsSynced = 0;
      let totalDeliveriesSynced = 0;

      for (const fx of liveRes.data) {
        const extMatchId = String(fx.id);
        const fxStatus = String(fx.status ?? 'LIVE');
        const isLiveFlag = Boolean(fx.live ?? true) && !['Finished', 'Aban.', 'Cancelled'].includes(fxStatus);
        if (isLiveFlag) activeExternalIds.add(extMatchId);

        const localteam = fx.localteam as Record<string, unknown> | undefined;
        const visitorteam = fx.visitorteam as Record<string, unknown> | undefined;
        if (!localteam || !visitorteam) continue;

        const team1Id = await this.upsertTeamFromSportmonks(source.id, localteam);
        const team2Id = await this.upsertTeamFromSportmonks(source.id, visitorteam);

        const startDt = fx.starting_at ? new Date(String(fx.starting_at)) : new Date();
        const match = await this.prisma.match.upsert({
          where: { sourceId_externalMatchId: { sourceId: source.id, externalMatchId: extMatchId } },
          update: {
            isLive: isLiveFlag,
            matchStatus: fxStatus,
            providerUpdatedAt: new Date(),
            liveNote: fx.note ? String(fx.note) : null,
          },
          create: {
            sourceId: source.id,
            externalMatchId: extMatchId,
            format: String(fx.type ?? 'T20'),
            matchType: String(fx.type ?? 'T20'),
            matchDate: startDt,
            startDatetime: startDt,
            team1Id,
            team2Id,
            isLive: isLiveFlag,
            matchStatus: fxStatus,
            providerUpdatedAt: new Date(),
            liveNote: fx.note ? String(fx.note) : null,
          },
        });

        // Fetch full fixture details for runs, batting, bowling, lineup, balls
        const detailRes = await this.sportmonks.fetchFixtureDetails(extMatchId);
        if (detailRes.ok && detailRes.data) {
          const d = detailRes.data;
          const runsArr = (d.runs as Array<Record<string, unknown>> | undefined) ?? [];
          for (const r of runsArr) {
            const innNum = Number(r.inning ?? 1);
            const batExtTeamId = String(r.team_id ?? '');
            const batTeamId = batExtTeamId === String(localteam.id) ? team1Id : team2Id;
            const bowlTeamId = batTeamId === team1Id ? team2Id : team1Id;
            await this.prisma.matchInnings.upsert({
              where: { matchId_inningsNumber: { matchId: match.id, inningsNumber: innNum } },
              update: {
                totalRuns: Number(r.score ?? 0),
                totalWickets: Number(r.wickets ?? 0),
                oversBowled: Number(r.overs ?? 0),
              },
              create: {
                matchId: match.id,
                inningsNumber: innNum,
                battingTeamId: batTeamId,
                bowlingTeamId: bowlTeamId,
                totalRuns: Number(r.score ?? 0),
                totalWickets: Number(r.wickets ?? 0),
                oversBowled: Number(r.overs ?? 0),
              },
            });
            totalInningsSynced += 1;
          }

          const ballsArr = (d.balls as Array<Record<string, unknown>> | undefined) ?? [];
          for (const b of ballsArr) {
            const providerDeliveryId = String(b.id);
            const innNum = Number(b.inning ?? 1);
            const innRow = await this.prisma.matchInnings.findUnique({
              where: { matchId_inningsNumber: { matchId: match.id, inningsNumber: innNum } },
            });
            if (!innRow || !b.batsman || !b.bowler) continue;

            const batterId = await this.upsertPlayerFromSportmonks(source.id, b.batsman as Record<string, unknown>);
            const bowlerId = await this.upsertPlayerFromSportmonks(source.id, b.bowler as Record<string, unknown>);
            const wideRuns = Number(b.wide ?? 0);
            const noballRuns = Number(b.noball ?? 0);
            const byeRuns = Number(b.bye ?? 0);
            const legbyeRuns = Number(b.legbye ?? 0);
            const runsBatter = Number(b.batsman_run ?? 0);
            const runsExtras = wideRuns + noballRuns + byeRuns + legbyeRuns;
            const scoreObj = b.score as Record<string, unknown> | undefined;

            await this.prisma.matchDelivery.upsert({
              where: { matchId_providerDeliveryId: { matchId: match.id, providerDeliveryId } },
              update: {},
              create: {
                matchId: match.id,
                inningsId: innRow.id,
                inningsNumber: innNum,
                overNumber: Number(b.over ?? 0),
                deliveryNumber: Number(b.ball ?? 1),
                isLegalDelivery: wideRuns === 0 && noballRuns === 0,
                batterId,
                bowlerId,
                runsBatter,
                runsExtras,
                runsTotal: runsBatter + runsExtras,
                wideRuns,
                noballRuns,
                byeRuns,
                legbyeRuns,
                isWicket: Boolean(scoreObj?.is_wicket ?? false),
                providerDeliveryId,
              },
            });
            totalDeliveriesSynced += 1;
          }

          await this.prisma.liveFixtureState.upsert({
            where: { matchId: match.id },
            update: {
              lastSuccessfulSyncAt: new Date(),
              lastAttemptedSyncAt: new Date(),
              lastError: null,
              staleAfterSeconds: this.staleAfterSeconds,
            },
            create: {
              matchId: match.id,
              sourceCode: 'sportmonks',
              lastSuccessfulSyncAt: new Date(),
              lastAttemptedSyncAt: new Date(),
              staleAfterSeconds: this.staleAfterSeconds,
            },
          });
        }
      }

      // Mark previously live Sportmonks matches that are no longer live as completed/not live
      await this.prisma.match.updateMany({
        where: {
          sourceId: source.id,
          isLive: true,
          externalMatchId: { notIn: Array.from(activeExternalIds) },
        },
        data: { isLive: false, matchStatus: 'Finished' },
      });

      this.lastSuccessfulUpdateAt = new Date();
      this.recordDiagnostic({
        provider: 'sportmonks',
        endpoint: '/livescores',
        fixtureId: null,
        requestedAt: new Date().toISOString(),
        httpStatus: liveRes.httpStatus,
        durationMs: liveRes.durationMs,
        fixturesCount: liveRes.data.length,
        inningsCount: totalInningsSynced,
        deliveriesCount: totalDeliveriesSynced,
        result: 'SUCCESS',
        errorCategory: 'OK',
      });

      return {
        synced: true,
        providerStatus: status,
        fixturesReturned: liveRes.data.length,
        inningsSynced: totalInningsSynced,
        deliveriesSynced: totalDeliveriesSynced,
        lastSuccessfulUpdateAt: this.lastSuccessfulUpdateAt,
      };
    } finally {
      this.isSyncing = false;
    }
  }
}
