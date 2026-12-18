import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { BattingService } from './batting.service';
import { QueryBattingCompareDto, QueryBattingDto } from './dto/query-batting.dto';

@Controller('batting')
export class BattingController {
  constructor(private readonly battingService: BattingService) {}

  @Get()
  getLeaderboard(@Query() query: QueryBattingDto) {
    return this.battingService.getLeaderboard(query);
  }

  @Get('overview')
  getOverview(@Query('format') format?: string) {
    return this.battingService.getOverview(format);
  }

  @Get('top-performers')
  getTopPerformers(
    @Query('format') format?: string,
    @Query('metric') metric?: string,
    @Query('minBalls') minBalls?: string,
    @Query('minInnings') minInnings?: string,
    @Query('limit') limit?: string,
  ) {
    return this.battingService.getRankingsList({
      format,
      metric,
      minBalls: minBalls ? Number(minBalls) : undefined,
      minInnings: minInnings ? Number(minInnings) : undefined,
      limit: limit ? Number(limit) : 15,
    });
  }

  @Get('rankings')
  getRankings(
    @Query('format') format?: string,
    @Query('minBalls') minBalls?: string,
    @Query('minInnings') minInnings?: string,
    @Query('limit') limit?: string,
  ) {
    return this.battingService.getAllRankings(
      format,
      minBalls ? Number(minBalls) : undefined,
      minInnings ? Number(minInnings) : undefined,
      limit ? Number(limit) : 10,
    );
  }

  @Get('compare')
  compareBatters(@Query() query: QueryBattingCompareDto) {
    const ids = (query.playerIds || '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    return this.battingService.compareBatters(ids, query.format);
  }

  @Get(':playerId')
  getProfile(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.battingService.getBatterProfile(playerId, format);
  }

  @Get(':playerId/statistics')
  getStatistics(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.battingService.getBatterStatistics(playerId, format);
  }

  @Get(':playerId/matches')
  getMatches(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('format') format?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.battingService.getBatterMatches(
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
    return this.battingService.getBatterInnings(
      playerId,
      format,
      page ? Number(page) : 1,
      limit ? Number(limit) : 25,
    );
  }

  @Get(':playerId/format-analysis')
  getFormatAnalysis(@Param('playerId', ParseIntPipe) playerId: number) {
    return this.battingService.getBatterFormatAnalysis(playerId);
  }

  @Get(':playerId/phase-analysis')
  getPhaseAnalysis(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.battingService.getBatterPhaseAnalysis(playerId, format);
  }

  @Get(':playerId/opponents')
  getOpponents(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.battingService.getBatterOpponents(playerId, format);
  }

  @Get(':playerId/venues')
  getVenues(@Param('playerId', ParseIntPipe) playerId: number, @Query('format') format?: string) {
    return this.battingService.getBatterVenues(playerId, format);
  }

  @Get(':playerId/recent-form')
  getRecentForm(
    @Param('playerId', ParseIntPipe) playerId: number,
    @Query('format') format?: string,
    @Query('limit') limit?: string,
  ) {
    return this.battingService.getBatterRecentForm(playerId, format, limit ? Number(limit) : 10);
  }
}
