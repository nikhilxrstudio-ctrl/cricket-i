import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { AiIntelligenceService } from './ai-intelligence.service';
import { AiProviderService } from './ai-provider.service';

@Controller('ai')
export class AiIntelligenceController {
  constructor(
    private readonly aiService: AiIntelligenceService,
    private readonly aiProvider: AiProviderService,
  ) {}

  @Get('status')
  getStatus() {
    return this.aiProvider.getStatus();
  }

  @Get('players/:id/insights')
  getPlayerInsights(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format?: string,
  ) {
    return this.aiService.analyzePlayer(id, format);
  }

  @Post('ask')
  askQuestion(
    @Body()
    body: {
      question?: string;
      batterId?: number;
      bowlerId?: number;
      format?: string;
      matchId?: number;
      inningsId?: number;
      overNumber?: number;
      deliveryId?: string;
      venueId?: number;
      context?: {
        batterId?: number;
        bowlerId?: number;
        format?: string;
        matchId?: number;
        inningsId?: number;
        overNumber?: number;
        deliveryId?: string;
        venueId?: number;
      };
    },
  ) {
    const ctx = body?.context || {};
    return this.aiService.askQuestion(body?.question || '', {
      batterId: body?.batterId ?? ctx.batterId ? Number(body?.batterId ?? ctx.batterId) : undefined,
      bowlerId: body?.bowlerId ?? ctx.bowlerId ? Number(body?.bowlerId ?? ctx.bowlerId) : undefined,
      format: body?.format ?? ctx.format,
      matchId: body?.matchId ?? ctx.matchId ? Number(body?.matchId ?? ctx.matchId) : undefined,
      inningsId: body?.inningsId ?? ctx.inningsId ? Number(body?.inningsId ?? ctx.inningsId) : undefined,
      overNumber: body?.overNumber ?? ctx.overNumber ? Number(body?.overNumber ?? ctx.overNumber) : undefined,
      deliveryId: body?.deliveryId ?? ctx.deliveryId,
      venueId: body?.venueId ?? ctx.venueId ? Number(body?.venueId ?? ctx.venueId) : undefined,
    });
  }

  @Get('predictions/status')
  getPredictionStatus() {
    return this.aiService.getPredictionReadiness();
  }

  @Get('matches/:id/preview')
  getUpcomingMatchPreview(@Param('id', ParseIntPipe) id: number) {
    return this.aiService.analyzeUpcomingMatch(id);
  }

  @Get('intelligence-summary')
  getIntelligenceSummary() {
    return this.aiService.getIntelligenceSummary();
  }
}
