import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { BowlingService } from './bowling.service';
import { QueryBowlingCompareDto, QueryBowlingDto } from './dto/query-bowling.dto';

@Controller('bowling')
export class BowlingController {
  constructor(private readonly bowlingService: BowlingService) {}

  @Get()
  getLeaderboard(@Query() query: QueryBowlingDto) {
    return this.bowlingService.getLeaderboard(query);
  }

  @Get('overview')
  getOverview(@Query('format') format?: string) {
    return this.bowlingService.getOverview(format);
  }

  @Get('top-performers')
  getTopPerformers(
    @Query('format') format?: string,
    @Query('metric') metric?: string,
    @Query('minBalls') minBalls?: string,
    @Query('minInnings') minInnings?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bowlingService.getRankingsList({
      format,
      metric,
      minLegalBalls: minBalls ? Number(minBalls) : undefined,
      minInnings: minInnings ? Number(minInnings) : undefined,
      limit: limit ? Number(limit) : 15,
    });
  }

  @Get('rankings')
  getRankings(
    @Query('format') format?: string,
    @Query('minBalls') minBalls?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bowlingService.getAllRankings(
      format,
      minBalls ? Number(minBalls) : undefined,
      limit ? Number(limit) : 10,
    );
  }

  @Get('compare')
  compareBowlers(@Query() query: QueryBowlingCompareDto) {
    const ids = (query.playerIds || '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    return this.bowlingService.compareBowlers(ids, query.format);
  }

  @Get(':playerId')
  getProfile(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.bowlingService.getBowlerProfile(playerId, format);
  }

  @Get(':playerId/statistics')
  getStatistics(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.bowlingService.getBowlerStatistics(playerId, format);
  }

  @Get(':playerId/matches')
  getMatches(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('format') format?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bowlingService.getBowlerMatches(
      playerId,
      format,
      page ? Number(page) : 1,
      limit ? Number(limit) : 25,
    );
  }

  @Get(':playerId/innings')
  getInnings(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('format') format?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bowlingService.getBowlerInnings(
      playerId,
      format,
      page ? Number(page) : 1,
      limit ? Number(limit) : 25,
    );
  }

  @Get(':playerId/overs')
  getOvers(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('matchId') matchId?: string,
    @Query('inningsNumber') inningsNumber?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bowlingService.getBowlerOvers(
      playerId,
      matchId ? Number(matchId) : undefined,
      inningsNumber !== undefined ? Number(inningsNumber) : undefined,
      limit ? Number(limit) : 50,
    );
  }

  @Get(':playerId/phase-analysis')
  getPhaseAnalysis(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.bowlingService.getBowlerPhaseAnalysis(playerId, format);
  }

  @Get(':playerId/opponents')
  getOpponents(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.bowlingService.getBowlerOpponents(playerId, format);
  }

  @Get(':playerId/venues')
  getVenues(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.bowlingService.getBowlerVenues(playerId, format);
  }

  @Get(':playerId/formats')
  getFormats(@Param('playerId', ParseIntPipe) playerId: number) {
    return this.bowlingService.getBowlerFormatsAndSeasons(playerId);
  }

  @Get(':playerId/matchups')
  getMatchups(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('format') format?: string,
    @Query('batterId') batterId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bowlingService.getBowlerMatchups(
      playerId,
      format,
      batterId ? Number(batterId) : undefined,
      limit ? Number(limit) : 25,
    );
  }
}
