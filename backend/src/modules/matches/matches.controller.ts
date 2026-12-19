import { Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { QueryMatchesDto } from './dto/query-matches.dto';
import { MatchesService } from './matches.service';
import { UpcomingFixturesService } from './upcoming-fixtures.service';

@Controller()
export class MatchesController {
  constructor(
    private readonly matchesService: MatchesService,
    private readonly upcomingFixturesService: UpcomingFixturesService,
  ) {}

  @Get('competitions')
  listCompetitions(@Query('search') search?: string) {
    return this.matchesService.listCompetitions(search);
  }

  @Get('matches')
  findAll(@Query() query: QueryMatchesDto) {
    return this.matchesService.findAll(query);
  }

  @Get('matches/live')
  findLive(@Query() query: QueryMatchesDto) {
    return this.matchesService.findByStatus('live', query);
  }

  @Get('matches/upcoming')
  findUpcoming(@Query() query: QueryMatchesDto) {
    return this.matchesService.findByStatus('upcoming', query);
  }

  @Post('matches/upcoming/sync')
  syncUpcoming(@Query('daysAhead') daysAhead?: string) {
    return this.upcomingFixturesService.syncFromTheSportsDB(daysAhead ? Number(daysAhead) : 10);
  }

  @Get('matches/past')
  findPast(@Query() query: QueryMatchesDto) {
    return this.matchesService.findByStatus('past', query);
  }

  @Get('matches/:id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.findOne(id);
  }

  @Get('matches/:id/details')
  getDetails(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.getDetails(id);
  }

  @Get('matches/:id/data-completeness')
  getDataCompleteness(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.getDataCompleteness(id);
  }

  @Get('matches/:id/innings')
  findInnings(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.findInnings(id);
  }

  @Get('matches/:id/scorecard')
  getScorecard(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.findInnings(id);
  }

  @Get('matches/:id/validation')
  validateMatch(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.validateMatchScorecard(id);
  }

  @Get('matches/:id/lineups')
  getLineups(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.getLineups(id);
  }

  @Get('matches/:id/players')
  getPlayers(@Param('id', ParseIntPipe) id: number) {
    return this.matchesService.getLineups(id);
  }

  @Get('matches/:id/overs')
  getMatchOvers(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
  ) {
    return this.matchesService.getMatchOvers(
      id,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
    );
  }

  @Get('matches/:id/deliveries')
  findDeliveries(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
    @Query('overNumber') overNumber?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('batterId') batterId?: string,
    @Query('bowlerId') bowlerId?: string,
  ) {
    return this.matchesService.findDeliveries(
      id,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
      overNumber !== undefined ? Number(overNumber) : undefined,
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 300) : 100,
      batterId ? Number(batterId) : undefined,
      bowlerId ? Number(bowlerId) : undefined,
    );
  }
}
