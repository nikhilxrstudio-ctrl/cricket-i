import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CreatePitchReportDto, UpdatePitchReportDto, UpdateVenueCoordsDto } from './dto/weather.dto';
import { WeatherService } from './weather.service';

@Controller()
export class WeatherController {
  constructor(private readonly weatherService: WeatherService) {}

  @Get('weather/overview')
  getOverview() {
    return this.weatherService.getOverview();
  }

  @Get('weather/sources')
  getSources() {
    return this.weatherService.getSources();
  }

  @Get('weather/venues-coverage')
  getVenueCoverage() {
    return this.weatherService.getVenueCoordinateCoverage();
  }

  @Get('weather/forecasts/upcoming')
  getUpcomingForecasts() {
    return this.weatherService.getUpcomingForecasts();
  }

  @Get('weather/matches/:matchId')
  getMatchWeather(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.weatherService.getMatchWeather(matchId);
  }

  @Get('weather/matches/:matchId/hourly')
  getMatchHourly(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.weatherService.getMatchHourlyWeather(matchId);
  }

  @Get('weather/matches/:matchId/forecast')
  getMatchForecast(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.weatherService.getMatchWeather(matchId);
  }

  @Get('weather/venues/:venueId')
  getVenueWeather(
    @Param('venueId', ParseIntPipe) venueId: number,
    @Query('format') format?: string,
    @Query('year') year?: string,
  ) {
    return this.weatherService.getVenueWeatherHistory(venueId, format, year ? Number(year) : undefined);
  }

  @Get('weather/venues/:venueId/history')
  getVenueWeatherHistory(
    @Param('venueId', ParseIntPipe) venueId: number,
    @Query('format') format?: string,
    @Query('year') year?: string,
  ) {
    return this.weatherService.getVenueWeatherHistory(venueId, format, year ? Number(year) : undefined);
  }

  @Get('weather/venues/:venueId/trends')
  getVenueWeatherTrends(
    @Param('venueId', ParseIntPipe) venueId: number,
    @Query('format') format?: string,
  ) {
    return this.weatherService.getVenueWeatherTrends(venueId, format);
  }

  // Admin / Sync Endpoints
  @Post('weather/sync/upcoming')
  syncUpcomingForecasts() {
    return this.weatherService.syncUpcomingForecasts();
  }

  @Post('weather/sync/match/:matchId')
  syncMatchWeather(@Param('matchId', ParseIntPipe) matchId: number, @Query('force') force?: string) {
    return this.weatherService.syncMatchWeather(matchId, force === 'true');
  }

  @Post('weather/venues/:venueId/coordinates')
  updateVenueCoords(@Param('venueId', ParseIntPipe) venueId: number, @Body() dto: UpdateVenueCoordsDto) {
    return this.weatherService.updateVenueCoordinates(venueId, dto);
  }

  @Post('weather/venues/geocode-missing')
  geocodeMissingVenues() {
    return this.weatherService.geocodeMissingVenues();
  }

  // Pitch Intelligence Endpoints (separate from weather)
  @Get('pitch-reports')
  listPitchReports(
    @Query('venueId') venueId?: string,
    @Query('matchId') matchId?: string,
    @Query('verifiedOnly') verifiedOnly?: string,
  ) {
    return this.weatherService.listPitchReports(
      venueId ? Number(venueId) : undefined,
      matchId ? Number(matchId) : undefined,
      verifiedOnly === 'true',
    );
  }

  @Get('pitch-reports/matches/:matchId')
  getMatchPitchIntelligence(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.weatherService.getMatchPitchIntelligence(matchId);
  }

  @Get('pitch-reports/venues/:venueId')
  getVenuePitchIntelligence(
    @Param('venueId', ParseIntPipe) venueId: number,
    @Query('format') format?: string,
  ) {
    return this.weatherService.getVenuePitchIntelligence(venueId, format);
  }

  @Post('pitch-reports')
  createPitchReport(@Body() dto: CreatePitchReportDto) {
    return this.weatherService.createPitchReport(dto);
  }

  @Patch('pitch-reports/:id')
  updatePitchReport(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePitchReportDto) {
    return this.weatherService.updatePitchReport(id, dto);
  }

  @Patch('pitch-reports/:id/verify')
  verifyPitchReport(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { isVerified: boolean },
  ) {
    return this.weatherService.setPitchReportVerification(id, Boolean(body?.isVerified));
  }
}
