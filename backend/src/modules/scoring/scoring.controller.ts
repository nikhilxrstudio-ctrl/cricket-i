import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ScorerGuard } from './scorer.guard';
import { ScoringService } from './scoring.service';

@Controller('scoring')
export class ScoringController {
  constructor(private readonly scoringService: ScoringService) {}

  @Get('options')
  getOptions(@Query('search') search?: string) {
    return this.scoringService.getOptions(search);
  }

  @Sse('stream/:matchId')
  streamMatch(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.scoringService.getMatchStream(matchId);
  }

  @UseGuards(ScorerGuard)
  @Post('matches')
  createMatch(
    @Body()
    body: {
      team1Id: number;
      team2Id: number;
      venueId?: number;
      competitionName?: string;
      tossWinnerId?: number;
      tossDecision?: 'bat' | 'field';
      oversLimit?: number;
      isTestRecord?: boolean;
    },
  ) {
    return this.scoringService.createMatch(body);
  }

  @UseGuards(ScorerGuard)
  @Post('matches/:id/innings')
  startInnings(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { inningsNumber: number; battingTeamId: number; bowlingTeamId: number; targetRuns?: number },
  ) {
    return this.scoringService.startInnings(id, body);
  }

  @UseGuards(ScorerGuard)
  @Post('matches/:id/deliveries')
  recordDelivery(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      inningsNumber?: number;
      batterId: number;
      nonStrikerId?: number;
      bowlerId: number;
      runsBatter?: number;
      wideRuns?: number;
      noballRuns?: number;
      byeRuns?: number;
      legbyeRuns?: number;
      isWicket?: boolean;
      wicketKind?: string;
      playerOutId?: number;
      fielderName?: string;
      commentary?: string;
    },
  ) {
    return this.scoringService.recordDelivery(id, body);
  }

  @UseGuards(ScorerGuard)
  @Post('matches/:id/undo')
  undoLastDelivery(@Param('id', ParseIntPipe) id: number) {
    return this.scoringService.undoLastDelivery(id);
  }

  @UseGuards(ScorerGuard)
  @Post('matches/:id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      matchStatus: 'LIVE' | 'INNINGS_BREAK' | 'DELAYED' | 'COMPLETED';
      winnerId?: number;
      resultType?: string;
      winMarginRuns?: number;
      winMarginWickets?: number;
    },
  ) {
    return this.scoringService.updateStatus(id, body);
  }

  @UseGuards(ScorerGuard)
  @Delete('matches/:id')
  deleteMatch(@Param('id', ParseIntPipe) id: number) {
    return this.scoringService.deleteMatch(id);
  }
}
