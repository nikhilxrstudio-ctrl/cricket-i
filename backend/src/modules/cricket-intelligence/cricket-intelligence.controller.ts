import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { AiProviderService } from '../ai-intelligence/ai-provider.service';
import { IntelligenceSchedulerService } from './intelligence-scheduler.service';
import { MatchLifecycleCollectorService } from './match-lifecycle-collector.service';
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
    private readonly matchCollector: MatchLifecycleCollectorService,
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

  @Post('jobs/run-wikidata-enrich')
  async runWikidataEnrichManual() {
    await this.scheduler.runWikidataEnrichJob('MANUAL_DIAGNOSTIC');
    return { status: 'COMPLETED', trigger: 'MANUAL_DIAGNOSTIC', automation: this.scheduler.getAutomationStatus() };
  }

  @Post('jobs/run-weather-refresh')
  async runWeatherRefreshManual() {
    const summary = await this.scheduler.runWeatherForecastRefreshJob('MANUAL_DIAGNOSTIC');
    return { status: 'COMPLETED', trigger: 'MANUAL_DIAGNOSTIC', summary, automation: this.scheduler.getAutomationStatus() };
  }

  @Post('jobs/run-nasa-power')
  async runNasaPowerManual(@Query('limit') limit?: string) {
    const n = Math.min(50, Math.max(1, Number(limit || 15)));
    const summary = await this.scheduler.runNasaPowerBackfillJob('MANUAL_DIAGNOSTIC', n);
    return { status: 'COMPLETED', trigger: 'MANUAL_DIAGNOSTIC', limit: n, summary, automation: this.scheduler.getAutomationStatus() };
  }

  @Post('jobs/dispatch-priority')
  async dispatchPriorityManual() {
    const decision = await this.scheduler.dispatchPriorityJob('MANUAL_PRIORITY_DISPATCH');
    return { status: 'OK', decision, automation: this.scheduler.getAutomationStatus() };
  }

  @Post('jobs/run-performance-refresh')
  async runPerformanceRefreshManual() {
    const result = await this.scheduler.runIncrementalPerformanceRefreshJob('MANUAL_PERF_REFRESH');
    return { status: result.ok ? 'COMPLETED' : 'FAILED', result };
  }

  @Get('upcoming-matches')
  getUpcomingMatchesIntelligence(@Query('limit') limit?: string) {
    return this.matchCollector.getUpcomingMatchesIntelligence(limit ? Number(limit) : 20);
  }

  @Get('upcoming-matches/:matchId')
  getUpcomingMatchIntelligence(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.matchCollector.getUpcomingMatchesIntelligence(1, matchId);
  }

  @Get('data-health')
  getDataHealthSummary() {
    return this.matchCollector.getDataHealthSummary();
  }

  @Get('research-priority')
  getResearchPriorityQueue() {
    return this.matchCollector.getResearchPriorityQueue();
  }

  @Get('research-performance')
  getResearchPerformanceLedger() {
    return this.matchCollector.getResearchPerformanceLedger();
  }

  @Get('prediction-performance')
  getPredictionPerformanceSummary() {
    return this.matchCollector.getPredictionPerformanceSummary();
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

  @Get('players/v18-vs-ensemble-300')
  getV18VsEnsemble300() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const p = path.join(repoRoot, 'data', 'reports', 'task30_v18_vs_ensemble_300_audit.json');
    if (!fs.existsSync(p)) {
      return { status: 'NOT_RUN_YET', report: null };
    }
    try {
      return { status: 'AVAILABLE', report: JSON.parse(fs.readFileSync(p, 'utf-8')) };
    } catch {
      return { status: 'READ_ERROR', report: null };
    }
  }

  @Post('players/resolve-predictions')
  resolvePredictions() {
    return this.players.autoResolvePendingPredictions();
  }

  @Get('players/registry-status')
  getRegistryStatus() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const p = path.join(repoRoot, 'data', 'reports', 'task2_names_venues_ingestion.json');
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

  @Get('coverage/geo-status')
  async getGeoCoverageStatus() {
    const [venues, teams, matches, wdVenueMaps, wdTeamMaps] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<{ total: number; coords: number; country: number; city: number }>>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL)::int AS coords,
                COUNT(*) FILTER (WHERE country IS NOT NULL AND TRIM(country) <> '')::int AS country,
                COUNT(*) FILTER (WHERE city IS NOT NULL AND TRIM(city) <> '')::int AS city
         FROM venues`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ total: number; country: number }>>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE country IS NOT NULL AND TRIM(country) <> '')::int AS country
         FROM teams`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ total: number; pom: number }>>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE player_of_match IS NOT NULL AND TRIM(player_of_match) <> '')::int AS pom
         FROM matches`,
      ),
      this.prisma.providerEntityMap.count({ where: { sourceCode: 'wikidata', entityType: 'venue' } }),
      this.prisma.providerEntityMap.count({ where: { sourceCode: 'wikidata', entityType: 'team' } }),
    ]);

    const v = venues[0] || { total: 0, coords: 0, country: 0, city: 0 };
    const t = teams[0] || { total: 0, country: 0 };
    const m = matches[0] || { total: 0, pom: 0 };

    return {
      capturedAt: new Date().toISOString(),
      venues: {
        total: v.total,
        coordsPopulated: v.coords,
        coordsMissing: v.total - v.coords,
        countryPopulated: v.country,
        countryMissing: v.total - v.country,
        cityPopulated: v.city,
        wikidataMappings: wdVenueMaps,
      },
      teams: {
        total: t.total,
        countryPopulated: t.country,
        countryMissing: t.total - t.country,
        wikidataMappings: wdTeamMaps,
      },
      matches: {
        total: m.total,
        playerOfMatchPopulated: m.pom,
        playerOfMatchMissing: m.total - m.pom,
      },
      automation: this.scheduler.getAutomationStatus(),
    };
  }

  @Get('collection/health')
  async getCollectionHealth() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const eventsPath = path.join(repoRoot, 'data', 'checkpoints', 'rate_limit_events.json');
    const lockDir = path.join(repoRoot, 'data', 'checkpoints', 'locks');
    const checkpointPath = path.join(repoRoot, 'data', 'checkpoints', 'task4_venue_wikidata_checkpoint.json');

    const [sources, jobsByStatus, latestJobs, factsCount] = await Promise.all([
      this.prisma.ciSource.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.$queryRawUnsafe<Array<{ status: string; count: number }>>(
        `SELECT status, COUNT(*)::int AS count FROM ci_research_jobs GROUP BY status ORDER BY status`,
      ),
      this.prisma.ciResearchJob.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          jobType: true,
          status: true,
          recordsCollected: true,
          recordsValidated: true,
          duplicatesPrevented: true,
          conflictsDetected: true,
          retryCount: true,
          durationMs: true,
          startedAt: true,
          finishedAt: true,
          errorMessage: true,
        },
      }),
      this.prisma.ciPlayerProfileFact.count(),
    ]);

    let rateLimitEvents: unknown[] = [];
    if (fs.existsSync(eventsPath)) {
      try {
        rateLimitEvents = JSON.parse(fs.readFileSync(eventsPath, 'utf-8'));
      } catch {
        rateLimitEvents = [];
      }
    }

    let activeLocks: string[] = [];
    if (fs.existsSync(lockDir)) {
      try {
        activeLocks = fs.readdirSync(lockDir).filter((f) => f.endsWith('.lock'));
      } catch {
        activeLocks = [];
      }
    }

    let venueCheckpoint: { processedCount: number; updatedAt: string | null } = { processedCount: 0, updatedAt: null };
    if (fs.existsSync(checkpointPath)) {
      try {
        const cp = JSON.parse(fs.readFileSync(checkpointPath, 'utf-8'));
        venueCheckpoint = {
          processedCount: Array.isArray(cp.processed_unresolved) ? cp.processed_unresolved.length : 0,
          updatedAt: cp.updated_at ?? null,
        };
      } catch {
        // ignore read error
      }
    }

    const lineageMap: Record<string, string> = {
      cricsheet: 'cricsheet_family',
      cricsheet_people_registry: 'cricsheet_family',
      cricsheet_names_registry: 'cricsheet_family',
      cricsheet_venues_registry: 'cricsheet_family',
      wikidata_entity_api: 'wikidata_family',
      wikidata_sparql: 'wikidata_family',
      wikipedia_cricket_api: 'wikipedia_family',
      bbc_sport_cricket_rss: 'bbc_rss_family',
      open_meteo_free: 'open_meteo_family',
      thesportsdb_free: 'thesportsdb_family',
      sportmonks_cricket: 'sportmonks_family',
    };

    return {
      capturedAt: new Date().toISOString(),
      sources: sources.map((s) => ({
        code: s.code,
        name: s.name,
        lineageGroup: lineageMap[s.code] ?? s.code,
        license: s.licenseName,
        commercialPermission: s.commercialPermission,
        reliabilityStatus: s.reliabilityStatus,
        enabled: s.enabled,
        rateLimitNote: s.rateLimitNote,
        lastSuccessAt: s.lastSuccessAt,
        lastErrorAt: s.lastErrorAt,
        lastErrorMessage: s.lastErrorMessage,
      })),
      jobsByStatus: Object.fromEntries(jobsByStatus.map((r) => [r.status, r.count])),
      recentJobs: latestJobs,
      playerProfileFactsTotal: factsCount,
      rateLimit: {
        eventsCount: rateLimitEvents.length,
        recentEvents: rateLimitEvents.slice(-10),
        activeLocks,
      },
      checkpoints: {
        venueWikidataUnresolved: venueCheckpoint,
      },
      automation: this.scheduler.getAutomationStatus(),
    };
  }

  // --- Task 1.3: Full-Population Player Performance Intelligence APIs ---
  @Get('performance/summary')
  async getPerformanceSummary() {
    const [bat, bowl, phase, field, splits, wm, matchups] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<{ rows: number; players: number }>>(
        `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS players FROM ci_player_career_batting`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ rows: number; players: number }>>(
        `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS players FROM ci_player_career_bowling`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ rows: number; players: number }>>(
        `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS players FROM ci_player_phase_stats`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ rows: number; players: number }>>(
        `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS players FROM ci_player_fielding_stats`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ rows: number; players: number }>>(
        `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS players FROM ci_player_splits`,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_player_performance_watermarks WHERE pipeline_key = 'player_performance_engine' LIMIT 1`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ rows: number }>>(
        `SELECT COUNT(*)::int AS rows FROM ci_batter_bowler_matchups`,
      ),
    ]);

    return {
      derivationVersion: 't13_v1',
      careerBatting: bat[0] || { rows: 0, players: 0 },
      careerBowling: bowl[0] || { rows: 0, players: 0 },
      phaseStats: phase[0] || { rows: 0, players: 0 },
      fieldingStats: field[0] || { rows: 0, players: 0 },
      splits: splits[0] || { rows: 0, players: 0 },
      batterBowlerMatchups: matchups[0] || { rows: 0 },
      watermark: wm[0] || null,
    };
  }

  @Get('performance/player/:id')
  async getPlayerPerformance(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
  ) {
    const fmt = format && format !== 'ALL' ? format.trim() : null;
    const fmtClause = fmt ? `AND format_key = $2` : '';
    const params: unknown[] = fmt ? [id, fmt] : [id];

    const [playerRows, batting, bowling, phases, fielding, splits] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT id, name, full_name, country, role, batting_style, bowling_style, date_of_birth
         FROM players WHERE id = $1 LIMIT 1`,
        id,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_player_career_batting WHERE player_id = $1 ${fmtClause} ORDER BY runs DESC`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_player_career_bowling WHERE player_id = $1 ${fmtClause} ORDER BY wickets DESC`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_player_phase_stats WHERE player_id = $1 ${fmtClause} ORDER BY format_key, role_type, phase`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_player_fielding_stats WHERE player_id = $1 ${fmtClause} ORDER BY total_dismissals DESC`,
        ...params,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_player_splits WHERE player_id = $1 ${fmtClause} ORDER BY split_type, runs DESC LIMIT 200`,
        ...params,
      ),
    ]);

    return {
      player: playerRows[0] || null,
      formatFilter: fmt || 'ALL',
      careerBatting: batting,
      careerBowling: bowling,
      phaseStats: phases,
      fieldingStats: fielding,
      splits,
      derivationVersion: 't13_v1',
    };
  }

  @Get('performance/leaderboard')
  async getPerformanceLeaderboard(
    @Query('category') category?: string,
    @Query('format') format?: string,
    @Query('limit') limit?: string,
  ) {
    const cat = (category || 'batting').toLowerCase();
    const fmt = (format || 'T20').trim();
    const n = Math.min(100, Math.max(5, Number(limit || 25)));

    if (cat === 'bowling') {
      const rows = await this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT p.id AS player_id, COALESCE(p.full_name, p.name) AS name, p.country, b.*
         FROM ci_player_career_bowling b
         JOIN players p ON p.id = b.player_id
         WHERE b.format_key = $1
         ORDER BY b.wickets DESC, b.average ASC NULLS LAST
         LIMIT $2`,
        fmt,
        n,
      );
      return { category: 'bowling', format: fmt, rows };
    }

    if (cat === 'fielding') {
      const rows = await this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT p.id AS player_id, COALESCE(p.full_name, p.name) AS name, p.country, f.*
         FROM ci_player_fielding_stats f
         JOIN players p ON p.id = f.player_id
         WHERE f.format_key = $1
         ORDER BY f.total_dismissals DESC
         LIMIT $2`,
        fmt,
        n,
      );
      return { category: 'fielding', format: fmt, rows };
    }

    const rows = await this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT p.id AS player_id, COALESCE(p.full_name, p.name) AS name, p.country, b.*
       FROM ci_player_career_batting b
       JOIN players p ON p.id = b.player_id
       WHERE b.format_key = $1
       ORDER BY b.runs DESC, b.average DESC NULLS LAST
       LIMIT $2`,
      fmt,
      n,
    );
    return { category: 'batting', format: fmt, rows };
  }

  // --- Task 1.4: 14,138-Player Priority Queue & Job Accounting API ---
  @Get('collection/queue-summary')
  async getCollectionQueueSummary() {
    const [byTier, byStatus, recentAccounting, totalCount] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<{ priority_tier: number; count: number; avg_cats: number }>>(
        `SELECT priority_tier, COUNT(*)::int AS count, ROUND(AVG(categories_present)::numeric, 2)::float AS avg_cats
         FROM ci_player_collection_queue GROUP BY priority_tier ORDER BY priority_tier`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ research_status: string; count: number }>>(
        `SELECT research_status, COUNT(*)::int AS count
         FROM ci_player_collection_queue GROUP BY research_status ORDER BY count DESC`,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM ci_collection_job_accounting ORDER BY id DESC LIMIT 15`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ total: number; researched: number }>>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE last_researched_at IS NOT NULL)::int AS researched
         FROM ci_player_collection_queue`,
      ),
    ]);

    return {
      totals: totalCount[0] || { total: 0, researched: 0 },
      byPriorityTier: byTier,
      byResearchStatus: byStatus,
      recentJobAccounting: recentAccounting,
    };
  }

  // --- Task 1.6: Recent Form & Prediction Feature Snapshot APIs ---
  @Get('performance/recent-form/:playerId')
  async getPlayerRecentForm(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('format') format?: string,
  ) {
    const fmt = format && format !== 'ALL' ? format.trim() : null;
    const rows = fmt
      ? await this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT * FROM ci_player_recent_form WHERE player_id = $1 AND format_key = $2 ORDER BY format_key, window_size`,
          playerId,
          fmt,
        )
      : await this.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT * FROM ci_player_recent_form WHERE player_id = $1 ORDER BY format_key, window_size`,
          playerId,
        );
    return { playerId, formatFilter: fmt || 'ALL', rows };
  }

  @Get('prediction-features/summary')
  async getPredictionFeaturesSummary() {
    const [tot, byFmt] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<{ total: number; with_winner: number; with_toss: number }>>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE winner_id IS NOT NULL)::int AS with_winner,
                COUNT(*) FILTER (WHERE toss_winner_id IS NOT NULL)::int AS with_toss
         FROM ci_prediction_feature_snapshots`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ format_key: string; count: number }>>(
        `SELECT format_key, COUNT(*)::int AS count FROM ci_prediction_feature_snapshots GROUP BY format_key ORDER BY count DESC`,
      ),
    ]);
    return { derivationVersion: 't16_v1', totals: tot[0] || { total: 0, with_winner: 0, with_toss: 0 }, byFormat: byFmt };
  }
}
