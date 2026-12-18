import { Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PredictionsService } from './predictions.service';

@Controller('predictions')
export class PredictionsController {
  constructor(private readonly predictionsService: PredictionsService) {}

  @Get('upcoming')
  getUpcomingPredictions() {
    return this.predictionsService.getUpcomingPredictions();
  }

  @Get('matches/:matchId')
  getMatchPrediction(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.predictionsService.getMatchPrediction(matchId);
  }

  @Get('matches/:matchId/factors')
  async getMatchFactors(@Param('matchId', ParseIntPipe) matchId: number) {
    const res = await this.predictionsService.getMatchPrediction(matchId);
    return { matchId, predictionId: res.predictionId, factors: res.factors };
  }

  @Get('matches/:matchId/history')
  getMatchHistory(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.predictionsService.getMatchHistory(matchId);
  }

  @Get('matches/:matchId/weather-impact')
  async getMatchWeatherImpact(@Param('matchId', ParseIntPipe) matchId: number) {
    const res = await this.predictionsService.getMatchPrediction(matchId);
    return {
      matchId,
      previous3DaysWeather: (res as Record<string, unknown>).previous3DaysWeather,
      matchDayWeather: (res as Record<string, unknown>).matchDayWeather,
    };
  }

  @Get('matches/:matchId/pitch-impact')
  async getMatchPitchImpact(@Param('matchId', ParseIntPipe) matchId: number) {
    const res = await this.predictionsService.getMatchPrediction(matchId);
    return {
      matchId,
      venueAndPitch: (res as Record<string, unknown>).venueAndPitch,
    };
  }

  @Post('matches/:matchId/generate')
  generatePrediction(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.predictionsService.generatePrediction(matchId, false);
  }

  @Post('matches/:matchId/refresh')
  refreshPrediction(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.predictionsService.generatePrediction(matchId, true);
  }

  @Post('backtest')
  runBacktest(@Query('limit') limit?: string) {
    return this.predictionsService.runHistoricalBacktest(limit ? Number(limit) : 80);
  }

  @Get('accuracy/overview')
  getAccuracyOverview() {
    return this.predictionsService.getAccuracyOverview();
  }

  @Get('accuracy/by-format')
  async getAccuracyByFormat() {
    const ov = await this.predictionsService.getAccuracyOverview();
    return { totalEvaluated: ov.totalEvaluated, byFormat: ov.byFormat };
  }

  @Get('accuracy/history')
  async getAccuracyHistory() {
    const ov = await this.predictionsService.getAccuracyOverview();
    return { totalEvaluated: ov.totalEvaluated, recentEvaluations: ov.recentEvaluations };
  }
}
