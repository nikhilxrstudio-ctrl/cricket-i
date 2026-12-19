import { Injectable, Logger, MessageEvent, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { execFile, spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { ConfigService } from '@nestjs/config';
import { Observable, Subject, finalize, map } from 'rxjs';
import { normalizeProviderImageUrl } from '../../common/image-url.util';
import { PrismaService } from '../../prisma/prisma.service';
import { LiveMatchesGateway, MatchWsEventName } from './live-matches.gateway';
import { CricketDataProvider } from './providers/cricketdata.provider';
import { LiveProviderCode, NormalizedProviderStatus } from './providers/live-provider.interface';
import { SportmonksAdapter } from './providers/sportmonks.adapter';
import { SportStatsProvider } from './providers/sportstats.provider';
import {
  classifyFreshness,
  computeCurrentRunRate,
  computeGatedLiveWinProbability,
  computeLivePhaseAnalytics,
  computePartnershipsFromDeliveries,
  computeRequiredRunRate,
  formatLegalBallsToOvers,
  parseCricketOversToBalls,
} from './live-cricket.utils';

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
  private readonly liveUpdates$ = new Subject<{
    type: string;
    matchId?: number;
    eventKind?: string;
    sequenceId?: number;
    updatedAt: string;
    fixturesReturned: number;
  }>();
  private syncTimer: NodeJS.Timeout | null = null;
  private dbWatchTimer: NodeJS.Timeout | null = null;
  private lastObservedDbUpdateIso: string | null = null;
  private lastObservedSnapshotId = 0;
  private lastObservedDeliveryId = 0n;
  private pythonSchedulerProc: ChildProcess | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cricketData: CricketDataProvider,
    private readonly sportStats: SportStatsProvider,
    private readonly sportmonks: SportmonksAdapter,
    private readonly config: ConfigService,
    private readonly gateway: LiveMatchesGateway,
  ) {
    this.pollIntervalSeconds = Number(this.config.get('LIVE_POLL_INTERVAL_SECONDS') ?? 30);
    this.staleAfterSeconds = Number(this.config.get('LIVE_STALE_AFTER_SECONDS') ?? 120);
    this.autoSyncSeconds = Number(this.config.get('LIVE_AUTO_SYNC_SECONDS') ?? 120);
    this.minSyncCooldownSeconds = Number(this.config.get('LIVE_MIN_SYNC_COOLDOWN_SECONDS') ?? 60);
  }

  recordViewerActivity() {
    this.lastViewerActivityAt = new Date();
  }

  notifyExternalUpdate(payload: { matchId?: number; eventKind?: string; sequenceId?: number }) {
    const updatedAt = new Date().toISOString();
    this.lastObservedDbUpdateIso = updatedAt;
    const kind = payload.eventKind ?? 'SCORE_UPDATE';
    this.liveUpdates$.next({
      type: 'live_update',
      matchId: payload.matchId,
      eventKind: kind,
      sequenceId: payload.sequenceId ?? Date.now(),
      updatedAt,
      fixturesReturned: 1,
    });
    if (payload.matchId) {
      const wsEvent: MatchWsEventName =
        kind === 'FOUR' || kind === 'SIX'
          ? 'match:boundary'
          : kind === 'WICKET'
          ? 'match:wicket'
          : kind === 'FINALIZED'
          ? 'match:completed'
          : 'match:score_updated';
      this.gateway.emitMatchEvent(payload.matchId, wsEvent, { eventKind: kind }, payload.sequenceId);
    }
    return { ok: true, notifiedAt: updatedAt, wsClients: this.gateway.getConnectedCount() };
  }

  getLiveStream(): Observable<MessageEvent> {
    this.activeSseClients += 1;
    this.recordViewerActivity();
    this.logger.debug(`Live SSE client connected (active=${this.activeSseClients})`);
    if (!this.dbWatchTimer) {
      this.dbWatchTimer = setInterval(async () => {
        if (this.activeSseClients <= 0 && this.gateway.getConnectedCount() <= 0) return;
        try {
          const latest = await this.prisma.match.findFirst({
            where: { isLive: true, providerUpdatedAt: { not: null } },
            orderBy: { providerUpdatedAt: 'desc' },
            select: { id: true, providerUpdatedAt: true },
          });
          const iso = latest?.providerUpdatedAt?.toISOString() ?? null;
          if (iso && iso !== this.lastObservedDbUpdateIso) {
            this.lastObservedDbUpdateIso = iso;
            this.liveUpdates$.next({
              type: 'live_update',
              matchId: latest!.id,
              eventKind: 'SCORE_UPDATE',
              sequenceId: Date.now(),
              updatedAt: iso,
              fixturesReturned: 1,
            });
            this.gateway.emitMatchEvent(latest!.id, 'match:score_updated', { eventKind: 'SCORE_UPDATE' });
          }
        } catch {
          // ignore transient poll error
        }
      }, 5000);
    }
    return this.liveUpdates$.asObservable().pipe(
      map((payload) => ({ data: payload }) as MessageEvent),
      finalize(() => {
        this.activeSseClients = Math.max(0, this.activeSseClients - 1);
        this.logger.debug(`Live SSE client disconnected (active=${this.activeSseClients})`);
      }),
    );
  }

  private ensureDbOutboxWatcher() {
    if (this.dbWatchTimer) return;
    this.dbWatchTimer = setInterval(async () => {
      if (this.activeSseClients <= 0 && this.gateway.getConnectedCount() <= 0) return;
      try {
        const [latestMatch, latestSnap, latestDeliv] = await Promise.all([
          this.prisma.match.findFirst({
            where: { isLive: true, providerUpdatedAt: { not: null } },
            orderBy: { providerUpdatedAt: 'desc' },
            select: { id: true, providerUpdatedAt: true },
          }),
          this.prisma.liveMatchSnapshot.findFirst({
            orderBy: { id: 'desc' },
            select: { id: true, matchId: true, score: true, wickets: true, overs: true, capturedAt: true },
          }),
          this.prisma.matchDelivery.findFirst({
            where: { match: { isLive: true } },
            orderBy: { id: 'desc' },
            select: { id: true, matchId: true, runsBatter: true, isWicket: true, overNumber: true, deliveryNumber: true },
          }),
        ]);

        if (latestDeliv && latestDeliv.id > this.lastObservedDeliveryId) {
          const isInitial = this.lastObservedDeliveryId === 0n;
          this.lastObservedDeliveryId = latestDeliv.id;
          if (!isInitial) {
            const wsEvent: MatchWsEventName = latestDeliv.isWicket
              ? 'match:wicket'
              : latestDeliv.runsBatter === 4 || latestDeliv.runsBatter === 6
              ? 'match:boundary'
              : 'match:delivery';
            this.gateway.emitMatchEvent(latestDeliv.matchId, wsEvent, {
              deliveryId: Number(latestDeliv.id),
              overNumber: latestDeliv.overNumber,
              deliveryNumber: latestDeliv.deliveryNumber,
              runsBatter: latestDeliv.runsBatter,
              isWicket: latestDeliv.isWicket,
            });
          }
        }

        if (latestSnap && latestSnap.id > this.lastObservedSnapshotId) {
          const isInitial = this.lastObservedSnapshotId === 0;
          this.lastObservedSnapshotId = latestSnap.id;
          if (!isInitial) {
            this.gateway.emitMatchEvent(latestSnap.matchId, 'match:score_updated', {
              snapshotId: latestSnap.id,
              score: latestSnap.score,
              wickets: latestSnap.wickets,
              overs: latestSnap.overs,
            });
            this.liveUpdates$.next({
              type: 'live_update',
              matchId: latestSnap.matchId,
              eventKind: 'SCORE_UPDATE',
              sequenceId: Date.now(),
              updatedAt: latestSnap.capturedAt.toISOString(),
              fixturesReturned: 1,
            });
          }
        }

        const iso = latestMatch?.providerUpdatedAt?.toISOString() ?? null;
        if (iso && iso !== this.lastObservedDbUpdateIso) {
          const isInitial = this.lastObservedDbUpdateIso === null;
          this.lastObservedDbUpdateIso = iso;
          if (!isInitial) {
            this.liveUpdates$.next({
              type: 'live_update',
              matchId: latestMatch!.id,
              eventKind: 'SCORE_UPDATE',
              sequenceId: Date.now(),
              updatedAt: iso,
              fixturesReturned: 1,
            });
            this.gateway.emitMatchEvent(latestMatch!.id, 'match:score_updated', { eventKind: 'SCORE_UPDATE' });
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 3000);
  }

  private ensurePythonSchedulerRunning() {
    if (this.config.get('DISABLE_PYTHON_SCHEDULER_AUTOSTART') === 'true') return;
    const candidates = [
      path.resolve(process.cwd(), 'data-pipeline/live/run_lifecycle_scheduler.py'),
      path.resolve(process.cwd(), '../data-pipeline/live/run_lifecycle_scheduler.py'),
    ];
    const scriptPath = candidates.find((p) => fs.existsSync(p));
    if (!scriptPath) return;

    const lockPath = path.join(path.dirname(scriptPath), '.scheduler.lock');
    if (fs.existsSync(lockPath)) {
      // Lock file exists; run_lifecycle_scheduler.py also enforces single-owner PID check
      return;
    }

    try {
      this.pythonSchedulerProc = spawn('python', [scriptPath], {
        cwd: path.dirname(path.dirname(path.dirname(scriptPath))),
        detached: false,
        stdio: 'ignore',
      });
      this.pythonSchedulerProc.on('exit', () => {
        this.pythonSchedulerProc = null;
      });
      this.logger.log(`Auto-started Python live monitoring scheduler: ${scriptPath}`);
    } catch (err) {
      this.logger.warn(`Could not auto-start Python scheduler: ${(err as Error).message}`);
    }
  }

  onModuleInit() {
    this.ensureDbOutboxWatcher();
    this.ensurePythonSchedulerRunning();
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
        team1: { select: { id: true, name: true, logoUrl: true } },
        team2: { select: { id: true, name: true, logoUrl: true } },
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
      const activeStatus = this.getActiveProviderStatus();
      return {
        ...m,
        currentInnings: currentInn,
        currentRunRate: crr,
        requiredRunRate,
        isStale: this.computeIsStale(lastSync, m.liveState?.staleAfterSeconds),
        freshnessStatus: classifyFreshness(lastSync, m.liveState?.staleAfterSeconds ?? this.staleAfterSeconds, activeStatus.configured),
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
    const activeStatus = this.getActiveProviderStatus();
    return {
      providerStatus: activeStatus,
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
      freshnessStatus: classifyFreshness(lastSync, match.liveState?.staleAfterSeconds ?? this.staleAfterSeconds, activeStatus.configured),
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

    const status = this.getActiveProviderStatus();
    this.prisma.liveMatchSyncLog
      .create({
        data: {
          providerName: entry.provider,
          endpoint: entry.endpoint,
          requestStatus: entry.result,
          responseStatus: entry.httpStatus,
          recordsReceived: entry.fixturesCount,
          errorMessage: entry.errorMessage ?? null,
          quotaRemaining: status.remainingRequests ?? null,
          durationMs: entry.durationMs,
        },
      })
      .catch((err) => this.logger.debug(`Failed to persist LiveMatchSyncLog: ${err instanceof Error ? err.message : String(err)}`));
  }

  async getActiveOverview() {
    this.recordViewerActivity();
    const activeStatus = this.getActiveProviderStatus();
    const liveRes = await this.getLiveMatches();

    const live: any[] = [];
    const inningsBreak: any[] = [];
    for (const m of liveRes.matches) {
      const st = (m.matchStatus ?? m.liveNote ?? '').toLowerCase();
      if (st.includes('innings break') || st.includes('break')) {
        inningsBreak.push(m);
      } else {
        live.push(m);
      }
    }

    const now = new Date();
    const [upcoming, completedRecent] = await Promise.all([
      this.prisma.match.findMany({
        where: { isLive: false, matchDate: { gte: now }, winnerId: null },
        orderBy: { matchDate: 'asc' },
        take: 10,
        include: {
          competition: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true, city: true } },
          team1: { select: { id: true, name: true } },
          team2: { select: { id: true, name: true } },
        },
      }),
      this.prisma.match.findMany({
        where: { isLive: false, matchDate: { lte: now } },
        orderBy: { matchDate: 'desc' },
        take: 8,
        include: {
          competition: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true, city: true } },
          team1: { select: { id: true, name: true } },
          team2: { select: { id: true, name: true } },
          winner: { select: { id: true, name: true } },
          innings: {
            orderBy: { inningsNumber: 'asc' },
            select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true, legalBalls: true },
          },
        },
      }),
    ]);

    return {
      providerStatus: activeStatus,
      availableProviders: this.getAvailableProviders(),
      pollIntervalSeconds: this.pollIntervalSeconds,
      staleAfterSeconds: this.staleAfterSeconds,
      groups: { live, inningsBreak, upcoming, completedRecent },
    };
  }

  async getInningsSummary(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
          include: {
            battingTeam: { select: { id: true, name: true } },
            bowlingTeam: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    return {
      matchId,
      ballsPerOver: match.ballsPerOver,
      oversLimit: match.oversLimit,
      targetRuns: match.targetRuns,
      innings: match.innings.map((inn) => {
        const crr = computeCurrentRunRate(inn.totalRuns, inn.legalBalls, match.ballsPerOver);
        const rrrInfo =
          inn.inningsNumber === 2
            ? computeRequiredRunRate(match.targetRuns, inn.totalRuns, inn.legalBalls, match.oversLimit, match.ballsPerOver)
            : { requiredRunRate: null, runsNeeded: null, ballsRemaining: null };
        return {
          ...inn,
          oversFormatted: formatLegalBallsToOvers(inn.legalBalls, match.ballsPerOver),
          currentRunRate: crr,
          ...rrrInfo,
        };
      }),
    };
  }

  async getPartnerships(matchId: number, inningsNumber?: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, currentInningsNumber: true, ballsPerOver: true },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const targetInnings = inningsNumber ?? match.currentInningsNumber ?? 1;
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, inningsNumber: targetInnings },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      include: {
        batter: { select: { id: true, name: true } },
        nonStriker: { select: { id: true, name: true } },
        playerOut: { select: { id: true, name: true } },
      },
    });

    const mapped = deliveries.map((d) => ({
      overNumber: d.overNumber,
      deliveryNumber: d.deliveryNumber,
      batterId: d.batterId,
      nonStrikerId: d.nonStrikerId ?? d.batterId,
      batterRuns: d.runsBatter,
      extraRuns: d.runsExtras,
      totalRuns: d.runsTotal,
      wides: d.wideRuns,
      noballs: d.noballRuns,
      isWicket: d.isWicket,
      dismissedPlayerId: d.playerOutId,
      wicketType: d.wicketKind,
      batter: d.batter,
      nonStriker: d.nonStriker,
      dismissedPlayer: d.playerOut,
    }));

    const computed = computePartnershipsFromDeliveries(mapped, match.ballsPerOver);
    return {
      matchId,
      inningsNumber: targetInnings,
      ...computed,
    };
  }

  async getLiveAnalytics(matchId: number, inningsNumber?: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const targetInnings = inningsNumber ?? match.currentInningsNumber ?? match.innings[match.innings.length - 1]?.inningsNumber ?? 1;
    const currentInn = match.innings.find((i) => i.inningsNumber === targetInnings) ?? null;
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, inningsNumber: targetInnings },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }],
    });

    const phaseData = computeLivePhaseAnalytics(
      deliveries.map((d) => ({
        overNumber: d.overNumber,
        batterRuns: d.runsBatter,
        totalRuns: d.runsTotal,
        wides: d.wideRuns,
        noballs: d.noballRuns,
        isFour: d.runsBatter === 4,
        isSix: d.runsBatter === 6,
        isWicket: d.isWicket,
      })),
      match.format,
      match.ballsPerOver,
    );
    const rrrInfo =
      currentInn && targetInnings === 2
        ? computeRequiredRunRate(match.targetRuns, currentInn.totalRuns, currentInn.legalBalls, match.oversLimit, match.ballsPerOver)
        : { requiredRunRate: null, runsNeeded: null, ballsRemaining: null };
    const crr = currentInn ? computeCurrentRunRate(currentInn.totalRuns, currentInn.legalBalls, match.ballsPerOver) : null;

    const insights: string[] = [];
    if (deliveries.length === 0) {
      insights.push('Ball-by-ball deliveries are not yet available for this innings; showing match/innings summary only.');
    } else {
      if (phaseData.dotBallPct !== null) {
        insights.push(`Dot-ball pressure: ${phaseData.dotBallPct}% of legal balls in Innings ${targetInnings} were dot balls.`);
      }
      if (phaseData.boundaryPct !== null) {
        insights.push(`Boundary share: ${phaseData.boundaryPct}% of runs came from boundaries (4s & 6s).`);
      }
      if (crr !== null && rrrInfo.requiredRunRate !== null) {
        const diff = Number((crr - rrrInfo.requiredRunRate).toFixed(2));
        insights.push(
          diff >= 0
            ? `Chasing pace is +${diff} RPO ahead of the required rate (${rrrInfo.requiredRunRate}).`
            : `Chasing side trails the required rate (${rrrInfo.requiredRunRate}) by ${Math.abs(diff)} RPO.`,
        );
      }
    }

    return {
      matchId,
      inningsNumber: targetInnings,
      format: match.format,
      currentRunRate: crr,
      ...rrrInfo,
      ...phaseData,
      insights,
    };
  }

  async getLivePrediction(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        team1: { select: { id: true, name: true, logoUrl: true } },
        team2: { select: { id: true, name: true, logoUrl: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
          include: {
            battingTeam: { select: { id: true, name: true } },
            bowlingTeam: { select: { id: true, name: true } },
          },
        },
        predictions: {
          orderBy: { generatedAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const currentInn =
      match.innings.find((i) => i.inningsNumber === match.currentInningsNumber) ??
      match.innings[match.innings.length - 1] ??
      null;

    const liveWinProb = computeGatedLiveWinProbability({
      isLive: match.isLive,
      inningsNumber: currentInn?.inningsNumber ?? null,
      battingTeamName: currentInn?.battingTeam.name ?? null,
      bowlingTeamName: currentInn?.bowlingTeam.name ?? null,
      currentRuns: currentInn?.totalRuns ?? 0,
      wicketsLost: currentInn?.totalWickets ?? 0,
      legalBalls: currentInn?.legalBalls ?? 0,
      oversLimit: match.oversLimit,
      targetRuns: match.targetRuns,
      ballsPerOver: match.ballsPerOver,
    });

    const preMatch = match.predictions[0] ?? null;
    return {
      matchId,
      isLive: match.isLive,
      liveWinProbability: liveWinProb,
      preMatchBaseline: preMatch
        ? {
            predictionId: preMatch.id,
            modelVersion: preMatch.modelVersion,
            team1WinProb: preMatch.teamAWinProbability,
            team2WinProb: preMatch.teamBWinProbability,
            confidenceLevel: preMatch.confidenceLevel,
            generatedAt: preMatch.generatedAt,
          }
        : null,
    };
  }

  async getProvidersOverview() {
    return {
      activeProvider: this.getActiveProviderStatus(),
      availableProviders: this.getAvailableProviders(),
      pollIntervalSeconds: this.pollIntervalSeconds,
      staleAfterSeconds: this.staleAfterSeconds,
      minSyncCooldownSeconds: this.minSyncCooldownSeconds,
    };
  }

  async getProviderUsage() {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [todayCount, recentLogs] = await Promise.all([
      this.prisma.liveMatchSyncLog.count({
        where: { fetchedAt: { gte: startOfDay } },
      }),
      this.prisma.liveMatchSyncLog.findMany({
        orderBy: { fetchedAt: 'desc' },
        take: 25,
      }),
    ]);

    const active = this.getActiveProviderStatus();
    return {
      provider: active.provider,
      displayName: active.displayName,
      configured: active.configured,
      hitsTodayLogged: todayCount,
      hitsLimit: active.hitsLimit ?? 100,
      remainingRequests: active.remainingRequests ?? null,
      recentLogs,
    };
  }

  async getProviderHealth() {
    const active = this.getActiveProviderStatus();
    const recentFailures = await this.prisma.liveMatchSyncLog.count({
      where: {
        requestStatus: { in: ['FAILED', 'UNCONFIGURED'] },
        fetchedAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) },
      },
    });
    return {
      provider: active.provider,
      configured: active.configured,
      authStatus: active.authStatus,
      isSyncing: this.isSyncing,
      lastSuccessfulUpdateAt: this.lastSuccessfulUpdateAt,
      recentFailures24h: recentFailures,
      freshnessDefault: classifyFreshness(this.lastSuccessfulUpdateAt, this.staleAfterSeconds, active.configured),
      reason: active.reason ?? null,
    };
  }

  async testProviderConnection() {
    const active = this.getActiveProviderStatus();
    if (!active.configured) {
      return {
        ok: false,
        provider: active.provider,
        authStatus: active.authStatus,
        message: active.reason ?? `${active.displayName} API key is not configured in backend/.env.`,
      };
    }
    return this.syncFromProvider();
  }

  private async runPythonLifecycleScript(scriptRelativePath: string) {
    const execFileAsync = promisify(execFile);
    const repoRoot = path.resolve(process.cwd(), '..');
    const scriptPath = path.join(repoRoot, 'data-pipeline', 'live', scriptRelativePath);
    try {
      const { stdout, stderr } = await execFileAsync('python', [scriptPath], {
        cwd: repoRoot,
        timeout: 30_000,
      });
      return { ok: true, script: scriptRelativePath, output: stdout.trim(), stderr: stderr.trim() || null };
    } catch (err: any) {
      return {
        ok: false,
        script: scriptRelativePath,
        error: err?.message ?? 'Python script execution failed',
      };
    }
  }

  async getDiscoveryStatus() {
    const [latestRun, pendingReviewCount, providerMatchesCount] = await Promise.all([
      this.prisma.pythonJobRun.findFirst({
        where: { jobName: 'discover_live_matches' },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.liveFixtureState.count({ where: { pendingReview: true } }),
      this.prisma.match.count({
        where: { source: { code: { not: 'cricsheet' } } },
      }),
    ]);
    return { latestRun, pendingReviewCount, providerMatchesCount };
  }

  async getSyncStatus() {
    const [latestRun, activeLiveCount, staleCount] = await Promise.all([
      this.prisma.pythonJobRun.findFirst({
        where: { jobName: 'sync_live_scores' },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.match.count({ where: { isLive: true } }),
      this.prisma.liveFixtureState.count({ where: { freshnessStatus: 'STALE' } }),
    ]);
    return { latestRun, activeLiveCount, staleCount };
  }

  async getFinalizationStatus() {
    const [latestDetect, latestScorecard, latestRetry, latestReconcile, grouped] = await Promise.all([
      this.prisma.pythonJobRun.findFirst({ where: { jobName: 'detect_completed_matches' }, orderBy: { startedAt: 'desc' } }),
      this.prisma.pythonJobRun.findFirst({ where: { jobName: 'sync_final_scorecards' }, orderBy: { startedAt: 'desc' } }),
      this.prisma.pythonJobRun.findFirst({ where: { jobName: 'retry_pending_finalizations' }, orderBy: { startedAt: 'desc' } }),
      this.prisma.pythonJobRun.findFirst({ where: { jobName: 'reconcile_completed_matches' }, orderBy: { startedAt: 'desc' } }),
      this.prisma.match.groupBy({
        by: ['lifecycleStatus'],
        _count: { _all: true },
      }),
    ]);
    const counts = Object.fromEntries(grouped.map((g) => [g.lifecycleStatus, g._count._all]));
    return {
      jobs: { latestDetect, latestScorecard, latestRetry, latestReconcile },
      lifecycleCounts: counts,
    };
  }

  async getPythonJobs(limit = 30) {
    return this.prisma.pythonJobRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: limit,
    });
  }

  runDiscoveryJob() {
    return this.runPythonLifecycleScript('discover_live_matches.py');
  }

  runLiveSyncJob() {
    return this.runPythonLifecycleScript('sync_live_scores.py');
  }

  async finalizeMatch(matchId: number) {
    await this.prisma.match.update({
      where: { id: matchId },
      data: { lifecycleStatus: 'FINAL_SCORECARD_PENDING', finalizationStatus: 'RETRY_PENDING' },
    });
    return this.runPythonLifecycleScript('sync_final_scorecards.py');
  }

  retryFinalizationsJob() {
    return this.runPythonLifecycleScript('retry_pending_finalizations.py');
  }

  runUpcomingDiscoveryJob() {
    return this.runPythonLifecycleScript('discover_upcoming_matches.py');
  }

  runRecentCricsheetJob() {
    return this.runPythonLifecycleScript('sync_recent_cricsheet.py');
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

        const latestInnings = fx.innings[fx.innings.length - 1] ?? null;
        const targetRunsComputed =
          fx.innings.length >= 2 && fx.format !== 'TEST' ? fx.innings[0].runs + 1 : undefined;

        const match = await this.prisma.match.upsert({
          where: { sourceId_externalMatchId: { sourceId: source.id, externalMatchId: fx.externalMatchId } },
          update: {
            isLive: true,
            matchStatus: fx.statusText,
            currentInningsNumber: latestInnings?.inningsNumber ?? undefined,
            targetRuns: targetRunsComputed,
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
            currentInningsNumber: latestInnings?.inningsNumber ?? 1,
            targetRuns: targetRunsComputed ?? null,
            providerUpdatedAt: new Date(),
            liveNote: fx.statusText,
          },
        });

        for (const inn of fx.innings) {
          const batTeamId = inn.battingTeamName === fx.team2.name ? t2.id : t1.id;
          const bowlTeamId = batTeamId === t1.id ? t2.id : t1.id;
          const legalBalls = parseCricketOversToBalls(inn.overs, match.ballsPerOver);
          await this.prisma.matchInnings.upsert({
            where: { matchId_inningsNumber: { matchId: match.id, inningsNumber: inn.inningsNumber } },
            update: {
              totalRuns: inn.runs,
              totalWickets: inn.wickets,
              oversBowled: inn.overs,
              legalBalls,
            },
            create: {
              matchId: match.id,
              inningsNumber: inn.inningsNumber,
              battingTeamId: batTeamId,
              bowlingTeamId: bowlTeamId,
              totalRuns: inn.runs,
              totalWickets: inn.wickets,
              oversBowled: inn.overs,
              legalBalls,
            },
          });
          inningsSynced += 1;
        }

        if (latestInnings) {
          const snapLegalBalls = parseCricketOversToBalls(latestInnings.overs, match.ballsPerOver);
          const snapCrr = computeCurrentRunRate(latestInnings.runs, snapLegalBalls, match.ballsPerOver);
          const snapRrr =
            latestInnings.inningsNumber === 2
              ? computeRequiredRunRate(
                  targetRunsComputed ?? match.targetRuns,
                  latestInnings.runs,
                  snapLegalBalls,
                  match.oversLimit,
                  match.ballsPerOver,
                ).requiredRunRate
              : null;

          await this.prisma.liveMatchSnapshot.create({
            data: {
              matchId: match.id,
              inningsNumber: latestInnings.inningsNumber,
              score: latestInnings.runs,
              wickets: latestInnings.wickets,
              overs: latestInnings.overs,
              legalBalls: snapLegalBalls,
              runRate: snapCrr,
              requiredRunRate: snapRrr,
              target: targetRunsComputed ?? match.targetRuns,
              providerTimestamp: new Date(),
            },
          });
        }

        await this.prisma.liveFixtureState.upsert({
          where: { matchId: match.id },
          update: {
            lastSuccessfulSyncAt: new Date(),
            lastAttemptedSyncAt: new Date(),
            lastError: null,
            freshnessStatus: 'FRESH',
            staleAfterSeconds: this.staleAfterSeconds,
          },
          create: {
            matchId: match.id,
            sourceCode: code,
            lastSuccessfulSyncAt: new Date(),
            lastAttemptedSyncAt: new Date(),
            freshnessStatus: 'FRESH',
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
