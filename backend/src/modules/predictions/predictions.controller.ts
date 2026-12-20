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

  @Get('models')
  getMlModelsOverview() {
    return this.predictionsService.getMlModelsOverview();
  }

  @Get('coverage')
  getHistoricalCoverage(
    @Query('startYear') startYear?: string,
    @Query('endYear') endYear?: string,
    @Query('format') format?: string,
  ) {
    return this.predictionsService.getHistoricalCoverage(
      startYear ? Number(startYear) : undefined,
      endYear ? Number(endYear) : undefined,
      format,
    );
  }

  @Post('train-ml')
  runPythonMlTraining() {
    return this.predictionsService.runPythonMlTraining();
  }

  @Get('experiments')
  getExperimentsReport() {
    return this.predictionsService.getExperimentsReport();
  }

  @Get('models/registry')
  getModelRegistry() {
    return this.predictionsService.getModelRegistry();
  }

  @Post('models/:modelId/activate')
  activateModelVersion(@Param('modelId', ParseIntPipe) modelId: number) {
    return this.predictionsService.activateModelVersion(modelId);
  }

  @Get('matches/:matchId/news')
  getMatchNewsIntelligence(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.predictionsService.getMatchNewsIntelligence(matchId);
  }

  @Post('matches/:matchId/news/refresh')
  async refreshMatchNews(@Param('matchId', ParseIntPipe) matchId: number) {
    await this.predictionsService.refreshCricketNews();
    return this.predictionsService.getMatchNewsIntelligence(matchId);
  }

  @Get('news')
  getCricketNews(@Query('team') team?: string, @Query('limit') limit?: string) {
    return this.predictionsService.getCricketNews(team, limit ? Number(limit) : 20);
  }

  @Post('news/refresh')
  refreshCricketNews() {
    return this.predictionsService.refreshCricketNews();
  }

  @Post('prospective/evaluate')
  evaluateProspective() {
    return this.predictionsService.evaluateProspectivePredictions();
  }

  @Get('prospective/report')
  getProspectiveReport() {
    return this.predictionsService.getProspectiveValidationReport();
  }

  @Get('matches/:matchId/live-win-probability')
  getLiveMatchWinProbability(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.predictionsService.getLiveMatchWinProbability(matchId);
  }

  @Get('gpt-intelligence/status')
  getGptIntelligenceStatus() {
    return this.predictionsService.getGptIntelligenceStatus();
  }
}
