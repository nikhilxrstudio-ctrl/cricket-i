import { Body, Controller, Get, MessageEvent, Param, ParseIntPipe, Post, Query, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { LiveMatchesService } from './live-matches.service';

@Controller('live-matches')
export class LiveMatchesController {
  constructor(private readonly liveMatchesService: LiveMatchesService) {}

  @Get()
  getLiveMatches() {
    return this.liveMatchesService.getLiveMatches();
  }

  @Get('diagnostics')
  getDiagnostics() {
    return this.liveMatchesService.getDiagnostics();
  }

  @Sse('stream')
  streamLiveUpdates(): Observable<MessageEvent> {
    return this.liveMatchesService.getLiveStream();
  }

  @Post('sync')
  syncFromProvider() {
    return this.liveMatchesService.syncFromProvider();
  }

  @Post('notify')
  notifyExternalUpdate(@Body() body: { matchId?: number; eventKind?: string; sequenceId?: number }) {
    return this.liveMatchesService.notifyExternalUpdate(body ?? {});
  }

  @Get('active')
  getActiveOverview() {
    return this.liveMatchesService.getActiveOverview();
  }

  @Get('providers')
  getProvidersOverview() {
    return this.liveMatchesService.getProvidersOverview();
  }

  @Get('providers/usage')
  getProviderUsage() {
    return this.liveMatchesService.getProviderUsage();
  }

  @Get('providers/health')
  getProviderHealth() {
    return this.liveMatchesService.getProviderHealth();
  }

  @Post('providers/test')
  testProviderConnection() {
    return this.liveMatchesService.testProviderConnection();
  }

  @Get('discovery/status')
  getDiscoveryStatus() {
    return this.liveMatchesService.getDiscoveryStatus();
  }

  @Get('sync/status')
  getSyncStatus() {
    return this.liveMatchesService.getSyncStatus();
  }

  @Get('finalization/status')
  getFinalizationStatus() {
    return this.liveMatchesService.getFinalizationStatus();
  }

  @Get('jobs')
  getPythonJobs(@Query('limit') limit?: string) {
    return this.liveMatchesService.getPythonJobs(limit ? Number(limit) : 30);
  }

  @Post('discovery/run')
  runDiscoveryJob() {
    return this.liveMatchesService.runDiscoveryJob();
  }

  @Post('sync/run')
  runLiveSyncJob() {
    return this.liveMatchesService.runLiveSyncJob();
  }

  @Post('finalization/retry')
  retryFinalizationsJob() {
    return this.liveMatchesService.retryFinalizationsJob();
  }

  @Post('upcoming/discover')
  runUpcomingDiscoveryJob() {
    return this.liveMatchesService.runUpcomingDiscoveryJob();
  }

  @Post('cricsheet/sync-recent')
  runRecentCricsheetJob() {
    return this.liveMatchesService.runRecentCricsheetJob();
  }

  @Get(':id')
  getLiveMatchDetail(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.getLiveMatchDetail(id);
  }

  @Post(':id/refresh')
  refreshMatch(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.syncFromProvider().then((syncRes) => ({
      matchId: id,
      ...syncRes,
    }));
  }

  @Get(':id/innings')
  getInningsSummary(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.getInningsSummary(id);
  }

  @Get(':id/partnerships')
  getPartnerships(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
  ) {
    return this.liveMatchesService.getPartnerships(
      id,
      inningsNumber ? Number(inningsNumber) : undefined,
    );
  }

  @Get(':id/analytics')
  getLiveAnalytics(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
  ) {
    return this.liveMatchesService.getLiveAnalytics(
      id,
      inningsNumber ? Number(inningsNumber) : undefined,
    );
  }

  @Get(':id/prediction')
  getLivePrediction(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.getLivePrediction(id);
  }

  @Post(':id/finalize')
  finalizeMatch(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.finalizeMatch(id);
  }

  @Post(':id/retry-finalization')
  retryMatchFinalization(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.finalizeMatch(id);
  }

  @Get(':id/scorecard')
  getScorecard(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.getScorecard(id);
  }

  @Get(':id/overs')
  getOvers(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
  ) {
    return this.liveMatchesService.getOvers(
      id,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
    );
  }

  @Get(':id/deliveries')
  getDeliveries(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
    @Query('overNumber') overNumber?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.liveMatchesService.getDeliveries(
      id,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
      overNumber !== undefined ? Number(overNumber) : undefined,
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 200) : 50,
    );
  }
}
