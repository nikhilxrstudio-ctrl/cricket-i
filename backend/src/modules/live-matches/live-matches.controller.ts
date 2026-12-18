import { Controller, Get, MessageEvent, Param, ParseIntPipe, Post, Query, Sse } from '@nestjs/common';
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

  @Get(':id')
  getLiveMatchDetail(@Param('id', ParseIntPipe) id: number) {
    return this.liveMatchesService.getLiveMatchDetail(id);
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
