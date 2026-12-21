import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { AiProviderService } from '../ai-intelligence/ai-provider.service';
import { IntelligenceSchedulerService } from './intelligence-scheduler.service';
import { PlayerIntelligenceService } from './player-intelligence.service';
import { PromotionService } from './promotion.service';
import { ResearchJobsService } from './research-jobs.service';
import { SourceRegistryService } from './source-registry.service';
import { ValidationDedupService } from './validation-dedup.service';

@Controller('cricket-intelligence')
export class CricketIntelligenceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiProvider: AiProviderService,
    private readonly sources: SourceRegistryService,
    private readonly jobs: ResearchJobsService,
    private readonly validation: ValidationDedupService,
    private readonly promotion: PromotionService,
    private readonly scheduler: IntelligenceSchedulerService,
    private readonly players: PlayerIntelligenceService,
  ) {}

  @Get('overview')
  async getOverview() {
    const [
      totalSources,
      activeSources,
      totalJobs,
      completedJobs,
      failedJobs,
      totalRecords,
      validatedRecords,
      conflictedRecords,
      rejectedRecords,
      openConflicts,
      recentJob,
      aiStatus,
    ] = await Promise.all([
      this.prisma.ciSource.count(),
      this.prisma.ciSource.count({ where: { enabled: true } }),
      this.prisma.ciResearchJob.count(),
      this.prisma.ciResearchJob.count({ where: { status: 'COMPLETED' } }),
      this.prisma.ciResearchJob.count({ where: { status: 'FAILED' } }),
      this.prisma.ciExtractedRecord.count(),
      this.prisma.ciExtractedRecord.count({ where: { validationStatus: { in: ['VALIDATED', 'VERIFIED'] } } }),
      this.prisma.ciExtractedRecord.count({ where: { validationStatus: 'CONFLICTED' } }),
      this.prisma.ciExtractedRecord.count({ where: { validationStatus: 'REJECTED' } }),
      this.prisma.ciConflictRecord.count({ where: { resolutionStatus: 'OPEN' } }),
      this.prisma.ciResearchJob.findFirst({ where: { status: 'COMPLETED' }, orderBy: { finishedAt: 'desc' } }),
      this.aiProvider.getStatus(),
    ]);

    return {
      sources: { total: totalSources, active: activeSources },
      jobs: { total: totalJobs, completed: completedJobs, failed: failedJobs, paused: this.scheduler.isPaused() },
      automation: this.scheduler.getAutomationStatus(),
      records: {
        total: totalRecords,
        validated: validatedRecords,
        conflicted: conflictedRecords,
        rejected: rejectedRecords,
        duplicatesPrevented: recentJob?.duplicatesPrevented ?? 0,
      },
      openConflicts,
      lastSuccessfulCollection: recentJob?.finishedAt ?? null,
      aiProviderReused: { mode: aiStatus.mode, geminiConfigured: aiStatus.geminiConfigured, model: aiStatus.geminiModel },
      protectedChampions: {
        preMatch: 'v18.0-elo-player-ml (UNCHANGED)',
        liveT20: 'live-t20-chase-v1 (UNCHANGED)',
      },
    };
  }

  @Get('sources')
  listSources() {
    return this.sources.listSources();
  }

  @Post('sources/:id/toggle')
  toggleSource(@Param('id', ParseIntPipe) id: number, @Body() body: { enabled: boolean }) {
    return this.sources.toggleSource(id, Boolean(body?.enabled));
  }

  @Get('jobs')
  listJobs(@Query('limit') limit?: string) {
    return this.jobs.listJobs(limit ? Number(limit) : 25);
  }

  @Get('automation/status')
  getAutomationStatus() {
    return this.scheduler.getAutomationStatus();
  }

  @Post('jobs/run-local-sync')
  async runLocalSync() {
    await this.scheduler.runCycle('MANUAL_CYCLE');
    return { status: 'COMPLETED', automation: this.scheduler.getAutomationStatus() };
  }

  @Post('jobs/pause')
  pauseJobs(@Body() body: { paused: boolean }) {
    this.jobs.setPaused(Boolean(body?.paused));
    return this.scheduler.setPaused(Boolean(body?.paused));
  }

  @Get('records')
  listRecords(
    @Query('status') status?: string,
    @Query('entityType') entityType?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.validation.listRecords({
      status,
      entityType,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
  }

  @Get('conflicts')
  listConflicts(@Query('status') status?: string) {
    return this.validation.listConflicts(status || 'OPEN');
  }

  @Get('promotion/batches')
  listBatches() {
    return this.promotion.listBatches();
  }

  @Post('promotion/dry-run')
  runPromotionDryRun() {
    return this.promotion.createDryRunBatch();
  }

  // --- Player Intelligence Data Layer ---
  @Get('players/overview')
  getPlayerOverview() {
    return this.players.getOverview();
  }

  @Get('players/search')
  searchPlayers(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.players.searchPlayers(q || '', limit ? Number(limit) : 20);
  }

  @Get('players/:id/dossier')
  getPlayerDossier(@Param('id', ParseIntPipe) id: number, @Query('format') format?: string) {
    return this.players.getPlayerDossier(id, format);
  }

  @Get('players/matchup')
  getBatterVsBowler(
    @Query('batterId', ParseIntPipe) batterId: number,
    @Query('bowlerId', ParseIntPipe) bowlerId: number,
    @Query('format') format?: string,
  ) {
    return this.players.getBatterVsBowlerMatchup(batterId, bowlerId, format);
  }

  @Get('players/matchup-leaders')
  getMatchupLeaders(
    @Query('format') format?: string,
    @Query('minBalls') minBalls?: string,
    @Query('limit') limit?: string,
    @Query('phase') phase?: string,
  ) {
    return this.players.getMatchupLeaders(
      format || 'T20',
      minBalls ? Number(minBalls) : 24,
      limit ? Number(limit) : 25,
      phase || 'ALL',
    );
  }

  @Get('players/research-monitor')
  getResearchMonitor() {
    return this.players.getMultiSourceMonitor();
  }

  @Get('players/reconcile-matchups')
  reconcileMatchups() {
    return this.players.reconcileMatchups();
  }

  @Get('players/experiment-status')
  getExperimentStatus() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const readJson = (name: string) => {
      const p = path.join(repoRoot, 'data', 'reports', name);
      if (!fs.existsSync(p)) return null;
      try {
        return JSON.parse(fs.readFileSync(p, 'utf-8'));
      } catch {
        return null;
      }
    };
    const t27 = readJson('task27_retrain_results.json');
    const t26 = readJson('task26_context_experiment.json');
    const t25 = readJson('task25_validation_results.json');
    const t24 = readJson('task24_experiment_results.json');
    return {
      status: t27 || t26 || t25 || t24 ? 'AVAILABLE' : 'NOT_RUN_YET',
      report: t26 || t25 || t24,
      task27: t27,
      task26: t26,
      task25: t25,
      task24: t24,
    };
  }

  @Get('players/prediction-accuracy')
  getPredictionAccuracy() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const p = path.join(repoRoot, 'data', 'reports', 'task27_prediction_accuracy.json');
    if (!fs.existsSync(p)) {
      return { status: 'NOT_RUN_YET', report: null };
    }
    try {
      return { status: 'AVAILABLE', report: JSON.parse(fs.readFileSync(p, 'utf-8')) };
    } catch {
      return { status: 'READ_ERROR', report: null };
    }
  }

  @Get('players/v18-last5-audit')
  getV18Last5Audit() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const p = path.join(repoRoot, 'data', 'reports', 'task29_v18_last5_audit.json');
    if (!fs.existsSync(p)) {
      return { status: 'NOT_RUN_YET', report: null };
    }
    try {
      return { status: 'AVAILABLE', report: JSON.parse(fs.readFileSync(p, 'utf-8')) };
    } catch {
      return { status: 'READ_ERROR', report: null };
    }
  }

  @Get('players/feature-diagnostics')
  getFeatureDiagnostics(@Query('matchId') matchId?: string) {
    return this.players.getFeatureDiagnostics(matchId ? Number(matchId) : undefined);
  }

  @Get('players/shadow-prediction')
  getShadowPrediction(@Query('matchId') matchId?: string) {
    return this.players.getShadowPrediction(matchId ? Number(matchId) : undefined);
  }

  @Get('players/compare')
  comparePlayers(
    @Query('p1', ParseIntPipe) p1: number,
    @Query('p2', ParseIntPipe) p2: number,
    @Query('mode') mode?: 'batter' | 'bowler',
    @Query('format') format?: string,
  ) {
    return this.players.comparePlayers(p1, p2, mode === 'bowler' ? 'bowler' : 'batter', format);
  }

  @Post('players/enrich-derived')
  runDerivedPlayerEnrichment(@Body() body?: { limit?: number }) {
    return this.players.runIncrementalDerivedEnrichment(body?.limit ? Number(body.limit) : 50);
  }

  @Post('players/sync-matchups')
  syncTopMatchups(@Body() body?: { limitPerFormat?: number }) {
    return this.players.syncTopMatchups(body?.limitPerFormat ? Number(body.limitPerFormat) : 100);
  }
}
