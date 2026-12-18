import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePitchReportDto, UpdatePitchReportDto, UpdateVenueCoordsDto } from './dto/weather.dto';

function avg(nums: Array<number | null | undefined>): number | null {
  const valid = nums.filter((n): n is number => typeof n === 'number' && !Number.isNaN(n));
  if (valid.length === 0) return null;
  return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2));
}

function sum(nums: Array<number | null | undefined>): number | null {
  const valid = nums.filter((n): n is number => typeof n === 'number' && !Number.isNaN(n));
  if (valid.length === 0) return null;
  return Number(valid.reduce((a, b) => a + b, 0).toFixed(2));
}

function computeIndicators(w: {
  temperatureC: number | null;
  relativeHumidityPct: number | null;
  dewPointC: number | null;
  precipitationMm: number | null;
  rainMm: number | null;
  precipProbPct: number | null;
  windSpeedKmh: number | null;
  windGustsKmh: number | null;
  dataType: string;
}) {
  const precip = w.precipitationMm ?? w.rainMm ?? 0;
  const prob = w.precipProbPct ?? null;

  // Transparent threshold-based rain indicator (not an official match interruption probability)
  let rainRiskLevel: 'low' | 'moderate' | 'high' = 'low';
  if (precip >= 5 || (prob !== null && prob >= 60)) rainRiskLevel = 'high';
  else if (precip >= 1 || (prob !== null && prob >= 30)) rainRiskLevel = 'moderate';

  // Heuristic dew-risk indicator (not measured surface dew)
  let dewRiskHeuristic: 'low' | 'moderate' | 'high' | 'unavailable' = 'unavailable';
  if (w.temperatureC !== null && w.dewPointC !== null && w.relativeHumidityPct !== null) {
    const spread = Number((w.temperatureC - w.dewPointC).toFixed(2));
    if (spread <= 2.5 && w.relativeHumidityPct >= 75) dewRiskHeuristic = 'high';
    else if (spread <= 5 && w.relativeHumidityPct >= 60) dewRiskHeuristic = 'moderate';
    else dewRiskHeuristic = 'low';
  }

  return {
    rainRiskIndicator: {
      level: rainRiskLevel,
      precipitationMm: w.precipitationMm,
      precipitationProbabilityPct: prob,
      note: 'Threshold indicator based on modelled/forecast precipitation (not an official match interruption probability).',
    },
    dewRiskIndicator: {
      level: dewRiskHeuristic,
      relativeHumidityPct: w.relativeHumidityPct,
      dewPointC: w.dewPointC,
      note: 'Heuristic derived from temperature, dew point, and humidity (not measured pitch/surface dew).',
    },
    windSummary: {
      windSpeedKmh: w.windSpeedKmh,
      windGustsKmh: w.windGustsKmh,
    },
    dataTypeLabel:
      w.dataType === 'forecast'
        ? 'Open-Meteo Forecast (Modelled Forecast)'
        : w.dataType === 'observed_station'
          ? 'Weather Station Observation'
          : 'Open-Meteo ERA5 Historical Reanalysis (Modelled, not stadium sensor)',
  };
}

