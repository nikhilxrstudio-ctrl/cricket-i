import { Controller, Get, Post, Query } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';

@Controller()
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('dashboard/overview')
  getDashboardOverview() {
    return this.analyticsService.getDashboardOverview();
  }

  @Post('dashboard/overview/refresh')
  refreshDashboardOverview() {
    return this.analyticsService.refreshOverviewHeavySnapshot();
  }

  @Get('analytics/player-vs-player')
  getPlayerVsPlayer(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('teamId') teamId?: string,
    @Query('inningsNumber') inningsNumber?: string,
    @Query('seasonId') seasonId?: string,
    @Query('venueId') venueId?: string,
  ) {
    return this.analyticsService.getPlayerVsPlayer(
      Number(batterId),
      Number(bowlerId),
      format,
      competitionId ? Number(competitionId) : undefined,
      startDate,
      endDate,
      teamId ? Number(teamId) : undefined,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
      seasonId ? Number(seasonId) : undefined,
      venueId ? Number(venueId) : undefined,
    );
  }

  @Get('analytics/player-vs-player/summary')
  async getPlayerVsPlayerSummary(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const res = await this.analyticsService.getPlayerVsPlayer(Number(batterId), Number(bowlerId), format, undefined, startDate, endDate);
    return { batter: res.batter, bowler: res.bowler, hasEncounters: res.hasEncounters, sampleSize: res.sampleSize, summary: res.summary };
  }

  @Get('analytics/player-vs-player/history')
  async getPlayerVsPlayerHistory(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const res = await this.analyticsService.getPlayerVsPlayer(Number(batterId), Number(bowlerId), format, undefined, startDate, endDate);
    const p = Math.max(1, page ? Number(page) : 1);
    const l = Math.min(100, Math.max(1, limit ? Number(limit) : 20));
    const all = res.matchByMatch || [];
    return {
      batter: res.batter,
      bowler: res.bowler,
      hasEncounters: res.hasEncounters,
      data: all.slice((p - 1) * l, p * l),
      meta: { total: all.length, page: p, limit: l, totalPages: Math.max(1, Math.ceil(all.length / l)) },
    };
  }

  @Get('analytics/player-vs-player/by-format')
  async getPlayerVsPlayerByFormat(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
  ) {
    const res = await this.analyticsService.getPlayerVsPlayer(Number(batterId), Number(bowlerId));
    return { batter: res.batter, bowler: res.bowler, hasEncounters: res.hasEncounters, byFormat: res.byFormat };
  }

  @Get('analytics/player-vs-player/by-phase')
  async getPlayerVsPlayerByPhase(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
  ) {
    const res = await this.analyticsService.getPlayerVsPlayer(Number(batterId), Number(bowlerId), format);
    return { batter: res.batter, bowler: res.bowler, hasEncounters: res.hasEncounters, phases: res.phases };
  }

  @Get('analytics/player-vs-player/by-over')
  async getPlayerVsPlayerByOver(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
  ) {
    const res = await this.analyticsService.getPlayerVsPlayer(Number(batterId), Number(bowlerId), format);
    return { batter: res.batter, bowler: res.bowler, hasEncounters: res.hasEncounters, byOver: res.byOver };
  }

  @Get('analytics/player-vs-player/compare')
  comparePlayerVsPlayer(
    @Query('batterId') batterId?: string,
    @Query('bowlerIds') bowlerIds?: string,
    @Query('bowlerId') bowlerId?: string,
    @Query('batterIds') batterIds?: string,
    @Query('format') format?: string,
  ) {
    const parseIds = (raw?: string) => (raw ? raw.split(',').map((s) => Number(s.trim())).filter(Boolean) : undefined);
    return this.analyticsService.comparePlayerVsPlayer({
      batterId: batterId ? Number(batterId) : undefined,
      bowlerIds: parseIds(bowlerIds),
      bowlerId: bowlerId ? Number(bowlerId) : undefined,
      batterIds: parseIds(batterIds),
      format,
    });
  }

  @Get('analytics/player-vs-player/rankings')
  getPlayerVsPlayerRankings(
    @Query('batterId') batterId?: string,
    @Query('bowlerId') bowlerId?: string,
    @Query('format') format?: string,
    @Query('minBalls') minBalls?: string,
    @Query('metric') metric?: string,
    @Query('limit') limit?: string,
  ) {
    return this.analyticsService.getPlayerVsPlayerRankings({
      batterId: batterId ? Number(batterId) : undefined,
      bowlerId: bowlerId ? Number(bowlerId) : undefined,
      format,
      minBalls: minBalls ? Number(minBalls) : 12,
      metric,
      limit: limit ? Number(limit) : 15,
    });
  }

  @Get('analytics/player-vs-player/matches')
  getPlayerVsPlayerMatches(
    @Query('batterId') batterId: string,
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('teamId') teamId?: string,
    @Query('inningsNumber') inningsNumber?: string,
  ) {
    return this.analyticsService.getPlayerVsPlayerMatches(
      Number(batterId),
      Number(bowlerId),
      format,
      competitionId ? Number(competitionId) : undefined,
      startDate,
      endDate,
      teamId ? Number(teamId) : undefined,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
    );
  }

  @Get('analytics/over-by-over')
  getOverByOver(
    @Query('matchId') matchId: string,
    @Query('inningsNumber') inningsNumber?: string,
    @Query('batterId') batterId?: string,
    @Query('bowlerId') bowlerId?: string,
    @Query('teamId') teamId?: string,
  ) {
    return this.analyticsService.getOverByOver(
      Number(matchId),
      inningsNumber ? Number(inningsNumber) : 1,
      batterId ? Number(batterId) : undefined,
      bowlerId ? Number(bowlerId) : undefined,
      teamId ? Number(teamId) : undefined,
    );
  }

  @Get('analytics/player-vs-team')
  getPlayerVsTeam(
    @Query('playerId') playerId: string,
    @Query('format') format?: string,
  ) {
    return this.analyticsService.getPlayerVsTeam(Number(playerId), format);
  }

  @Get('analytics/bowling')
  getBowlingAnalytics(
    @Query('bowlerId') bowlerId: string,
    @Query('format') format?: string,
  ) {
    return this.analyticsService.getBowlingAnalytics(Number(bowlerId), format);
  }
}
