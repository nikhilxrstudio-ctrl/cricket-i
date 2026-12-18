import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { PlayersService } from './players.service';

@Controller('players')
export class PlayersController {
  constructor(private readonly playersService: PlayersService) {}

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.playersService.findAll(
      search,
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 100) : 25,
    );
  }

  @Get('top-performers')
  getTopPerformers(
    @Query('category') category?: 'runs' | 'wickets' | 'average' | 'strikeRate' | 'economy' | 'highScore' | 'centuries' | 'fifties' | 'allRound',
    @Query('format') format?: string,
    @Query('minInnings') minInnings?: string,
    @Query('limit') limit?: string,
  ) {
    return this.playersService.getTopPerformers(
      category ?? 'runs',
      format,
      minInnings ? Number(minInnings) : 5,
      limit ? Math.min(Number(limit), 50) : 15,
    );
  }

  @Get('compare')
  comparePlayers(
    @Query('playerIds') playerIds: string,
    @Query('format') format?: string,
  ) {
    const ids = (playerIds ?? '')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n) && n > 0);
    return this.playersService.comparePlayers(ids, format);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.playersService.findOne(id);
  }

  @Get(':id/profile')
  getProfile(@Param('id', ParseIntPipe) id: number) {
    return this.playersService.getProfile(id);
  }

  @Get(':id/statistics')
  getStatistics(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('competitionId') competitionId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('seasonId') seasonId?: string,
    @Query('teamId') teamId?: string,
  ) {
    return this.playersService.getStatistics(
      id,
      format,
      competitionId ? Number(competitionId) : undefined,
      startDate,
      endDate,
      seasonId ? Number(seasonId) : undefined,
      teamId ? Number(teamId) : undefined,
    );
  }

  @Get(':id/batting')
  async getBatting(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const res = await this.playersService.getStatistics(id, format, undefined, startDate, endDate);
    return {
      player: res.player,
      matches: res.matches,
      batting: res.batting,
      battingFirstVsChasing: res.battingFirstVsChasing,
      battingPhases: res.battingPhases,
    };
  }

  @Get(':id/bowling')
  async getBowling(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const res = await this.playersService.getStatistics(id, format, undefined, startDate, endDate);
    return {
      player: res.player,
      matches: res.matches,
      bowling: res.bowling,
    };
  }

  @Get(':id/innings')
  getInnings(
    @Param('id', ParseIntPipe) id: number,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.playersService.getInnings(
      id,
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 100) : 25,
    );
  }

  @Get(':id/matches')
  getMatches(
    @Param('id', ParseIntPipe) id: number,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.playersService.getMatches(
      id,
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 100) : 25,
    );
  }
}