@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);
  private readonly archiveUrl = process.env.OPEN_METEO_ARCHIVE_URL || 'https://archive-api.open-meteo.com/v1/archive';
  private readonly forecastUrl = 'https://api.open-meteo.com/v1/forecast';
  private readonly geocodingUrl = process.env.OPEN_METEO_GEOCODING_URL || 'https://geocoding-api.open-meteo.com/v1/search';

  constructor(private readonly prisma: PrismaService) {}

  async getOverview() {
    const [
      totalMatches,
      matchesWithWeather,
      historicalCount,
      forecastCount,
      hourlyCount,
      totalVenues,
      verifiedVenues,
      missingVenues,
      lastRecord,
      pitchCount,
      verifiedPitchCount,
    ] = await Promise.all([
      this.prisma.match.count(),
      this.prisma.matchWeather.count(),
      this.prisma.matchWeather.count({ where: { dataType: 'historical_reanalysis' } }),
      this.prisma.matchWeather.count({ where: { dataType: 'forecast' } }),
      this.prisma.matchWeatherHourly.count(),
      this.prisma.venue.count(),
      this.prisma.venue.count({ where: { latitude: { not: null }, longitude: { not: null }, coordinateVerified: true } }),
      this.prisma.venue.count({ where: { OR: [{ latitude: null }, { longitude: null }] } }),
      this.prisma.matchWeather.findFirst({ orderBy: { retrievedAt: 'desc' }, select: { retrievedAt: true, sourceName: true } }),
      this.prisma.pitchReport.count(),
      this.prisma.pitchReport.count({ where: { isVerified: true } }),
    ]);

    return {
      summary: {
        totalMatches,
        matchesWithWeather,
        missingWeatherRecords: Math.max(0, totalMatches - matchesWithWeather),
        historicalWeatherCount: historicalCount,
        upcomingForecastCount: forecastCount,
        hourlyRecordsStored: hourlyCount,
        totalVenues,
        venuesWithVerifiedCoords: verifiedVenues,
        venuesMissingCoords: missingVenues,
        pitchReportsCount: pitchCount,
        verifiedPitchReportsCount: verifiedPitchCount,
        lastSyncAt: lastRecord?.retrievedAt ?? null,
        lastSyncSource: lastRecord?.sourceName ?? null,
      },
      sources: await this.getSources(),
    };
  }

  async getSources() {
    const [archiveCount, forecastCount] = await Promise.all([
      this.prisma.matchWeather.count({ where: { dataType: 'historical_reanalysis' } }),
      this.prisma.matchWeather.count({ where: { dataType: 'forecast' } }),
    ]);
    return [
      {
        code: 'open-meteo-archive',
        name: 'Open-Meteo Historical Weather API (ERA5 Reanalysis)',
        dataType: 'historical_reanalysis',
        recordsImported: archiveCount,
        license: 'CC BY 4.0 (Non-commercial / Open-Meteo Terms)',
        attribution: 'Weather data by Open-Meteo.com',
        limitations: 'Reanalysis grid data (~11-25km resolution), not direct stadium sensor measurements. Typically lags ~5 days behind today.',
      },
      {
        code: 'open-meteo-forecast',
        name: 'Open-Meteo Forecast API',
        dataType: 'forecast',
        recordsImported: forecastCount,
        license: 'CC BY 4.0 (Non-commercial / Open-Meteo Terms)',
        attribution: 'Forecast data by Open-Meteo.com',
        limitations: 'Modelled forecast limited to 16-day forecast horizon; subject to change before match start.',
      },
      {
        code: 'openstreetmap-nominatim',
        name: 'OpenStreetMap Nominatim / Open-Meteo Geocoding',
        dataType: 'venue_coordinates',
        recordsImported: await this.prisma.venue.count({ where: { latitude: { not: null } } }),
        license: 'ODbL (OpenStreetMap)',
        attribution: '© OpenStreetMap contributors',
        limitations: 'Rate-limited (1 req/sec); cached in venues table.',
      },
      {
        code: 'meteostat',
        name: 'Meteostat Historical Weather Stations (Optional)',
        dataType: 'observed_station',
        recordsImported: await this.prisma.matchWeather.count({ where: { dataType: 'observed_station' } }),
        license: 'CC BY 4.0',
        attribution: 'Meteostat',
        limitations: 'Nearby airport/meteorological station readings, not inside-stadium observations.',
      },
    ];
  }

  async getVenueCoordinateCoverage() {
    const [total, verified, unverifiedWithCoords, missingList] = await Promise.all([
      this.prisma.venue.count(),
      this.prisma.venue.count({ where: { latitude: { not: null }, longitude: { not: null }, coordinateVerified: true } }),
      this.prisma.venue.count({ where: { latitude: { not: null }, longitude: { not: null }, coordinateVerified: false } }),
      this.prisma.venue.findMany({
        where: { OR: [{ latitude: null }, { longitude: null }] },
        select: { id: true, name: true, city: true, country: true, coordinateSource: true },
        orderBy: { id: 'asc' },
      }),
    ]);

    return {
      totalVenues: total,
      verifiedCoordinates: verified,
      unverifiedCoordinates: unverifiedWithCoords,
      missingCoordinates: missingList.length,
      missingVenues: missingList,
    };
  }

  async updateVenueCoordinates(venueId: number, dto: UpdateVenueCoordsDto) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw new NotFoundException(`Venue ${venueId} not found`);

    return this.prisma.venue.update({
      where: { id: venueId },
      data: {
        latitude: dto.latitude,
        longitude: dto.longitude,
        ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.country !== undefined ? { country: dto.country } : {}),
        coordinateSource: dto.coordinateSource || 'admin-verified',
        coordinateVerified: dto.coordinateVerified ?? true,
        coordinateVerifiedAt: new Date(),
      },
    });
  }

  async geocodeMissingVenues() {
    const missing = await this.prisma.venue.findMany({
      where: { OR: [{ latitude: null }, { longitude: null }] },
      orderBy: { id: 'asc' },
    });

    const resolved: Array<{ id: number; name: string; latitude: number; longitude: number; source: string }> = [];
    const unresolved: Array<{ id: number; name: string; reason: string }> = [];

    for (const v of missing) {
      const queryTerm = [v.city, v.country].filter(Boolean).join(', ') || v.name;
      let coords: { lat: number; lon: number; tz?: string; source: string } | null = null;

      // 1. Try Open-Meteo Geocoding
      try {
        const searchName = v.city || v.name.split(',')[0].trim();
        const url = `${this.geocodingUrl}?name=${encodeURIComponent(searchName)}&count=3&language=en&format=json`;
        const res = await fetch(url);
        if (res.ok) {
          const json = (await res.json()) as { results?: Array<{ latitude: number; longitude: number; timezone?: string; country?: string }> };
          const match = json.results?.find((r) => !v.country || (r.country || '').toLowerCase() === v.country.toLowerCase()) || json.results?.[0];
          if (match) {
            coords = { lat: match.latitude, lon: match.longitude, tz: match.timezone, source: 'open-meteo-geocoding' };
          }
        }
      } catch {
        // fallback to Nominatim
      }

      // 2. Fallback to OpenStreetMap Nominatim (respecting 1 req/sec policy)
      if (!coords) {
        try {
          await new Promise((r) => setTimeout(r, 1100));
          const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(v.name + (v.city ? `, ${v.city}` : '') + (v.country ? `, ${v.country}` : ''))}&format=json&limit=1`;
          const res = await fetch(nomUrl, {
            headers: { 'User-Agent': 'CricketIntelligencePlatform/1.0 (non-commercial analytics)' },
          });
          if (res.ok) {
            const arr = (await res.json()) as Array<{ lat: string; lon: string }>;
            if (arr.length > 0) {
              coords = { lat: Number(arr[0].lat), lon: Number(arr[0].lon), source: 'openstreetmap-nominatim' };
            }
          }
        } catch {
          // ignore
        }
      }

      if (coords) {
        await this.prisma.venue.update({
          where: { id: v.id },
          data: {
            latitude: coords.lat,
            longitude: coords.lon,
            timezone: coords.tz ?? v.timezone,
            coordinateSource: coords.source,
            coordinateVerified: true,
            coordinateVerifiedAt: new Date(),
          },
        });
        resolved.push({ id: v.id, name: v.name, latitude: coords.lat, longitude: coords.lon, source: coords.source });
      } else {
        unresolved.push({ id: v.id, name: v.name, reason: `No match found for query "${queryTerm}"` });
      }
    }

    return { attempted: missing.length, resolvedCount: resolved.length, unresolvedCount: unresolved.length, resolved, unresolved };
  }

  async syncMatchWeather(matchId: number, force = false) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { venue: true, weather: true },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    if (!match.venue || match.venue.latitude === null || match.venue.longitude === null) {
      return {
        synced: false,
        matchId,
        reason: 'Venue coordinates unavailable. Verify or add venue coordinates first.',
      };
    }

    const existing = match.weather[0];
    if (existing && !force && existing.dataType === 'historical_reanalysis') {
      const hourlyCnt = await this.prisma.matchWeatherHourly.count({ where: { weatherId: existing.id } });
      if (hourlyCnt > 0) {
        return { synced: false, matchId, reason: 'Historical weather with hourly records already cached.' };
      }
    }

    const matchDateStr = match.matchDate.toISOString().slice(0, 10);
    const today = new Date();
    const diffDays = Math.floor((match.matchDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    const isUpcoming = match.matchStatus === 'SCHEDULED' || diffDays >= -2;

    if (isUpcoming && diffDays > 15) {
      return {
        synced: false,
        matchId,
        status: 'beyond_forecast_horizon',
        reason: 'Forecast not yet available (match date is beyond the 16-day Open-Meteo forecast horizon).',
      };
    }

    const lat = match.venue.latitude;
    const lon = match.venue.longitude;
    const hourlyFields = isUpcoming
      ? 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation_probability,precipitation,rain,weather_code,surface_pressure,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m'
      : 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,rain,weather_code,surface_pressure,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m';

    const endpoint = isUpcoming ? this.forecastUrl : this.archiveUrl;
    const url = `${endpoint}?latitude=${lat}&longitude=${lon}&start_date=${matchDateStr}&end_date=${matchDateStr}&hourly=${hourlyFields}&timezone=auto`;

    const resp = await fetch(url);
    if (!resp.ok) {
      const txt = await resp.text();
      this.logger.warn(`Open-Meteo error for match ${matchId}: ${resp.status} ${txt}`);
      return { synced: false, matchId, reason: `Weather provider returned HTTP ${resp.status}` };
    }

    const payload = (await resp.json()) as {
      timezone?: string;
      hourly?: Record<string, Array<number | string | null>>;
    };
    const h = payload.hourly || {};
    const times = (h.time as string[]) || [];
    if (times.length === 0) {
      return { synced: false, matchId, reason: 'No hourly records returned by Open-Meteo.' };
    }

    const numArr = (k: string) => ((h[k] as Array<number | null>) || []);
    const temps = numArr('temperature_2m');
    const apparents = numArr('apparent_temperature');
    const hums = numArr('relative_humidity_2m');
    const dews = numArr('dew_point_2m');
    const precs = numArr('precipitation');
    const rains = numArr('rain');
    const probs = numArr('precipitation_probability');
    const winds = numArr('wind_speed_10m');
    const dirs = numArr('wind_direction_10m');
    const gusts = numArr('wind_gusts_10m');
    const clouds = numArr('cloud_cover');
    const vis = numArr('visibility');
    const press = numArr('surface_pressure');
    const codes = numArr('weather_code');

    const validTemps = temps.filter((x): x is number => typeof x === 'number');
    const precipHours = precs.filter((x) => typeof x === 'number' && x > 0).length;

    const weatherData = {
      venueId: match.venueId,
      latitude: lat,
      longitude: lon,
      timezone: payload.timezone || match.venue.timezone || 'UTC',
      weatherDate: match.matchDate,
      sourceName: isUpcoming ? 'open-meteo-forecast' : 'open-meteo-archive',
      datasetModel: isUpcoming ? 'open-meteo-forecast' : 'era5_reanalysis',
      dataType: isUpcoming ? 'forecast' : 'historical_reanalysis',
      isExternalObservation: false,
      temperatureC: avg(temps),
      tempMinC: validTemps.length ? Math.min(...validTemps) : null,
      tempMaxC: validTemps.length ? Math.max(...validTemps) : null,
      apparentTempC: avg(apparents),
      relativeHumidityPct: avg(hums),
      dewPointC: avg(dews),
      precipitationMm: sum(precs),
      rainMm: sum(rains),
      precipProbPct: probs.length ? Math.max(0, ...probs.filter((x): x is number => typeof x === 'number')) : null,
      precipitationHours: precipHours,
      windSpeedKmh: avg(winds),
      windDirectionDeg: avg(dirs),
      windGustsKmh: gusts.length ? Math.max(0, ...gusts.filter((x): x is number => typeof x === 'number')) : null,
      cloudCoverPct: avg(clouds),
      visibilityM: avg(vis),
      pressureHpa: avg(press),
      weatherCode: typeof codes[12] === 'number' ? codes[12] : typeof codes[0] === 'number' ? codes[0] : null,
      coordinateConfidence: match.venue.coordinateVerified ? 'verified' : 'unverified',
      retrievalStatus: 'ok',
      validAt: match.startDatetime ?? match.matchDate,
      retrievedAt: new Date(),
    };

    const saved = await this.prisma.matchWeather.upsert({
      where: { matchId },
      create: { matchId, ...weatherData },
      update: weatherData,
    });

    // Replace hourly rows for this weatherId
    await this.prisma.matchWeatherHourly.deleteMany({ where: { weatherId: saved.id } });
    await this.prisma.matchWeatherHourly.createMany({
      data: times.map((t, i) => ({
        weatherId: saved.id,
        matchId,
        localTime: t,
        temperatureC: typeof temps[i] === 'number' ? temps[i] : null,
        apparentTempC: typeof apparents[i] === 'number' ? apparents[i] : null,
        relativeHumidityPct: typeof hums[i] === 'number' ? hums[i] : null,
        dewPointC: typeof dews[i] === 'number' ? dews[i] : null,
        precipitationMm: typeof precs[i] === 'number' ? precs[i] : null,
        rainMm: typeof rains[i] === 'number' ? rains[i] : null,
        precipProbPct: typeof probs[i] === 'number' ? probs[i] : null,
        windSpeedKmh: typeof winds[i] === 'number' ? winds[i] : null,
        windDirectionDeg: typeof dirs[i] === 'number' ? dirs[i] : null,
        windGustsKmh: typeof gusts[i] === 'number' ? gusts[i] : null,
        cloudCoverPct: typeof clouds[i] === 'number' ? clouds[i] : null,
        visibilityM: typeof vis[i] === 'number' ? vis[i] : null,
        pressureHpa: typeof press[i] === 'number' ? press[i] : null,
        weatherCode: typeof codes[i] === 'number' ? codes[i] : null,
      })),
      skipDuplicates: true,
    });

    return {
      synced: true,
      matchId,
      dataType: saved.dataType,
      sourceName: saved.sourceName,
      hourlyStored: times.length,
      retrievedAt: saved.retrievedAt,
    };
  }

  async syncUpcomingForecasts() {
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    const upcoming = await this.prisma.match.findMany({
      where: {
        matchStatus: 'SCHEDULED',
        matchDate: { gte: todayUtc },
      },
      include: { venue: true },
      orderBy: { matchDate: 'asc' },
      take: 30,
    });

    const results: Array<{ synced: boolean; matchId: number; [key: string]: unknown }> = [];
    for (const m of upcoming) {
      const r = await this.syncMatchWeather(m.id, true);
      results.push(r);
    }

    return {
      totalUpcomingChecked: upcoming.length,
      syncedCount: results.filter((r) => r.synced).length,
      results,
    };
  }

  async getMatchWeather(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        venue: true,
        team1: { select: { name: true } },
        team2: { select: { name: true } },
        weather: { include: { hourly: { orderBy: { localTime: 'asc' } } } },
      },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const w = match.weather[0] ?? null;
    if (!w) {
      return {
        matchId: match.id,
        matchDate: match.matchDate.toISOString().slice(0, 10),
        startDatetime: match.startDatetime,
        venue: match.venue,
        available: false,
        message:
          match.matchStatus === 'SCHEDULED'
            ? 'Forecast not yet available.'
            : 'No weather record stored for this match yet.',
        weather: null,
        indicators: null,
        hourly: [],
      };
    }

    return {
      matchId: match.id,
      matchDate: match.matchDate.toISOString().slice(0, 10),
      startDatetime: match.startDatetime,
      teams: `${match.team1.name} vs ${match.team2.name}`,
      format: match.format,
      venue: match.venue,
      available: true,
      weather: w,
      indicators: computeIndicators(w),
      hourly: w.hourly,
    };
  }

  async getMatchHourlyWeather(matchId: number) {
    const res = await this.getMatchWeather(matchId);
    return {
      matchId: res.matchId,
      available: res.available,
      dataType: res.weather?.dataType ?? null,
      sourceName: res.weather?.sourceName ?? null,
      timezone: res.weather?.timezone ?? null,
      hourly: res.hourly,
    };
  }

  async getUpcomingForecasts() {
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    const matches = await this.prisma.match.findMany({
      where: {
        isLive: false,
        winnerId: null,
        resultType: null,
        NOT: { matchStatus: { in: ['Abandoned', 'Cancelled', 'Postponed', 'Finished', 'Completed'] } },
        matchDate: { gte: todayUtc },
      },
      include: {
        team1: { select: { id: true, name: true } },
        team2: { select: { id: true, name: true } },
        venue: { select: { id: true, name: true, city: true, country: true, latitude: true, longitude: true, coordinateVerified: true } },
        weather: true,
      },
      orderBy: [{ startDatetime: 'asc' }, { matchDate: 'asc' }],
      take: 25,
    });

    return {
      count: matches.length,
      data: matches.map((m) => {
        const w = m.weather[0] ?? null;
        return {
          matchId: m.id,
          matchDate: m.matchDate.toISOString().slice(0, 10),
          startDatetime: m.startDatetime,
          format: m.format,
          team1: m.team1.name,
          team2: m.team2.name,
          venue: m.venue,
          forecastAvailable: Boolean(w),
          statusLabel: w ? 'Forecast available' : 'Forecast not yet available.',
          forecast: w
            ? {
                temperatureC: w.temperatureC,
                tempMinC: w.tempMinC,
                tempMaxC: w.tempMaxC,
                precipProbPct: w.precipProbPct,
                precipitationMm: w.precipitationMm,
                windSpeedKmh: w.windSpeedKmh,
                relativeHumidityPct: w.relativeHumidityPct,
                cloudCoverPct: w.cloudCoverPct,
                weatherCode: w.weatherCode,
                sourceName: w.sourceName,
                retrievedAt: w.retrievedAt,
                indicators: computeIndicators(w),
              }
            : null,
        };
      }),
    };
  }

  async getVenueWeatherHistory(venueId: number, format?: string, year?: number) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw new NotFoundException(`Venue ${venueId} not found`);

    const records = await this.prisma.matchWeather.findMany({
      where: {
        venueId,
        ...(format || year
          ? {
              match: {
                ...(format ? { format: { equals: format, mode: 'insensitive' } } : {}),
                ...(year
                  ? {
                      matchDate: {
                        gte: new Date(Date.UTC(year, 0, 1)),
                        lt: new Date(Date.UTC(year + 1, 0, 1)),
                      },
                    }
                  : {}),
              },
            }
          : {}),
      },
      include: {
        match: {
          select: {
            id: true,
            format: true,
            matchDate: true,
            team1: { select: { name: true } },
            team2: { select: { name: true } },
          },
        },
      },
      orderBy: { weatherDate: 'desc' },
      take: 100,
    });

    return {
      venue,
      disclaimer:
        'Historical weather uses Open-Meteo ERA5 reanalysis (modelled grid data) and upcoming uses Open-Meteo Forecast — not inside-stadium sensor readings.',
      summary: {
        totalRecords: records.length,
        avgTempC: avg(records.map((r) => r.temperatureC)),
        avgHumidityPct: avg(records.map((r) => r.relativeHumidityPct)),
        totalPrecipitationMm: sum(records.map((r) => r.precipitationMm)),
        rainyMatches: records.filter((r) => (r.precipitationMm ?? r.rainMm ?? 0) >= 1).length,
        avgWindSpeedKmh: avg(records.map((r) => r.windSpeedKmh)),
      },
      records,
    };
  }

  async getVenueWeatherTrends(venueId: number, format?: string) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw new NotFoundException(`Venue ${venueId} not found`);

    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const monthly = await this.prisma.$queryRaw<
      Array<{
        month: string;
        matches: bigint;
        avgTempC: number | null;
        avgHumidityPct: number | null;
        totalRainMm: number | null;
        avgWindKmh: number | null;
      }>
    >(Prisma.sql`
      SELECT
        TO_CHAR(mw.weather_date, 'YYYY-MM') AS "month",
        COUNT(*) AS "matches",
        ROUND(AVG(mw.temperature_c)::numeric, 2)::float AS "avgTempC",
        ROUND(AVG(mw.relative_humidity_pct)::numeric, 2)::float AS "avgHumidityPct",
        ROUND(COALESCE(SUM(mw.precipitation_mm), 0)::numeric, 2)::float AS "totalRainMm",
        ROUND(AVG(mw.wind_speed_kmh)::numeric, 2)::float AS "avgWindKmh"
      FROM match_weather mw
      JOIN matches m ON m.id = mw.match_id
      WHERE mw.venue_id = ${venueId} ${formatSql}
      GROUP BY TO_CHAR(mw.weather_date, 'YYYY-MM')
      ORDER BY "month" ASC
    `);

    return {
      venue,
      monthlyTrends: monthly.map((r) => ({ ...r, matches: Number(r.matches) })),
    };
  }

  // ==================== PITCH INTELLIGENCE (SEPARATE FROM WEATHER) ====================

  private async getHistoricalVenueTendencies(venueId: number, format?: string) {
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const [innStats, batFirstStats, formatBreakdown] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          inningsNumber: number;
          inningsCount: bigint;
          avgRuns: number | null;
          avgWickets: number | null;
        }>
      >(Prisma.sql`
        SELECT
          mi.innings_number AS "inningsNumber",
          COUNT(*) AS "inningsCount",
          ROUND(AVG(mi.total_runs)::numeric, 2)::float AS "avgRuns",
          ROUND(AVG(mi.total_wickets)::numeric, 2)::float AS "avgWickets"
        FROM match_innings mi
        JOIN matches m ON m.id = mi.match_id
        WHERE m.venue_id = ${venueId} AND mi.innings_number IN (1, 2) ${formatSql}
        GROUP BY mi.innings_number
        ORDER BY mi.innings_number ASC
      `),
      this.prisma.$queryRaw<
        Array<{
          completedMatches: bigint;
          batFirstWins: bigint;
          chaseWins: bigint;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(DISTINCT m.id) AS "completedMatches",
          COUNT(DISTINCT m.id) FILTER (
            WHERE m.winner_id IS NOT NULL AND m.winner_id = mi1.batting_team_id
          ) AS "batFirstWins",
          COUNT(DISTINCT m.id) FILTER (
            WHERE m.winner_id IS NOT NULL AND m.winner_id = mi2.batting_team_id
          ) AS "chaseWins"
        FROM matches m
        LEFT JOIN match_innings mi1 ON mi1.match_id = m.id AND mi1.innings_number = 1
        LEFT JOIN match_innings mi2 ON mi2.match_id = m.id AND mi2.innings_number = 2
        WHERE m.venue_id = ${venueId} AND m.winner_id IS NOT NULL ${formatSql}
      `),
      this.prisma.$queryRaw<
        Array<{
          format: string;
          matches: bigint;
          avgScore: number | null;
          avgWickets: number | null;
        }>
      >(Prisma.sql`
        SELECT
          m.format,
          COUNT(DISTINCT m.id) AS "matches",
          ROUND(AVG(mi.total_runs)::numeric, 2)::float AS "avgScore",
          ROUND(AVG(mi.total_wickets)::numeric, 2)::float AS "avgWickets"
        FROM match_innings mi
        JOIN matches m ON m.id = mi.match_id
        WHERE m.venue_id = ${venueId}
        GROUP BY m.format
        ORDER BY "matches" DESC
      `),
    ]);

    const inn1 = innStats.find((i) => i.inningsNumber === 1);
    const inn2 = innStats.find((i) => i.inningsNumber === 2);
    const bf = batFirstStats[0];
    const completed = Number(bf?.completedMatches || 0);
    const batFirstWins = Number(bf?.batFirstWins || 0);
    const chaseWins = Number(bf?.chaseWins || 0);

    return {
      label: 'Historical venue scoring pattern (calculated from match_innings; NOT an official pitch report)',
      avgFirstInningsScore: inn1?.avgRuns ?? null,
      avgSecondInningsScore: inn2?.avgRuns ?? null,
      avgFirstInningsWickets: inn1?.avgWickets ?? null,
      avgSecondInningsWickets: inn2?.avgWickets ?? null,
      completedMatchesWithWinner: completed,
      battingFirstWinPct: completed > 0 ? Number(((batFirstWins / completed) * 100).toFixed(2)) : null,
      chasingWinPct: completed > 0 ? Number(((chaseWins / completed) * 100).toFixed(2)) : null,
      byFormat: formatBreakdown.map((f) => ({ ...f, matches: Number(f.matches) })),
    };
  }

  async listPitchReports(venueId?: number, matchId?: number, verifiedOnly?: boolean) {
    const reports = await this.prisma.pitchReport.findMany({
      where: {
        ...(venueId ? { venueId } : {}),
        ...(matchId ? { matchId } : {}),
        ...(verifiedOnly ? { isVerified: true } : {}),
      },
      include: {
        venue: { select: { id: true, name: true, city: true, country: true } },
        match: {
          select: {
            id: true,
            matchDate: true,
            format: true,
            team1: { select: { name: true } },
            team2: { select: { name: true } },
          },
        },
      },
      orderBy: [{ isVerified: 'desc' }, { reportDate: 'desc' }],
      take: 100,
    });
    return { data: reports };
  }

  async getMatchPitchIntelligence(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { venue: { select: { id: true, name: true, city: true, country: true } } },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const reports = await this.prisma.pitchReport.findMany({
      where: { matchId },
      orderBy: [{ isVerified: 'desc' }, { reportDate: 'desc' }],
    });

    const historicalVenueTendencies = match.venueId
      ? await this.getHistoricalVenueTendencies(match.venueId, match.format)
      : null;

    return {
      matchId,
      venue: match.venue,
      verifiedPitchReports: reports.filter((r) => r.isVerified),
      unverifiedPitchReports: reports.filter((r) => !r.isVerified),
      pitchReportStatus:
        reports.some((r) => r.isVerified)
          ? 'Verified pitch report available'
          : reports.length > 0
            ? 'Unverified pitch report submitted'
            : 'No verified pitch report available for this match',
      historicalVenueTendencies,
    };
  }

  async getVenuePitchIntelligence(venueId: number, format?: string) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw new NotFoundException(`Venue ${venueId} not found`);

    const [reports, historicalVenueTendencies] = await Promise.all([
      this.prisma.pitchReport.findMany({
        where: { venueId },
        orderBy: [{ isVerified: 'desc' }, { reportDate: 'desc' }],
      }),
      this.getHistoricalVenueTendencies(venueId, format),
    ]);

    return {
      venue,
      verifiedPitchReports: reports.filter((r) => r.isVerified),
      unverifiedPitchReports: reports.filter((r) => !r.isVerified),
      historicalVenueTendencies,
    };
  }

  async createPitchReport(dto: CreatePitchReportDto) {
    const venue = await this.prisma.venue.findUnique({ where: { id: dto.venueId } });
    if (!venue) throw new NotFoundException(`Venue ${dto.venueId} not found`);
    if (dto.matchId) {
      const m = await this.prisma.match.findUnique({ where: { id: dto.matchId } });
      if (!m) throw new NotFoundException(`Match ${dto.matchId} not found`);
    }
    const verified = Boolean(dto.isVerified && dto.sourceUrl);
    return this.prisma.pitchReport.create({
      data: {
        matchId: dto.matchId ?? null,
        venueId: dto.venueId,
        reportDate: new Date(dto.reportDate),
        pitchType: dto.pitchType ?? null,
        surfaceDescription: dto.surfaceDescription ?? null,
        grassCoverage: dto.grassCoverage ?? null,
        moistureInfo: dto.moistureInfo ?? null,
        expectedPaceBounce: dto.expectedPaceBounce ?? null,
        spinObservations: dto.spinObservations ?? null,
        boundaryDimensions: dto.boundaryDimensions ?? null,
        sourceUrl: dto.sourceUrl ?? null,
        publisher: dto.publisher ?? null,
        isVerified: verified,
        verifiedAt: verified ? new Date() : null,
      },
    });
  }

  async updatePitchReport(id: number, dto: UpdatePitchReportDto) {
    const existing = await this.prisma.pitchReport.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Pitch report ${id} not found`);
    if (dto.isVerified && !(dto.sourceUrl ?? existing.sourceUrl)) {
      throw new BadRequestException('A verified pitch report requires a sourceUrl');
    }
    return this.prisma.pitchReport.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.isVerified !== undefined ? { verifiedAt: dto.isVerified ? new Date() : null } : {}),
      },
    });
  }

  async setPitchReportVerification(id: number, isVerified: boolean) {
    const existing = await this.prisma.pitchReport.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Pitch report ${id} not found`);
    if (isVerified && !existing.sourceUrl) {
      throw new BadRequestException('Cannot mark pitch report verified without a sourceUrl');
    }
    return this.prisma.pitchReport.update({
      where: { id },
      data: { isVerified, verifiedAt: isVerified ? new Date() : null },
    });
  }
}
