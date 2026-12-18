import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { VenueFilterParams, VenuesService } from './venues.service';

@Controller('venues')
export class VenuesController {
  constructor(private readonly venuesService: VenuesService) {}

  private extractFilters(query: Record<string, string | undefined>): VenueFilterParams {
    return {
      format: query.format,
      competitionId: query.competitionId ? Number(query.competitionId) : undefined,
      seasonId: query.seasonId ? Number(query.seasonId) : undefined,
      teamId: query.teamId ? Number(query.teamId) : undefined,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
    };
  }

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('format') format?: string,
    @Query('country') country?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.venuesService.findAll({
      search,
      format,
      country,
      sort,
      page: page ? Number(page) : 1,
      limit: limit ? Math.min(Number(limit), 100) : 25,
    });
  }

  // Static route MUST precede :id
  @Get('rankings')
  getRankings(
    @Query('format') format?: string,
    @Query('metric') metric?: string,
    @Query('minMatches') minMatches?: string,
    @Query('limit') limit?: string,
  ) {
    return this.venuesService.getRankings({
      format,
      metric,
      minMatches: minMatches ? Number(minMatches) : 5,
      limit: limit ? Number(limit) : 15,
    });
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.venuesService.findOne(id);
  }

  @Get(':id/statistics')
  getStatistics(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('seasonId') seasonId?: string,
    @Query('teamId') teamId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.venuesService.getStatistics(id, this.extractFilters({ format, competitionId, seasonId, teamId, dateFrom, dateTo }));
  }

  @Get(':id/analytics')
  getAnalytics(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
  ) {
    return this.venuesService.getStatistics(id, { format });
  }

  @Get(':id/batting')
  getBattingAnalytics(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('seasonId') seasonId?: string,
    @Query('teamId') teamId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.venuesService.getBattingAnalytics(id, this.extractFilters({ format, competitionId, seasonId, teamId, dateFrom, dateTo }));
  }

  @Get(':id/bowling')
  getBowlingAnalytics(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('seasonId') seasonId?: string,
    @Query('teamId') teamId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.venuesService.getBowlingAnalytics(id, this.extractFilters({ format, competitionId, seasonId, teamId, dateFrom, dateTo }));
  }

  @Get(':id/matches')
  getMatches(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('seasonId') seasonId?: string,
    @Query('teamId') teamId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.venuesService.getVenueMatches(
      id,
      this.extractFilters({ format, competitionId, seasonId, teamId, dateFrom, dateTo }),
      page ? Number(page) : 1,
      limit ? Number(limit) : 20,
    );
  }

  @Get(':id/innings')
  getInnings(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.venuesService.getVenueInnings(
      id,
      { format },
      page ? Number(page) : 1,
      limit ? Number(limit) : 30,
    );
  }

  @Get(':id/team-performance')
  getTeamPerformance(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('seasonId') seasonId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.venuesService.getTeamPerformance(id, this.extractFilters({ format, competitionId, seasonId, dateFrom, dateTo }));
  }

  @Get(':id/head-to-head')
  getHeadToHead(
    @Param('id', ParseIntPipe) id: number,
    @Query('team1Id') team1Id: string,
    @Query('team2Id') team2Id: string,
    @Query('format') format?: string,
  ) {
    return this.venuesService.getVenueHeadToHead(id, Number(team1Id), Number(team2Id), { format });
  }

  @Get(':id/trends')
  getTrends(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('seasonId') seasonId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.venuesService.getTrends(id, this.extractFilters({ format, competitionId, seasonId, teamId: undefined, dateFrom, dateTo }));
  }

  @Get(':id/weather')
  getWeather(@Param('id', ParseIntPipe) id: number) {
    return this.venuesService.getWeather(id);
  }
}
