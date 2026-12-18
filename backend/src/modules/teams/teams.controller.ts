import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { TeamFilterQuery, TeamsService } from './teams.service';

@Controller('teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  private parseFilters(query: Record<string, string | undefined>): TeamFilterQuery {
    return {
      format: query.format || undefined,
      seasonId: query.seasonId ? Number(query.seasonId) : undefined,
      competitionId: query.competitionId ? Number(query.competitionId) : undefined,
      opponentId: query.opponentId ? Number(query.opponentId) : undefined,
      startDate: query.startDate || undefined,
      endDate: query.endDate || undefined,
    };
  }

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.teamsService.findAll(
      search,
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 100) : 25,
    );
  }

  @Get('rankings')
  getRankings(
    @Query('category') category?: 'wins' | 'winPct' | 'runs' | 'avgScore' | 'wickets' | 'economy' | 'chasing',
    @Query('format') format?: string,
    @Query('minMatches') minMatches?: string,
    @Query('limit') limit?: string,
  ) {
    return this.teamsService.getRankings(
      category || 'wins',
      format || undefined,
      minMatches ? Number(minMatches) : 5,
      limit ? Number(limit) : 20,
    );
  }

  @Get('compare')
  compareTeams(
    @Query('teamIds') teamIds?: string,
    @Query() query?: Record<string, string | undefined>,
  ) {
    const ids = (teamIds || '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    return this.teamsService.compareTeams(ids, this.parseFilters(query || {}));
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.teamsService.findOne(id);
  }

  @Get(':id/squad')
  getSquad(@Param('id', ParseIntPipe) id: number) {
    return this.teamsService.getSquad(id);
  }

  @Get(':id/fixtures')
  getFixtures(@Param('id', ParseIntPipe) id: number) {
    return this.teamsService.getFixtures(id);
  }

  @Get(':id/statistics')
  getStatistics(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.teamsService.getStatistics(id, this.parseFilters(query));
  }

  @Get(':id/batting')
  getBatting(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.teamsService.getBattingAnalytics(id, this.parseFilters(query));
  }

  @Get(':id/bowling')
  getBowling(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.teamsService.getBowlingAnalytics(id, this.parseFilters(query));
  }

  @Get(':id/matches')
  getMatches(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.teamsService.getTeamMatches(
      id,
      this.parseFilters(query),
      query.page ? Number(query.page) : 1,
      query.limit ? Number(query.limit) : 25,
    );
  }

  @Get(':id/innings')
  getInnings(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.teamsService.getTeamInnings(
      id,
      this.parseFilters(query),
      query.page ? Number(query.page) : 1,
      query.limit ? Number(query.limit) : 25,
    );
  }

  @Get(':id/head-to-head')
  getHeadToHead(
    @Param('id', ParseIntPipe) id: number,
    @Query('opponentId') opponentId?: string,
    @Query() query?: Record<string, string | undefined>,
  ) {
    return this.teamsService.getHeadToHead(id, Number(opponentId || 0), this.parseFilters(query || {}));
  }
}
