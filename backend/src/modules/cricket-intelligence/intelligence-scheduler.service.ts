import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { spawn } from 'child_process';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { WeatherService } from '../weather/weather.service';
import { MatchLifecycleCollectorService } from './match-lifecycle-collector.service';
import { PlayerIntelligenceService } from './player-intelligence.service';
import { RssConnectorService } from './rss-connector.service';

@Injectable()
export class IntelligenceSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntelligenceSchedulerService.name);
  private readonly rssIntervalMs = Math.max(60_000, Number(process.env.CI_RSS_INTERVAL_MS || 30 * 60 * 1000));
  private readonly matchIntervalMs = Math.max(60_000, Number(process.env.CI_MATCH_INTERVAL_MS || 10 * 60 * 1000));
  private readonly playerResearchIntervalMs = Math.max(
    5 * 60_000,
    Number(process.env.CI_PLAYER_RESEARCH_INTERVAL_MS || 60 * 60 * 1000),
  );
  private readonly playerResearchBatchSize = Math.min(60, Math.max(5, Number(process.env.CI_PLAYER_RESEARCH_BATCH || 40)));
  private readonly wikidataIntervalMs = Math.max(
    15 * 60_000,
    Number(process.env.CI_WIKIDATA_INTERVAL_MS || 90 * 60 * 1000),
  );
  private readonly wikidataVenueBatch = Math.min(25, Math.max(2, Number(process.env.CI_WIKIDATA_VENUE_BATCH || 5)));
  private readonly wikidataTeamBatch = Math.min(25, Math.max(2, Number(process.env.CI_WIKIDATA_TEAM_BATCH || 5)));
  private readonly weatherIntervalMs = Math.max(
    30 * 60_000,
    Number(process.env.CI_WEATHER_INTERVAL_MS || 6 * 60 * 60 * 1000),
  );
  private readonly weatherBatchSize = Math.min(35, Math.max(5, Number(process.env.CI_WEATHER_BATCH || 25)));
  private readonly priorityDispatchIntervalMs = Math.max(
    5 * 60_000,
    Number(process.env.CI_PRIORITY_DISPATCH_INTERVAL_MS || 15 * 60 * 1000),
  );
  private readonly enabled =
    process.env.CI_AUTO_SCHEDULER_ENABLED !== undefined
      ? process.env.CI_AUTO_SCHEDULER_ENABLED.toLowerCase() !== 'false'
      : process.env.NODE_ENV !== 'production';

  private startupTimer: NodeJS.Timeout | null = null;
  private rssTimer: NodeJS.Timeout | null = null;
  private matchTimer: NodeJS.Timeout | null = null;
  private playerResearchTimer: NodeJS.Timeout | null = null;
  private wikidataTimer: NodeJS.Timeout | null = null;
  private weatherTimer: NodeJS.Timeout | null = null;
  private priorityDispatchTimer: NodeJS.Timeout | null = null;

  private workerBusy = false;
  private researchBusy = false;
  private wikidataBusy = false;
  private weatherBusy = false;
  private nasaPowerBusy = false;
  private paused = false;
  private lastRssRunAt: Date | null = null;
  private lastMatchRunAt: Date | null = null;
  private lastPlayerResearchRunAt: Date | null = null;
  private lastWikidataRunAt: Date | null = null;
  private lastWeatherRunAt: Date | null = null;
  private lastNasaPowerRunAt: Date | null = null;
  private lastDispatchDecision: Record<string, unknown> | null = null;
  private nextRssRunAt: Date | null = null;
  private nextMatchRunAt: Date | null = null;
  private nextPlayerResearchRunAt: Date | null = null;
  private nextWikidataRunAt: Date | null = null;
  private nextWeatherRunAt: Date | null = null;
  private lastPlayerResearchSummary: Record<string, unknown> | null = null;
  private lastWikidataSummary: Record<string, unknown> | null = null;
  private lastWeatherSummary: Record<string, unknown> | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rssConnector: RssConnectorService,
    private readonly matchCollector: MatchLifecycleCollectorService,
    private readonly playerIntel: PlayerIntelligenceService,
    private readonly weatherService: WeatherService,
  ) {}

  onModuleInit() {
    if (!this.enabled) {
      this.logger.log('Intelligence auto-scheduler disabled via CI_AUTO_SCHEDULER_ENABLED=false');
      return;
    }

    const now = Date.now();
    this.nextRssRunAt = new Date(now + 12_000);
    this.nextMatchRunAt = new Date(now + 22_000);
    this.nextPlayerResearchRunAt = new Date(now + 28_000);
    this.nextWikidataRunAt = new Date(now + this.wikidataIntervalMs);
    this.nextWeatherRunAt = new Date(now + 45_000);
    this.logger.log(
      `Auto-scheduler initialized (staggered boot; RSS ${Math.round(this.rssIntervalMs / 60000)}m, Matches ${Math.round(this.matchIntervalMs / 60000)}m, PlayerResearch ${Math.round(this.playerResearchIntervalMs / 60000)}m batch=${this.playerResearchBatchSize}, WikidataGeo ${Math.round(this.wikidataIntervalMs / 60000)}m v=${this.wikidataVenueBatch}/t=${this.wikidataTeamBatch}, WeatherForecast ${Math.round(this.weatherIntervalMs / 60000)}m batch=${this.weatherBatchSize})`,
    );

    // Recover any stale RUNNING jobs left behind by a previous crash
    void this.recoverStaleJobs();

    // Staggered initial automatic run (no manual script needed!)
    this.startupTimer = setTimeout(() => {
      void this.runCycle('AUTOMATIC_STARTUP');
    }, 12_000);

    // Recurring scheduled intervals
    this.rssTimer = setInterval(() => {
      void this.runRssJob('SCHEDULED_RSS');
    }, this.rssIntervalMs);

    this.matchTimer = setInterval(() => {
      void this.runMatchJob('SCHEDULED_MATCH_REFRESH');
    }, this.matchIntervalMs);

    this.playerResearchTimer = setInterval(() => {
      void this.runPlayerResearchJob('SCHEDULED_PLAYER_RESEARCH');
    }, this.playerResearchIntervalMs);

    this.wikidataTimer = setInterval(() => {
      void this.runWikidataEnrichJob('SCHEDULED_WIKIDATA_GEO');
    }, this.wikidataIntervalMs);

    this.weatherTimer = setInterval(() => {
      void this.runWeatherForecastRefreshJob('SCHEDULED_WEATHER_REFRESH');
    }, this.weatherIntervalMs);

    this.priorityDispatchTimer = setInterval(() => {
      void this.dispatchPriorityJob('AUTO_RECURRING_DISPATCH');
    }, this.priorityDispatchIntervalMs);
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.rssTimer) clearInterval(this.rssTimer);
    if (this.matchTimer) clearInterval(this.matchTimer);
    if (this.playerResearchTimer) clearInterval(this.playerResearchTimer);
    if (this.wikidataTimer) clearInterval(this.wikidataTimer);
    if (this.weatherTimer) clearInterval(this.weatherTimer);
    if (this.priorityDispatchTimer) clearInterval(this.priorityDispatchTimer);
    this.logger.log('Intelligence auto-scheduler stopped gracefully.');
  }

  setPaused(val: boolean) {
    this.paused = val;
    return this.getAutomationStatus();
  }

  isPaused() {
    return this.paused;
  }

  getAutomationStatus() {
    return {
      schedulerEnabled: this.enabled,
      schedulerRunning: this.enabled && !this.paused,
      paused: this.paused,
      workerBusy: this.workerBusy,
      researchBusy: this.researchBusy,
      wikidataBusy: this.wikidataBusy,
      weatherBusy: this.weatherBusy,
      nasaPowerBusy: this.nasaPowerBusy,
      lastNasaPowerRunAt: this.lastNasaPowerRunAt?.toISOString() ?? null,
      lastDispatchDecision: this.lastDispatchDecision,
      rssIntervalMinutes: Math.round(this.rssIntervalMs / 60000),
      matchIntervalMinutes: Math.round(this.matchIntervalMs / 60000),
      playerResearchIntervalMinutes: Math.round(this.playerResearchIntervalMs / 60000),
      playerResearchBatchSize: this.playerResearchBatchSize,
      wikidataIntervalMinutes: Math.round(this.wikidataIntervalMs / 60000),
      wikidataVenueBatch: this.wikidataVenueBatch,
      wikidataTeamBatch: this.wikidataTeamBatch,
      weatherIntervalMinutes: Math.round(this.weatherIntervalMs / 60000),
      weatherBatchSize: this.weatherBatchSize,
      lastRssRunAt: this.lastRssRunAt?.toISOString() ?? null,
      lastMatchRunAt: this.lastMatchRunAt?.toISOString() ?? null,
      lastPlayerResearchRunAt: this.lastPlayerResearchRunAt?.toISOString() ?? null,
      lastWikidataRunAt: this.lastWikidataRunAt?.toISOString() ?? null,
      lastWeatherRunAt: this.lastWeatherRunAt?.toISOString() ?? null,
      nextRssRunAt: this.nextRssRunAt?.toISOString() ?? null,
      nextMatchRunAt: this.nextMatchRunAt?.toISOString() ?? null,
      nextPlayerResearchRunAt: this.nextPlayerResearchRunAt?.toISOString() ?? null,
      nextWikidataRunAt: this.nextWikidataRunAt?.toISOString() ?? null,
      nextWeatherRunAt: this.nextWeatherRunAt?.toISOString() ?? null,
      lastPlayerResearchSummary: this.lastPlayerResearchSummary,
      lastWikidataSummary: this.lastWikidataSummary,
      lastWeatherSummary: this.lastWeatherSummary,
      lastError: this.lastError,
      searchDiscoveryStatus: process.env.GOOGLE_SEARCH_API_KEY ? 'CONFIGURED' : 'NOT_CONFIGURED (missing GOOGLE_SEARCH_API_KEY)',
    };
  }

  private async recoverStaleJobs() {
    try {
      const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
      await this.prisma.ciResearchJob.updateMany({
        where: { status: 'RUNNING', startedAt: { lt: fiveMinAgo } },
        data: { status: 'FAILED', errorMessage: 'Recovered stale RUNNING job on startup', finishedAt: new Date() },
      });
    } catch {
      // Ignore if table not yet ready
    }
  }

  async runCycle(trigger = 'MANUAL_CYCLE') {
    await this.runRssJob(trigger);
    await new Promise((r) => setTimeout(r, 2000));
    await this.runMatchJob(trigger);
    await new Promise((r) => setTimeout(r, 1500));
    try {
      await this.playerIntel.runIncrementalDerivedEnrichment(50);
    } catch (err) {
      this.logger.warn(`Derived player enrichment warning: ${err instanceof Error ? err.message : 'unknown'}`);
    }
    try {
      await this.playerIntel.autoResolvePendingPredictions();
    } catch (err) {
      this.logger.warn(`Auto prediction resolution warning: ${err instanceof Error ? err.message : 'unknown'}`);
    }
    try {
      await this.runPlayerResearchJob(trigger);
    } catch (err) {
      this.logger.warn(`Automated player research warning: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  }

  /**
   * Controlled child-process runner for multi_source_player_research.py:
   * - Single-flight mutex (`researchBusy`) prevents overlapping Wikipedia batches
   * - Hard 90s timeout & exit-status tracking
   * - Persistent checkpointing inside ci_player_profile_facts (never repeats completed players)
   */
  async runPlayerResearchJob(trigger: string) {
    if (this.paused || this.researchBusy) return;
    this.researchBusy = true;
    const t0 = Date.now();
    this.lastPlayerResearchRunAt = new Date();
    this.nextPlayerResearchRunAt = new Date(Date.now() + this.playerResearchIntervalMs);
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'wikipedia_cricket_api' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'PLAYER_RESEARCH',
          targetQuery: `${trigger}:batch=${this.playerResearchBatchSize}`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;

      const repoRoot = path.resolve(process.cwd(), '..');
      const scriptPath = path.join(repoRoot, 'data-pipeline', 'intelligence', 'multi_source_player_research.py');
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>(
        (resolve) => {
          let stdout = '';
          let stderr = '';
          let timedOut = false;
          const child = spawn(
            'python',
            [scriptPath, '--limit', String(this.playerResearchBatchSize), '--batch-size', '20', '--delay', '1.6'],
            { cwd: repoRoot, env: process.env },
          );
          const timer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
          }, 90_000);
          child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
          });
          child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
          });
          child.on('close', (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr, timedOut });
          });
          child.on('error', (err) => {
            clearTimeout(timer);
            resolve({ code: -1, stdout, stderr: err.message, timedOut: false });
          });
        },
      );

      let summary: Record<string, unknown> = {};
      const m = result.stdout.match(/=== SUMMARY ===\s*(\{[\s\S]*\})/);
      if (m) {
        try {
          summary = JSON.parse(m[1]);
        } catch {
          summary = {};
        }
      }
      this.lastPlayerResearchSummary = summary;

      const ok = !result.timedOut && result.code === 0;
      const errMsg = ok
        ? null
        : result.timedOut
          ? 'PLAYER_RESEARCH_TIMEOUT_90S'
          : (result.stderr || `EXIT_CODE_${result.code}`).slice(0, 400);

      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: ok ? 'COMPLETED' : 'FAILED',
          recordsCollected: Number(summary.selected ?? 0),
          recordsValidated: Number(summary.wiki_matched ?? 0),
          duplicatesPrevented: Math.max(0, Number(summary.selected ?? 0) - Number(summary.wiki_matched ?? 0)),
          targetQuery: `${trigger}:batch=${this.playerResearchBatchSize}:unit=players:facts=${summary.facts_upserted ?? 0}`,
          errorMessage: errMsg,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      this.logger.log(
        `Automated PLAYER_RESEARCH ${ok ? 'COMPLETED' : 'FAILED'}: selected=${summary.selected ?? 0}, matched=${summary.wiki_matched ?? 0}, facts=${summary.facts_upserted ?? 0}, duration=${Date.now() - t0}ms`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PLAYER_RESEARCH_ERROR';
      this.lastError = msg;
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
    } finally {
      this.researchBusy = false;
    }
  }

  /**
   * Task 6: Sequential single-lock Wikidata geo/country enrichment runner.
   * Reuses Task 5 run_wikidata_sequential_queue.py with polite delay=0.6s,
   * CheckpointStore, and isolated error handling so failures never block other jobs.
   */
  async runWikidataEnrichJob(trigger: string) {
    if (this.paused || this.wikidataBusy) return;
    this.wikidataBusy = true;
    const t0 = Date.now();
    this.lastWikidataRunAt = new Date();
    this.nextWikidataRunAt = new Date(Date.now() + this.wikidataIntervalMs);
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'wikidata_entity_api' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'WIKIDATA_GEO_ENRICH',
          targetQuery: `${trigger}:v=${this.wikidataVenueBatch},t=${this.wikidataTeamBatch}`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;

      const repoRoot = path.resolve(process.cwd(), '..');
      const scriptPath = path.join(repoRoot, 'data-pipeline', 'intelligence', 'run_wikidata_sequential_queue.py');
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>(
        (resolve) => {
          let stdout = '';
          let stderr = '';
          let timedOut = false;
          const child = spawn(
            'python',
            [
              scriptPath,
              '--venue-limit', String(this.wikidataVenueBatch),
              '--team-limit', String(this.wikidataTeamBatch),
              '--delay', '0.6',
            ],
            { cwd: repoRoot, env: process.env },
          );
          const timer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
          }, 180_000);
          child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
          });
          child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
          });
          child.on('close', (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr, timedOut });
          });
          child.on('error', (err) => {
            clearTimeout(timer);
            resolve({ code: -1, stdout, stderr: err.message, timedOut: false });
          });
        },
      );

      let summary: Record<string, unknown> = {};
      try {
        summary = JSON.parse(result.stdout);
      } catch {
        summary = { exitCode: result.code, timedOut: result.timedOut };
      }
      this.lastWikidataSummary = summary;

      const ok = !result.timedOut && result.code === 0;
      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: ok ? 'COMPLETED' : 'FAILED',
          recordsCollected: this.wikidataVenueBatch + this.wikidataTeamBatch,
          errorMessage: ok ? null : (result.timedOut ? 'WIKIDATA_QUEUE_TIMEOUT_180S' : (result.stderr || `EXIT_${result.code}`).slice(0, 400)),
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      if (ok && src) {
        await this.prisma.ciSource.update({
          where: { id: src.id },
          data: { lastSuccessAt: new Date() },
        });
      }
      this.logger.log(`Automated WIKIDATA_GEO_ENRICH ${ok ? 'COMPLETED' : 'FAILED'} in ${Date.now() - t0}ms`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WIKIDATA_GEO_ERROR';
      this.lastError = msg;
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
    } finally {
      this.wikidataBusy = false;
    }
  }

  async runRssJob(trigger: string) {
    if (this.paused || this.workerBusy) return;
    this.workerBusy = true;
    const t0 = Date.now();
    this.lastRssRunAt = new Date();
    this.nextRssRunAt = new Date(Date.now() + this.rssIntervalMs);
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'bbc_sport_cricket_rss' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'RSS_DISCOVER',
          targetQuery: trigger,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;
      const res = await this.rssConnector.collectLiveRssFeed();
      this.lastError = res.error;
      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: res.error ? 'FAILED' : 'COMPLETED',
          recordsCollected: res.itemsParsed,
          recordsValidated: res.inserted,
          duplicatesPrevented: res.duplicatesPrevented,
          conflictsDetected: res.conflictsDetected,
          errorMessage: res.error,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'RSS_JOB_ERROR';
      this.lastError = msg;
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
    } finally {
      this.workerBusy = false;
    }
  }

  async runMatchJob(trigger: string) {
    if (this.paused || this.workerBusy) return;
    this.workerBusy = true;
    const t0 = Date.now();
    this.lastMatchRunAt = new Date();
    this.nextMatchRunAt = new Date(Date.now() + this.matchIntervalMs);
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'cricsheet' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'MATCH_RESEARCH',
          targetQuery: trigger,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;
      const res = await this.matchCollector.collectRecentAndUpcomingMatches(25);
      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          recordsCollected: res.scanned,
          recordsValidated: res.inserted,
          duplicatesPrevented: res.duplicatesPrevented,
          conflictsDetected: res.conflictsDetected,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MATCH_JOB_ERROR';
      this.lastError = msg;
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
    } finally {
      this.workerBusy = false;
    }
  }

  /**
   * Task 17: Bounded, idempotent upcoming weather forecast refresh job.
   * Reuses WeatherService (Open-Meteo Free, marked NON_COMMERCIAL — Dev only).
   * Single-flight mutex (`weatherBusy`), per-match failure isolation, polite spacing.
   */
  async runWeatherForecastRefreshJob(trigger: string) {
    if (this.paused || this.weatherBusy) return { skipped: true, reason: this.paused ? 'PAUSED' : 'BUSY' };
    this.weatherBusy = true;
    const t0 = Date.now();
    this.lastWeatherRunAt = new Date();
    this.nextWeatherRunAt = new Date(Date.now() + this.weatherIntervalMs);
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'open_meteo_free' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'WEATHER_FORECAST_REFRESH',
          targetQuery: `${trigger}:batch=${this.weatherBatchSize}`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;

      const todayUtc = new Date();
      todayUtc.setUTCHours(0, 0, 0, 0);
      const horizonUtc = new Date(todayUtc.getTime() + 16 * 24 * 60 * 60 * 1000);

      const candidates = await this.prisma.match.findMany({
        where: {
          lifecycleStatus: 'SCHEDULED',
          matchDate: { gte: todayUtc, lte: horizonUtc },
          venue: {
            latitude: { not: null },
            longitude: { not: null },
            coordinateVerified: true,
          },
        },
        select: { id: true },
        orderBy: [{ matchDate: 'asc' }, { id: 'asc' }],
        take: this.weatherBatchSize,
      });

      let synced = 0;
      let skipped = 0;
      let failed = 0;
      const errors: Array<{ matchId: number; reason: string }> = [];

      for (const c of candidates) {
        try {
          const r = await this.weatherService.syncMatchWeather(c.id, true);
          if (r.synced) synced += 1;
          else {
            skipped += 1;
            if (r.reason) errors.push({ matchId: c.id, reason: String(r.reason) });
          }
          await new Promise((res) => setTimeout(res, 250));
        } catch (err) {
          failed += 1;
          errors.push({ matchId: c.id, reason: err instanceof Error ? err.message : 'WEATHER_SYNC_ERR' });
        }
      }

      const summary = {
        checked: candidates.length,
        synced,
        skipped,
        failed,
        errors: errors.slice(0, 10),
        commercialPermission: 'NON_COMMERCIAL',
      };
      this.lastWeatherSummary = summary;

      const ok = synced > 0 || candidates.length === 0 || failed < candidates.length;
      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: ok ? 'COMPLETED' : 'FAILED',
          recordsCollected: candidates.length,
          recordsValidated: synced,
          duplicatesPrevented: skipped,
          errorMessage: failed > 0 ? `${failed} match forecast(s) failed` : null,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      if (ok && src && synced > 0) {
        await this.prisma.ciSource.update({
          where: { id: src.id },
          data: { lastSuccessAt: new Date(), lastErrorMessage: null },
        });
      }
      this.logger.log(
        `Automated WEATHER_FORECAST_REFRESH ${ok ? 'COMPLETED' : 'FAILED'}: checked=${candidates.length}, synced=${synced}, skipped=${skipped}, failed=${failed}, duration=${Date.now() - t0}ms`,
      );
      return summary;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WEATHER_JOB_ERROR';
      this.lastError = msg;
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
      return { checked: 0, synced: 0, skipped: 0, failed: 1, error: msg };
    } finally {
      this.weatherBusy = false;
    }
  }

  /**
   * Commercially-permitted independent historical weather adapter (NASA POWER / MERRA-2/GEOS, Public Domain).
   * Single-flight mutex (`nasaPowerBusy`), persistent CiResearchJob ledger, polite spacing, hard timeout.
   */
  async runNasaPowerBackfillJob(trigger: string, limit = 15) {
    if (this.paused || this.nasaPowerBusy) return { skipped: true, reason: this.paused ? 'PAUSED' : 'BUSY' };
    this.nasaPowerBusy = true;
    const t0 = Date.now();
    this.lastNasaPowerRunAt = new Date();
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'nasa_power_api' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'NASA_POWER_WEATHER',
          targetQuery: `${trigger}:limit=${limit}`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;

      const repoRoot = path.resolve(process.cwd(), '..');
      const scriptPath = path.join(repoRoot, 'data-pipeline', 'intelligence', 'nasa_power_weather_adapter.py');
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        const child = spawn('python', [scriptPath, '--limit', String(limit), '--delay', '0.5'], {
          cwd: repoRoot,
          env: process.env,
        });
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGTERM');
        }, 90_000);
        child.stdout.on('data', (c) => (stdout += c.toString()));
        child.stderr.on('data', (c) => (stderr += c.toString()));
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ code, stdout, stderr, timedOut });
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          resolve({ code: -1, stdout, stderr: err.message, timedOut: false });
        });
      });

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(result.stdout.trim());
      } catch {
        parsed = { rawTail: result.stdout.slice(-400) };
      }
      const inserted = Number(parsed['inserted'] ?? 0);
      const selected = Number(parsed['selected'] ?? 0);
      const skipped = Number(parsed['skipped_existing'] ?? 0);
      const failed = Number(parsed['failed'] ?? 0);
      const ok = !result.timedOut && result.code === 0;

      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: ok ? 'COMPLETED' : 'FAILED',
          recordsCollected: selected,
          recordsValidated: inserted,
          duplicatesPrevented: skipped,
          errorMessage: ok ? (failed > 0 ? `${failed} NASA POWER request(s) failed` : null) : result.timedOut ? 'TIMEOUT' : result.stderr.slice(-300) || `EXIT_${result.code}`,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      if (ok && src && inserted > 0) {
        await this.prisma.ciSource.update({
          where: { id: src.id },
          data: { lastSuccessAt: new Date(), lastErrorMessage: null },
        });
      }
      return { ok, ...parsed };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'NASA_POWER_ERR';
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
      return { ok: false, error: msg };
    } finally {
      this.nasaPowerBusy = false;
    }
  }

  /**
   * Autonomous Priority Dispatcher: upgrades the research-priority queue from advisory-only
   * to an actual dispatcher that picks the highest-priority eligible non-blocked, non-busy gap.
   */
  async dispatchPriorityJob(trigger = 'PRIORITY_DISPATCHER') {
    if (this.paused) {
      const d = { dispatched: false, reason: 'SCHEDULER_PAUSED', at: new Date().toISOString() };
      this.lastDispatchDecision = d;
      return d;
    }
    const pq = await this.matchCollector.getResearchPriorityQueue();
    const queue = Array.isArray(pq?.queue) ? pq.queue : [];
    const sorted = [...queue].sort((a, b) => Number(b.priorityScore ?? 0) - Number(a.priorityScore ?? 0));

    for (const item of sorted) {
      if (item.status === 'BLOCKED' || !item.retryEligible || Number(item.gapCount ?? 0) <= 0) continue;
      if (item.entityType === 'PLAYER' && !this.researchBusy) {
        const d = { dispatched: true, selectedEntityType: 'PLAYER_EXACT_ID_PIPELINE', priorityScore: item.priorityScore, gapCount: item.gapCount, trigger, at: new Date().toISOString() };
        this.lastDispatchDecision = d;
        void this.runExactIdPlayerPipelineJob(`${trigger}:PLAYER_EXACT_ID`);
        return d;
      }
      if (item.entityType === 'WEATHER_FORECAST' && !this.weatherBusy) {
        const d = { dispatched: true, selectedEntityType: 'WEATHER_FORECAST', priorityScore: item.priorityScore, gapCount: item.gapCount, trigger, at: new Date().toISOString() };
        this.lastDispatchDecision = d;
        const summary = await this.runWeatherForecastRefreshJob(`${trigger}:WEATHER`);
        return { ...d, summary };
      }
      if ((item.entityType === 'VENUE' || item.entityType === 'TEAM') && !this.wikidataBusy) {
        const d = { dispatched: true, selectedEntityType: item.entityType, priorityScore: item.priorityScore, gapCount: item.gapCount, trigger, at: new Date().toISOString() };
        this.lastDispatchDecision = d;
        void this.runWikidataEnrichJob(`${trigger}:${item.entityType}`);
        return d;
      }
      if (item.entityType === 'MATCH_SCORECARD' && !this.workerBusy) {
        const d = { dispatched: true, selectedEntityType: 'MATCH_SCORECARD', priorityScore: item.priorityScore, gapCount: item.gapCount, trigger, at: new Date().toISOString() };
        this.lastDispatchDecision = d;
        void this.runMatchJob(`${trigger}:MATCH_SCORECARD`);
        return d;
      }
    }

    // Fallback: advance NASA POWER historical weather backfill if idle
    if (!this.nasaPowerBusy) {
      const d = { dispatched: true, selectedEntityType: 'NASA_POWER_WEATHER', reason: 'HISTORICAL_WEATHER_FALLBACK', trigger, at: new Date().toISOString() };
      this.lastDispatchDecision = d;
      const summary = await this.runNasaPowerBackfillJob(`${trigger}:NASA_POWER`, 10);
      return { ...d, summary };
    }

    const d = { dispatched: false, reason: 'NO_ELIGIBLE_IDLE_JOB', at: new Date().toISOString() };
    this.lastDispatchDecision = d;
    return d;
  }

  /**
   * Persistent Exact-ID Player Enrichment Pipeline (reuses existing `researchBusy` mutex & `CiResearchJob` ledger):
   * 1. Runs `wikidata_cricinfo_player_enrichment.py` (--limit 250 --batch-size 250 --delay 65) — exact Cricsheet cricinfo -> Wikidata P2697.
   * 2. Runs `wikipedia_reharvest_from_wikidata_titles.py` (--limit 200 --batch-size 20 --delay 2.2) — exact verified Wikipedia title Infobox harvest.
   * Strictly polite, checkpointed, idempotent, zero P27 country pollution, and player-unit metrics (`validated <= collected`).
   */
  async runExactIdPlayerPipelineJob(trigger: string) {
    if (this.paused || this.researchBusy) return { skipped: true, reason: this.paused ? 'PAUSED' : 'BUSY' };
    this.researchBusy = true;
    const t0 = Date.now();
    this.lastPlayerResearchRunAt = new Date();
    this.nextPlayerResearchRunAt = new Date(Date.now() + this.playerResearchIntervalMs);
    let jobId: number | null = null;
    try {
      const src = await this.prisma.ciSource.findUnique({ where: { code: 'wikidata_entity_api' } });
      const job = await this.prisma.ciResearchJob.create({
        data: {
          sourceId: src?.id ?? null,
          jobType: 'PLAYER_EXACT_ID_PIPELINE',
          targetQuery: `${trigger}:wd=250:wiki=200`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;

      const repoRoot = path.resolve(process.cwd(), '..');
      const runPy = (scriptName: string, args: string[], timeoutMs: number) =>
        new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
          let stdout = '';
          let stderr = '';
          let timedOut = false;
          const child = spawn('python', [path.join(repoRoot, 'data-pipeline', 'intelligence', scriptName), ...args], {
            cwd: repoRoot,
            env: process.env,
          });
          const timer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
          }, timeoutMs);
          child.stdout.on('data', (c) => (stdout += c.toString()));
          child.stderr.on('data', (c) => (stderr += c.toString()));
          child.on('close', (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr, timedOut });
          });
          child.on('error', (err) => {
            clearTimeout(timer);
            resolve({ code: -1, stdout, stderr: err.message, timedOut: false });
          });
        });

      const wdRes = await runPy('wikidata_cricinfo_player_enrichment.py', ['--limit', '250', '--batch-size', '250', '--delay', '65'], 120_000);
      const wikiRes = await runPy('wikipedia_reharvest_from_wikidata_titles.py', ['--limit', '200', '--batch-size', '20', '--delay', '2.2'], 180_000);

      let wdJson: Record<string, unknown> = {};
      let wikiJson: Record<string, unknown> = {};
      try { const m = wdRes.stdout.match(/\{[\s\S]*\}$/); if (m) wdJson = JSON.parse(m[0]); } catch { /* noop */ }
      try { const m = wikiRes.stdout.match(/\{[\s\S]*\}$/); if (m) wikiJson = JSON.parse(m[0]); } catch { /* noop */ }

      const wdSel = Number(wdJson['players_selected'] ?? 0);
      const wdMatch = Number(wdJson['wikidata_matched'] ?? 0);
      const wikiSel = Number(wikiJson['selected'] ?? 0);
      const wikiMatch = Number(wikiJson['matched'] ?? 0);
      const ok = !wdRes.timedOut && !wikiRes.timedOut && wdRes.code === 0 && wikiRes.code === 0;

      const summary = {
        wd: { selected: wdSel, matched: wdMatch, facts: Number(wdJson['facts_upserted'] ?? 0) },
        wiki: { selected: wikiSel, matched: wikiMatch, facts: Number(wikiJson['facts_upserted'] ?? 0), rateLimited: Boolean(wikiJson['rate_limit_stopped']) },
      };
      this.lastPlayerResearchSummary = summary;

      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: ok ? 'COMPLETED' : 'FAILED',
          recordsCollected: wdSel + wikiSel,
          recordsValidated: wdMatch + wikiMatch,
          duplicatesPrevented: Math.max(0, (wdSel - wdMatch) + (wikiSel - wikiMatch)),
          targetQuery: `${trigger}:wd_facts=${summary.wd.facts}:wiki_facts=${summary.wiki.facts}`,
          errorMessage: ok ? null : `wd=${wdRes.code}/wiki=${wikiRes.code}`,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      return { ok, ...summary };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'EXACT_ID_PIPELINE_ERR';
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
      return { ok: false, error: msg };
    } finally {
      this.researchBusy = false;
    }
  }

  /**
   * Task 1.3: Watermark-driven incremental player performance recomputation.
   * Only scans matches/deliveries strictly newer than ci_player_performance_watermarks.
   */
  async runIncrementalPerformanceRefreshJob(trigger = 'SCHEDULED_PERF_REFRESH'): Promise<Record<string, unknown>> {
    if (this.paused) {
      return { ok: false, skipped: true, reason: 'paused' };
    }
    const t0 = Date.now();
    const repoRoot = path.resolve(process.cwd(), '..');
    const scriptPath = path.join(repoRoot, 'data-pipeline', 'scripts', 'task01_3_incremental_refresh.py');
    let jobId: number | null = null;
    try {
      const job = await this.prisma.ciResearchJob.create({
        data: {
          jobType: 'PLAYER_PERFORMANCE_INCREMENTAL',
          targetQuery: `${trigger}:watermark`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;

      const res = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
        let stdout = '';
        let stderr = '';
        const child = spawn('python', [scriptPath], { cwd: repoRoot, env: process.env });
        const timer = setTimeout(() => child.kill('SIGTERM'), 180_000);
        child.stdout.on('data', (c) => (stdout += c.toString()));
        child.stderr.on('data', (c) => (stderr += c.toString()));
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ code, stdout, stderr });
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          resolve({ code: -1, stdout, stderr: err.message });
        });
      });

      let parsed: Record<string, unknown> = {};
      try {
        const m = res.stdout.match(/\{[\s\S]*\}$/);
        if (m) parsed = JSON.parse(m[0]);
      } catch {
        // noop
      }
      const ok = res.code === 0;
      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: ok ? 'COMPLETED' : 'FAILED',
          recordsCollected: Number(parsed['affected_players'] ?? 0),
          recordsValidated: Number(parsed['rows_upserted'] ?? 0),
          errorMessage: ok ? null : (res.stderr.slice(0, 300) || `exit=${res.code}`),
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      return { ok, ...parsed };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PERF_REFRESH_ERR';
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
      return { ok: false, error: msg };
    }
  }

  /**
   * Task 1.7: Resumable incremental Wikidata wbgetentities CC0 1.0 harvest.
   * Automatically skips already-harvested QIDs and uses adaptive HTTP 429 backoff.
   */
  async runWikidataWbgetentitiesJob(trigger = 'SCHEDULED_WBGETENTITIES'): Promise<Record<string, unknown>> {
    if (this.paused) {
      return { ok: false, skipped: true, reason: 'paused' };
    }
    const t0 = Date.now();
    const repoRoot = path.resolve(process.cwd(), '..');
    const scriptPath = path.join(repoRoot, 'data-pipeline', 'scripts', 'task01_7_wbgetentities_resume.py');
    let jobId: number | null = null;
    try {
      const job = await this.prisma.ciResearchJob.create({
        data: {
          jobType: 'WIKIDATA_WBGETENTITIES',
          targetQuery: `${trigger}:incremental`,
          status: 'RUNNING',
          startedAt: new Date(),
        },
      });
      jobId = job.id;
      const res = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
        let stdout = '';
        let stderr = '';
        const child = spawn('python', ['-u', scriptPath], { cwd: repoRoot, env: process.env });
        const timer = setTimeout(() => child.kill('SIGTERM'), 600_000);
        child.stdout.on('data', (c) => (stdout += c.toString()));
        child.stderr.on('data', (c) => (stderr += c.toString()));
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ code, stdout, stderr });
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          resolve({ code: -1, stdout, stderr: err.message });
        });
      });
      await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: res.code === 0 ? 'COMPLETED' : 'FAILED',
          errorMessage: res.code === 0 ? null : (res.stderr.slice(0, 300) || `exit=${res.code}`),
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      return { ok: res.code === 0, exitCode: res.code };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WBGETENTITIES_ERR';
      if (jobId) {
        await this.prisma.ciResearchJob.update({
          where: { id: jobId },
          data: { status: 'FAILED', errorMessage: msg, durationMs: Date.now() - t0, finishedAt: new Date() },
        });
      }
      return { ok: false, error: msg };
    }
  }
}
