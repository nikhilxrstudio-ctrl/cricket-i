import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { spawn } from 'child_process';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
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
  private readonly playerResearchBatchSize = Math.min(40, Math.max(5, Number(process.env.CI_PLAYER_RESEARCH_BATCH || 20)));
  private readonly enabled = (process.env.CI_AUTO_SCHEDULER_ENABLED || 'true').toLowerCase() !== 'false';

  private startupTimer: NodeJS.Timeout | null = null;
  private rssTimer: NodeJS.Timeout | null = null;
  private matchTimer: NodeJS.Timeout | null = null;
  private playerResearchTimer: NodeJS.Timeout | null = null;

  private workerBusy = false;
  private researchBusy = false;
  private paused = false;
  private lastRssRunAt: Date | null = null;
  private lastMatchRunAt: Date | null = null;
  private lastPlayerResearchRunAt: Date | null = null;
  private nextRssRunAt: Date | null = null;
  private nextMatchRunAt: Date | null = null;
  private nextPlayerResearchRunAt: Date | null = null;
  private lastPlayerResearchSummary: Record<string, unknown> | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rssConnector: RssConnectorService,
    private readonly matchCollector: MatchLifecycleCollectorService,
    private readonly playerIntel: PlayerIntelligenceService,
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
    this.logger.log(
      `Auto-scheduler initialized (staggered boot in 12s/22s/28s; RSS ${Math.round(this.rssIntervalMs / 60000)}m, Matches ${Math.round(this.matchIntervalMs / 60000)}m, PlayerResearch ${Math.round(this.playerResearchIntervalMs / 60000)}m batch=${this.playerResearchBatchSize})`,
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
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.rssTimer) clearInterval(this.rssTimer);
    if (this.matchTimer) clearInterval(this.matchTimer);
    if (this.playerResearchTimer) clearInterval(this.playerResearchTimer);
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
      rssIntervalMinutes: Math.round(this.rssIntervalMs / 60000),
      matchIntervalMinutes: Math.round(this.matchIntervalMs / 60000),
      playerResearchIntervalMinutes: Math.round(this.playerResearchIntervalMs / 60000),
      playerResearchBatchSize: this.playerResearchBatchSize,
      lastRssRunAt: this.lastRssRunAt?.toISOString() ?? null,
      lastMatchRunAt: this.lastMatchRunAt?.toISOString() ?? null,
      lastPlayerResearchRunAt: this.lastPlayerResearchRunAt?.toISOString() ?? null,
      nextRssRunAt: this.nextRssRunAt?.toISOString() ?? null,
      nextMatchRunAt: this.nextMatchRunAt?.toISOString() ?? null,
      nextPlayerResearchRunAt: this.nextPlayerResearchRunAt?.toISOString() ?? null,
      lastPlayerResearchSummary: this.lastPlayerResearchSummary,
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
            [scriptPath, '--limit', String(this.playerResearchBatchSize), '--batch-size', '20', '--delay', '2.0'],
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
          recordsValidated: Number(summary.facts_upserted ?? 0),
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
}
