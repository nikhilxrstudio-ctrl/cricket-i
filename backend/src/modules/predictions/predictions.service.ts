import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { WeatherService } from '../weather/weather.service';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export interface PreviousDayWeather {
  date: string;
  temperatureC: number | null;
  relativeHumidityPct: number | null;
  precipitationMm: number | null;
  windSpeedKmh: number | null;
  cloudCoverPct: number | null;
  source: string;
  dataType: string;
}

interface MlWeightsArtifact {
  modelVersion: string;
  trainedAt: string;
  totalDecidedMatches: number;
  t20OutOfSampleMetrics?: { accuracy?: number; logLoss?: number; samples?: number } | null;
  outOfSampleMetrics?: { accuracy?: number; logLoss?: number; samples?: number } | null;
  features: string[];
  mean: number[];
  std: number[];
  weights: number[];
  bias: number;
}

@Injectable()
export class PredictionsService {
  private readonly logger = new Logger(PredictionsService.name);
  private readonly prevWeatherCache = new Map<string, PreviousDayWeather[]>();
  private mlWeightsCache: MlWeightsArtifact | null | undefined = undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly weatherService: WeatherService,
  ) {}

  private loadMlWeights(): MlWeightsArtifact | null {
    if (this.mlWeightsCache !== undefined) return this.mlWeightsCache;
    const candidates = [
      path.resolve(process.cwd(), 'data/models/match_winner_weights.json'),
      path.resolve(process.cwd(), '../data/models/match_winner_weights.json'),
      path.resolve(__dirname, '../../../../data/models/match_winner_weights.json'),
    ];
    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) {
          const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as MlWeightsArtifact;
          if (Array.isArray(parsed.features) && Array.isArray(parsed.weights) && parsed.features.length === parsed.weights.length) {
            this.mlWeightsCache = parsed;
            this.logger.log(`Loaded trained ML weights ${parsed.modelVersion} (${parsed.totalDecidedMatches} matches) from ${p}`);
            return parsed;
          }
        }
      } catch (err) {
        this.logger.warn(`Failed reading ML weights at ${p}: ${(err as Error).message}`);
      }
    }
    this.mlWeightsCache = null;
    return null;
  }

  private predictWithTrainedMl(featureMap: Record<string, number>): {
    p1: number;
    p2: number;
    modelVersion: string;
    totalDecidedMatches: number;
    t20AccuracyPct: number | null;
  } | null {
    const artifact = this.loadMlWeights();
    if (!artifact) return null;
    let z = artifact.bias;
    for (let i = 0; i < artifact.features.length; i += 1) {
      const name = artifact.features[i];
      const raw = featureMap[name] ?? 0;
      const mean = artifact.mean[i] ?? 0;
      const std = artifact.std[i] && Math.abs(artifact.std[i]) > 1e-8 ? artifact.std[i] : 1;
      z += ((raw - mean) / std) * artifact.weights[i];
    }
    z = clamp(z, -30, 30);
    const p1 = Number((sigmoid(z) * 100).toFixed(1));
    const p2 = Number((100 - p1).toFixed(1));
    const t20Acc = artifact.t20OutOfSampleMetrics?.accuracy ?? artifact.outOfSampleMetrics?.accuracy ?? null;
    return {
      p1,
      p2,
      modelVersion: artifact.modelVersion,
      totalDecidedMatches: artifact.totalDecidedMatches,
      t20AccuracyPct: t20Acc !== null ? Number((t20Acc * 100).toFixed(1)) : null,
    };
  }

  private async computeTeamForm(teamId: number, format: string, asOfDate: Date) {
    const twelveMonthsAgo = new Date(asOfDate);
    twelveMonthsAgo.setUTCFullYear(twelveMonthsAgo.getUTCFullYear() - 1);

    const matches = await this.prisma.match.findMany({
      where: {
        matchDate: { lt: asOfDate, gte: twelveMonthsAgo },
        OR: [{ team1Id: teamId }, { team2Id: teamId }],
        innings: { some: {} },
      },
      include: {
        team1: { select: { id: true, name: true } },
        team2: { select: { id: true, name: true } },
        innings: {
          select: { inningsNumber: true, battingTeamId: true, bowlingTeamId: true, totalRuns: true, totalWickets: true },
        },
      },
      orderBy: { matchDate: 'desc' },
      take: 60,
    });

    const formatMatches = matches.filter((m) => m.format.toLowerCase() === format.toLowerCase());
    const pool = formatMatches.length >= 3 ? formatMatches : matches;
    const usingFormatFallback = formatMatches.length < 3 && matches.length > 0;

    const summarize = (list: typeof pool) => {
      let wins = 0;
      let losses = 0;
      let tiesOrNr = 0;
      let batFirstMatches = 0;
      let batFirstWins = 0;
      let chaseMatches = 0;
      let chaseWins = 0;
      const runsScored: number[] = [];
      const wicketsLost: number[] = [];
      const runsConceded: number[] = [];
      const wicketsTaken: number[] = [];
      const chronological: Array<{ matchId: number; date: string; format: string; opponent: string; result: 'W' | 'L' | 'NR' }> = [];

      for (const m of list) {
        const opp = m.team1Id === teamId ? m.team2.name : m.team1.name;
        let res: 'W' | 'L' | 'NR' = 'NR';
        if (m.winnerId === teamId) {
          wins += 1;
          res = 'W';
        } else if (m.winnerId !== null) {
          losses += 1;
          res = 'L';
        } else {
          tiesOrNr += 1;
        }
        chronological.push({
          matchId: m.id,
          date: m.matchDate.toISOString().slice(0, 10),
          format: m.format,
          opponent: opp,
          result: res,
        });

        const inn1 = m.innings.find((i) => i.inningsNumber === 1);
        const inn2 = m.innings.find((i) => i.inningsNumber === 2);
        if (inn1?.battingTeamId === teamId) {
          batFirstMatches += 1;
          if (m.winnerId === teamId) batFirstWins += 1;
        } else if (inn2?.battingTeamId === teamId) {
          chaseMatches += 1;
          if (m.winnerId === teamId) chaseWins += 1;
        }

        for (const inn of m.innings) {
          if (inn.battingTeamId === teamId) {
            runsScored.push(inn.totalRuns);
            wicketsLost.push(inn.totalWickets);
          } else if (inn.bowlingTeamId === teamId) {
            runsConceded.push(inn.totalRuns);
            wicketsTaken.push(inn.totalWickets);
          }
        }
      }

      const decided = wins + losses;
      const mean = (arr: number[]) => (arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null);
      return {
        played: list.length,
        wins,
        losses,
        tiesOrNr,
        winPct: decided > 0 ? Number(((wins / decided) * 100).toFixed(2)) : null,
        battingFirst: {
          matches: batFirstMatches,
          wins: batFirstWins,
          winPct: batFirstMatches > 0 ? Number(((batFirstWins / batFirstMatches) * 100).toFixed(2)) : null,
        },
        chasing: {
          matches: chaseMatches,
          wins: chaseWins,
          winPct: chaseMatches > 0 ? Number(((chaseWins / chaseMatches) * 100).toFixed(2)) : null,
        },
        avgRunsScored: mean(runsScored),
        avgWicketsLost: mean(wicketsLost),
        avgRunsConceded: mean(runsConceded),
        avgWicketsTaken: mean(wicketsTaken),
        highestTotal: runsScored.length > 0 ? Math.max(...runsScored) : null,
        lowestTotal: runsScored.length > 0 ? Math.min(...runsScored) : null,
        recentResults: chronological.reverse(),
      };
    };

    return {
      effectiveFormat: usingFormatFallback ? 'All Formats (fallback)' : format,
      usingFormatFallback,
      dateRange: {
        from: twelveMonthsAgo.toISOString().slice(0, 10),
        to: asOfDate.toISOString().slice(0, 10),
      },
      last5: summarize(pool.slice(0, 5)),
      last10: summarize(pool.slice(0, 10)),
      last12Months: summarize(pool),
    };
  }

  private async computeSquadForm(teamId: number, matchId: number, format: string, asOfDate: Date) {
    const confirmedLineups = await this.prisma.matchLineup.findMany({
      where: { matchId, teamId },
      include: { player: { select: { id: true, name: true, fullName: true } } },
    });

    const lineupStatus = confirmedLineups.length >= 6 ? 'Confirmed XI' : 'Provisional Squad (Recent Players)';
    let candidatePlayerIds: number[] = confirmedLineups.map((l) => l.playerId);

    if (candidatePlayerIds.length < 6) {
      const recentPlayers = await this.prisma.$queryRaw<Array<{ playerId: number }>>(Prisma.sql`
        SELECT pms.player_id AS "playerId"
        FROM player_match_statistics pms
        JOIN matches m ON m.id = pms.match_id
        WHERE pms.team_id = ${teamId}
          AND m.match_date < ${asOfDate}
        GROUP BY pms.player_id
        ORDER BY MAX(m.match_date) DESC, COUNT(*) DESC
        LIMIT 11
      `);
      candidatePlayerIds = recentPlayers.map((r) => r.playerId);
    }

    if (candidatePlayerIds.length === 0) {
      return {
        lineupStatus: 'Unknown Availability',
        playerCount: 0,
        battingStrengthScore: null as number | null,
        bowlingStrengthScore: null as number | null,
        keyBatters: [] as Array<Record<string, unknown>>,
        keyBowlers: [] as Array<Record<string, unknown>>,
      };
    }

    const [batRows, bowlRows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          playerId: number;
          name: string;
          innings: bigint;
          runs: bigint;
          balls: bigint;
          dismissals: bigint;
        }>
      >(Prisma.sql`
        SELECT
          p.id AS "playerId",
          COALESCE(p.full_name, p.name) AS name,
          COUNT(*) AS innings,
          COALESCE(SUM(bc.runs), 0) AS runs,
          COALESCE(SUM(bc.balls_faced), 0) AS balls,
          COUNT(*) FILTER (WHERE bc.is_out = true) AS dismissals
        FROM batting_scorecards bc
        JOIN matches m ON m.id = bc.match_id
        JOIN players p ON p.id = bc.player_id
        WHERE bc.player_id IN (${Prisma.join(candidatePlayerIds)})
          AND m.match_date < ${asOfDate}
        GROUP BY p.id, p.name, p.full_name
        ORDER BY runs DESC
        LIMIT 6
      `),
      this.prisma.$queryRaw<
        Array<{
          playerId: number;
          name: string;
          innings: bigint;
          wickets: bigint;
          runsConceded: bigint;
          legalBalls: bigint;
        }>
      >(Prisma.sql`
        SELECT
          p.id AS "playerId",
          COALESCE(p.full_name, p.name) AS name,
          COUNT(*) AS innings,
          COALESCE(SUM(bs.wickets), 0) AS wickets,
          COALESCE(SUM(bs.runs_conceded), 0) AS "runsConceded",
          COALESCE(SUM(bs.legal_balls), 0) AS "legalBalls"
        FROM bowling_scorecards bs
        JOIN matches m ON m.id = bs.match_id
        JOIN players p ON p.id = bs.player_id
        WHERE bs.player_id IN (${Prisma.join(candidatePlayerIds)})
          AND m.match_date < ${asOfDate}
        GROUP BY p.id, p.name, p.full_name
        ORDER BY wickets DESC
        LIMIT 6
      `),
    ]);

    const keyBatters = batRows.map((r) => {
      const runs = Number(r.runs);
      const balls = Number(r.balls);
      const outs = Number(r.dismissals);
      return {
        playerId: r.playerId,
        name: r.name,
        innings: Number(r.innings),
        runs,
        average: outs > 0 ? Number((runs / outs).toFixed(2)) : null,
        strikeRate: balls > 0 ? Number(((runs / balls) * 100).toFixed(2)) : null,
      };
    });

    const keyBowlers = bowlRows.map((r) => {
      const wkts = Number(r.wickets);
      const runs = Number(r.runsConceded);
      const lb = Number(r.legalBalls);
      return {
        playerId: r.playerId,
        name: r.name,
        innings: Number(r.innings),
        wickets: wkts,
        economy: lb > 0 ? Number((runs / (lb / 6)).toFixed(2)) : null,
        average: wkts > 0 ? Number((runs / wkts).toFixed(2)) : null,
      };
    });

    const avgBat = keyBatters.filter((b) => b.average !== null).map((b) => b.average as number);
    const avgEcon = keyBowlers.filter((b) => b.economy !== null).map((b) => b.economy as number);

    return {
      lineupStatus,
      playerCount: candidatePlayerIds.length,
      battingStrengthScore: avgBat.length > 0 ? Number((avgBat.reduce((a, b) => a + b, 0) / avgBat.length).toFixed(2)) : null,
      bowlingStrengthScore: avgEcon.length > 0 ? Number((avgEcon.reduce((a, b) => a + b, 0) / avgEcon.length).toFixed(2)) : null,
      keyBatters,
      keyBowlers,
    };
  }

  private async computeHeadToHead(team1Id: number, team2Id: number, venueId: number | null, format: string, asOfDate: Date) {
    const h2h = await this.prisma.match.findMany({
      where: {
        matchDate: { lt: asOfDate },
        innings: { some: {} },
        OR: [
          { team1Id, team2Id },
          { team1Id: team2Id, team2Id: team1Id },
        ],
      },
      include: {
        winner: { select: { id: true, name: true } },
        venue: { select: { name: true } },
      },
      orderBy: { matchDate: 'desc' },
      take: 25,
    });

    const summarize = (list: typeof h2h) => {
      const t1Wins = list.filter((m) => m.winnerId === team1Id).length;
      const t2Wins = list.filter((m) => m.winnerId === team2Id).length;
      const tiesOrNr = list.length - t1Wins - t2Wins;
      return { total: list.length, team1Wins: t1Wins, team2Wins: t2Wins, tiesOrNr };
    };

    const sameFormat = h2h.filter((m) => m.format.toLowerCase() === format.toLowerCase());
    const atVenue = venueId ? h2h.filter((m) => m.venueId === venueId) : [];

    return {
      overall: summarize(h2h),
      last5: summarize(h2h.slice(0, 5)),
      last10: summarize(h2h.slice(0, 10)),
      sameFormat: summarize(sameFormat),
      atVenue: summarize(atVenue),
      lastMeeting: h2h[0]
        ? {
            matchId: h2h[0].id,
            date: h2h[0].matchDate.toISOString().slice(0, 10),
            format: h2h[0].format,
            winner: h2h[0].winner?.name ?? h2h[0].resultType ?? 'No result',
            venue: h2h[0].venue?.name ?? null,
          }
        : null,
      recentMeetings: h2h.slice(0, 10).map((m) => ({
        matchId: m.id,
        date: m.matchDate.toISOString().slice(0, 10),
        format: m.format,
        winner: m.winner?.name ?? m.resultType ?? 'No result',
        venue: m.venue?.name ?? null,
      })),
    };
  }

  private async getPrevious3DaysWeather(
    venue: { id: number; latitude: number | null; longitude: number | null } | null,
    matchDate: Date,
  ): Promise<PreviousDayWeather[]> {
    if (!venue || venue.latitude === null || venue.longitude === null) return [];

    const matchDateStr = matchDate.toISOString().slice(0, 10);
    const cacheKey = `${venue.id}:${matchDateStr}`;
    if (this.prevWeatherCache.has(cacheKey)) {
      return this.prevWeatherCache.get(cacheKey)!;
    }

    const d3 = new Date(matchDate);
    d3.setUTCDate(d3.getUTCDate() - 3);
    const d1 = new Date(matchDate);
    d1.setUTCDate(d1.getUTCDate() - 1);

    const startStr = d3.toISOString().slice(0, 10);
    const endStr = d1.toISOString().slice(0, 10);
    const today = new Date();
    const daysBehindToday = Math.floor((today.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
    const useArchive = daysBehindToday >= 5;
    const baseUrl = useArchive ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
    const dataType = useArchive ? 'historical_reanalysis' : 'recent_modelled_analysis';

    try {
      const url = `${baseUrl}?latitude=${venue.latitude}&longitude=${venue.longitude}&start_date=${startStr}&end_date=${endStr}&daily=temperature_2m_mean,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_mean,cloud_cover_mean&timezone=auto`;
      const resp = await fetch(url);
      if (!resp.ok) return [];
      const json = (await resp.json()) as { daily?: Record<string, Array<number | string | null>> };
      const d = json.daily || {};
      const dates = (d.time as string[]) || [];
      const tMean = (d.temperature_2m_mean as Array<number | null>) || [];
      const hMean = (d.relative_humidity_2m_mean as Array<number | null>) || [];
      const pSum = (d.precipitation_sum as Array<number | null>) || [];
      const wMean = (d.wind_speed_10m_mean as Array<number | null>) || [];
      const cMean = (d.cloud_cover_mean as Array<number | null>) || [];

      const out: PreviousDayWeather[] = dates.map((dt, i) => ({
        date: dt,
        temperatureC: typeof tMean[i] === 'number' ? Number(tMean[i]!.toFixed(2)) : null,
        relativeHumidityPct: typeof hMean[i] === 'number' ? Number(hMean[i]!.toFixed(2)) : null,
        precipitationMm: typeof pSum[i] === 'number' ? Number(pSum[i]!.toFixed(2)) : null,
        windSpeedKmh: typeof wMean[i] === 'number' ? Number(wMean[i]!.toFixed(2)) : null,
        cloudCoverPct: typeof cMean[i] === 'number' ? Number(cMean[i]!.toFixed(2)) : null,
        source: useArchive ? 'open-meteo-archive' : 'open-meteo-forecast',
        dataType,
      }));
      this.prevWeatherCache.set(cacheKey, out);
      return out;
    } catch {
      return [];
    }
  }

  private computeModelScore(inputs: {
    t1FormWinPct: number | null;
    t2FormWinPct: number | null;
    t1BatAvg: number | null;
    t2BatAvg: number | null;
    t1BowlEcon: number | null;
    t2BowlEcon: number | null;
    h2hT1Wins: number;
    h2hT2Wins: number;
    h2hTotal: number;
    venueBatFirstWinPct: number | null;
    tossWinnerId: number | null;
    tossDecision: string | null;
    team1Id: number;
    team2Id: number;
    hasVerifiedPitch: boolean;
    rainRiskLevel: string | null;
  }) {
    const factors: Array<{
      factorName: string;
      factorValue: string;
      factorWeight: number;
      factorContribution: number;
      sourceReferences: string;
      explanation: string;
    }> = [];

    // 1. Team recent form (weight 0.25)
    const f1 = inputs.t1FormWinPct ?? 50;
    const f2 = inputs.t2FormWinPct ?? 50;
    const formDiff = clamp((f1 - f2) / 100, -1, 1);
    const formContrib = Number((formDiff * 0.25).toFixed(4));
    factors.push({
      factorName: 'Team Recent Form (12m)',
      factorValue: `${f1.toFixed(1)}% vs ${f2.toFixed(1)}%`,
      factorWeight: 0.25,
      factorContribution: formContrib,
      sourceReferences: 'PostgreSQL matches (last 12 months)',
      explanation:
        inputs.t1FormWinPct !== null && inputs.t2FormWinPct !== null
          ? `Win rate comparison: ${f1.toFixed(1)}% vs ${f2.toFixed(1)}%.`
          : 'Limited recent match sample for one or both teams.',
    });

    // 2. Squad Batting & Bowling Strength (weight 0.35)
    const batDiff =
      inputs.t1BatAvg !== null && inputs.t2BatAvg !== null ? clamp((inputs.t1BatAvg - inputs.t2BatAvg) / 25, -1, 1) : 0;
    const bowlDiff =
      inputs.t1BowlEcon !== null && inputs.t2BowlEcon !== null ? clamp((inputs.t2BowlEcon - inputs.t1BowlEcon) / 3, -1, 1) : 0;
    const squadSignal = (batDiff + bowlDiff) / 2;
    const squadContrib = Number((squadSignal * 0.35).toFixed(4));
    factors.push({
      factorName: 'Squad Batting & Bowling Form',
      factorValue: `Bat Avg ${inputs.t1BatAvg ?? 'N/A'} vs ${inputs.t2BatAvg ?? 'N/A'} | Econ ${inputs.t1BowlEcon ?? 'N/A'} vs ${inputs.t2BowlEcon ?? 'N/A'}`,
      factorWeight: 0.35,
      factorContribution: squadContrib,
      sourceReferences: 'batting_scorecards + bowling_scorecards',
      explanation: 'Combines key squad batting averages and bowling economy rates.',
    });

    // 3. Head-to-Head (weight 0.15)
    const h2hDiff =
      inputs.h2hTotal > 0 ? clamp((inputs.h2hT1Wins - inputs.h2hT2Wins) / Math.max(3, inputs.h2hTotal), -1, 1) : 0;
    const h2hContrib = Number((h2hDiff * 0.15).toFixed(4));
    factors.push({
      factorName: 'Head-to-Head Record',
      factorValue: `${inputs.h2hT1Wins}-${inputs.h2hT2Wins} (${inputs.h2hTotal} matches)`,
      factorWeight: 0.15,
      factorContribution: h2hContrib,
      sourceReferences: 'PostgreSQL historical H2H matches',
      explanation:
        inputs.h2hTotal > 0
          ? `Historical meetings: ${inputs.h2hT1Wins} wins vs ${inputs.h2hT2Wins} wins across ${inputs.h2hTotal} matches.`
          : 'No prior head-to-head meetings in imported dataset.',
    });

    // 4. Venue & Toss Alignment (weight 0.15)
    let venueSignal = 0;
    if (inputs.tossWinnerId && inputs.tossDecision && inputs.venueBatFirstWinPct !== null) {
      const batFirstEdge = (inputs.venueBatFirstWinPct - 50) / 50;
      const t1BatsFirst =
        (inputs.tossWinnerId === inputs.team1Id && inputs.tossDecision === 'bat') ||
        (inputs.tossWinnerId === inputs.team2Id && inputs.tossDecision === 'field');
      venueSignal = t1BatsFirst ? batFirstEdge : -batFirstEdge;
    }
    const venueContrib = Number((venueSignal * 0.15).toFixed(4));
    factors.push({
      factorName: 'Venue Historical Trends & Toss Context',
      factorValue: `Bat-first win ${inputs.venueBatFirstWinPct ?? 'N/A'}% | Toss: ${inputs.tossDecision ?? 'Pending'}`,
      factorWeight: 0.15,
      factorContribution: venueContrib,
      sourceReferences: 'match_innings at venue',
      explanation: inputs.tossWinnerId
        ? 'Toss completed; aligned batting-first/chasing choice with venue historical win rate.'
        : 'Toss not yet completed; venue historical tendency shown as context without biasing either team.',
    });

    // 5. Weather & Pitch Context (weight 0.10)
    factors.push({
      factorName: 'Weather & Verified Pitch Context',
      factorValue: `Rain Risk: ${inputs.rainRiskLevel ?? 'unavailable'} | Verified Pitch: ${inputs.hasVerifiedPitch ? 'Yes' : 'Not available'}`,
      factorWeight: 0.1,
      factorContribution: 0,
      sourceReferences: 'Open-Meteo + pitch_reports',
      explanation:
        inputs.rainRiskLevel === 'high'
          ? 'High precipitation risk increases match uncertainty and lowers prediction confidence.'
          : 'Weather & pitch availability factored into prediction confidence.',
    });

    const totalLogit = (formContrib + squadContrib + h2hContrib + venueContrib) * 2.2;
    const p1 = Number((sigmoid(totalLogit) * 100).toFixed(1));
    const p2 = Number((100 - p1).toFixed(1));

    // Baseline model: simple 12m win rate logistic
    const baseLogit = formDiff * 1.4;
    const baseP1 = Number((sigmoid(baseLogit) * 100).toFixed(1));

    return { p1, p2, baseP1, factors };
  }

  async generatePrediction(matchId: number, force = false) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        team1: true,
        team2: true,
        venue: true,
        competition: true,
        lineups: true,
      },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const now = new Date();
    const [t1Form, t2Form, t1Squad, t2Squad, h2h, pitchInfo, matchWeather, prev3Days] = await Promise.all([
      this.computeTeamForm(match.team1Id, match.format, now),
      this.computeTeamForm(match.team2Id, match.format, now),
      this.computeSquadForm(match.team1Id, match.id, match.format, now),
      this.computeSquadForm(match.team2Id, match.id, match.format, now),
      this.computeHeadToHead(match.team1Id, match.team2Id, match.venueId, match.format, now),
      this.weatherService.getMatchPitchIntelligence(match.id),
      this.weatherService.getMatchWeather(match.id),
      this.getPrevious3DaysWeather(match.venue, match.matchDate),
    ]);

    const stage = match.tossWinnerId
      ? 'toss_completed'
      : t1Squad.lineupStatus === 'Confirmed XI' && t2Squad.lineupStatus === 'Confirmed XI'
        ? 'xi_confirmed'
        : 'early';

    const missingData: string[] = [];
    if (t1Form.last12Months.played < 3) missingData.push(`${match.team1.name} has fewer than 3 historical matches`);
    if (t2Form.last12Months.played < 3) missingData.push(`${match.team2.name} has fewer than 3 historical matches`);
    if (t1Squad.lineupStatus !== 'Confirmed XI') missingData.push('Confirmed playing XI not yet announced');
    if (!match.tossWinnerId) missingData.push('Toss not yet completed');
    if (!matchWeather.available) missingData.push('Match-day weather forecast unavailable');
    if (pitchInfo.verifiedPitchReports.length === 0) missingData.push('Verified match pitch report unavailable');

    const insufficientData = t1Form.last12Months.played < 2 && t2Form.last12Months.played < 2;
    const heuristic = this.computeModelScore({
      t1FormWinPct: t1Form.last12Months.winPct,
      t2FormWinPct: t2Form.last12Months.winPct,
      t1BatAvg: t1Squad.battingStrengthScore,
      t2BatAvg: t2Squad.battingStrengthScore,
      t1BowlEcon: t1Squad.bowlingStrengthScore,
      t2BowlEcon: t2Squad.bowlingStrengthScore,
      h2hT1Wins: h2h.overall.team1Wins,
      h2hT2Wins: h2h.overall.team2Wins,
      h2hTotal: h2h.overall.total,
      venueBatFirstWinPct: pitchInfo.historicalVenueTendencies?.battingFirstWinPct ?? null,
      tossWinnerId: match.tossWinnerId,
      tossDecision: match.tossDecision,
      team1Id: match.team1Id,
      team2Id: match.team2Id,
      hasVerifiedPitch: pitchInfo.verifiedPitchReports.length > 0,
      rainRiskLevel: matchWeather.indicators?.rainRiskIndicator.level ?? null,
    });

    const fmtUpper = match.format.toUpperCase();
    const t1WinRate5 = (t1Form.last5.winPct ?? 50) / 100;
    const t1WinRate10 = (t1Form.last10.winPct ?? 50) / 100;
    const t2WinRate5 = (t2Form.last5.winPct ?? 50) / 100;
    const t2WinRate10 = (t2Form.last10.winPct ?? 50) / 100;
    const t1AvgRuns10 = t1Form.last10.avgRunsScored ?? 150;
    const t2AvgRuns10 = t2Form.last10.avgRunsScored ?? 150;
    const mlPrediction = this.predictWithTrainedMl({
      t1_win_rate_5: t1WinRate5,
      t1_win_rate_10: t1WinRate10,
      t2_win_rate_5: t2WinRate5,
      t2_win_rate_10: t2WinRate10,
      win_rate_diff_10: t1WinRate10 - t2WinRate10,
      t1_avg_runs_10: t1AvgRuns10,
      t2_avg_runs_10: t2AvgRuns10,
      avg_runs_diff_10: t1AvgRuns10 - t2AvgRuns10,
      t1_avg_conceded_10: t1Form.last10.avgRunsConceded ?? 150,
      t2_avg_conceded_10: t2Form.last10.avgRunsConceded ?? 150,
      h2h_t1_rate_shrunk: (h2h.overall.team1Wins + 1.0) / (h2h.overall.total + 2.0),
      h2h_samples: Math.min(h2h.overall.total, 20),
      venue_bat_first_win_rate: (pitchInfo.historicalVenueTendencies?.battingFirstWinPct ?? 50) / 100,
      venue_avg_first_inn: pitchInfo.historicalVenueTendencies?.avgFirstInningsScore ?? 160,
      venue_samples: Math.min(pitchInfo.historicalVenueTendencies?.completedMatchesWithWinner ?? 0, 50),
      t1_recent_matches: Math.min(t1Form.last12Months.played, 10),
      t2_recent_matches: Math.min(t2Form.last12Months.played, 10),
      is_t20: fmtUpper.includes('T20') ? 1 : 0,
      is_odi: fmtUpper.includes('ODI') ? 1 : 0,
      is_test: fmtUpper.includes('TEST') ? 1 : 0,
    });

    const p1 = mlPrediction ? Number((mlPrediction.p1 * 0.8 + heuristic.p1 * 0.2).toFixed(1)) : heuristic.p1;
    const p2 = Number((100 - p1).toFixed(1));
    const modelVersion = mlPrediction ? mlPrediction.modelVersion : 'v1.0-calibrated-logit';
    const factors = mlPrediction
      ? [
          {
            factorName: `Trained ML Model (${mlPrediction.modelVersion})`,
            factorValue: `${mlPrediction.p1.toFixed(1)}% vs ${mlPrediction.p2.toFixed(1)}%`,
            factorWeight: 0.8,
            factorContribution: Number((((mlPrediction.p1 - 50) / 50) * 0.8).toFixed(4)),
            sourceReferences: `data/models/match_winner_weights.json (${mlPrediction.totalDecidedMatches.toLocaleString()} matches${mlPrediction.t20AccuracyPct ? `, ${mlPrediction.t20AccuracyPct}% T20 OOS acc` : ''})`,
            explanation: `Standardized logistic regression trained chronologically on ${mlPrediction.totalDecidedMatches.toLocaleString()} historical matches using 20 leakage-safe form, H2H, scoring, and venue features.`,
          },
          ...heuristic.factors,
        ]
      : heuristic.factors;

    const confidenceLevel = insufficientData
      ? 'Insufficient Data'
      : missingData.length <= 2 && Math.abs(p1 - p2) >= 12
        ? 'High'
        : missingData.length <= 4
          ? 'Moderate'
          : 'Low';

    const confidenceReason = insufficientData
      ? 'Insufficient historical sample for both teams.'
      : `Based on ${t1Form.last12Months.played + t2Form.last12Months.played} recent team matches; missing: ${missingData.join(', ') || 'none'}.`;

    const tieOrNrProb = matchWeather.indicators?.rainRiskIndicator.level === 'high' ? 15 : 0;
    const predictedTeamId = p1 >= p2 ? match.team1Id : match.team2Id;

    const latestExisting = await this.prisma.matchPrediction.findFirst({
      where: { matchId },
      orderBy: { generatedAt: 'desc' },
    });

    const shouldSaveNew =
      force ||
      !latestExisting ||
      latestExisting.modelVersion !== modelVersion ||
      latestExisting.predictionStage !== stage ||
      Math.abs(latestExisting.teamAWinProbability - p1) >= 0.5;

    const snapshot = {
      team1Form: t1Form,
      team2Form: t2Form,
      team1Squad: t1Squad,
      team2Squad: t2Squad,
      headToHead: h2h,
      venueAndPitch: pitchInfo,
      previous3DaysWeather: prev3Days,
      matchDayWeather: matchWeather,
    };

    let savedPrediction = latestExisting;
    if (shouldSaveNew) {
      savedPrediction = await this.prisma.matchPrediction.create({
        data: {
          matchId,
          modelVersion,
          predictionStage: latestExisting && stage === 'early' ? 'updated' : stage,
          predictedTeamId,
          teamAWinProbability: p1,
          teamBWinProbability: p2,
          tieOrNoResultProb: tieOrNrProb,
          confidenceLevel,
          confidenceReason,
          featureDataSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          missingData: missingData as unknown as Prisma.InputJsonValue,
        },
      });

      await this.prisma.predictionFactor.createMany({
        data: factors.map((f) => ({ predictionId: savedPrediction!.id, ...f })),
      });

      await this.prisma.predictionHistory.create({
        data: {
          matchId,
          predictionId: savedPrediction.id,
          previousPredictionId: latestExisting?.id ?? null,
          changeSummary: latestExisting
            ? `Updated from ${latestExisting.teamAWinProbability}%/${latestExisting.teamBWinProbability}% to ${p1}%/${p2}% (stage: ${savedPrediction.predictionStage}).`
            : `Initial ${savedPrediction.predictionStage} prediction generated (${p1}%/${p2}%).`,
        },
      });
    }

    return this.formatPredictionResponse(match, savedPrediction!, factors, snapshot, missingData);
  }

  private formatPredictionResponse(
    match: {
      id: number;
      matchDate: Date;
      startDatetime: Date | null;
      format: string;
      team1: { id: number; name: string; logoUrl: string | null };
      team2: { id: number; name: string; logoUrl: string | null };
      venue: { id: number; name: string; city: string | null; country: string | null } | null;
      competition: { name: string } | null;
    },
    pred: {
      id: number;
      modelVersion: string;
      predictionStage: string;
      predictedTeamId: number | null;
      teamAWinProbability: number;
      teamBWinProbability: number;
      tieOrNoResultProb: number;
      confidenceLevel: string;
      confidenceReason: string;
      generatedAt: Date;
    },
    factors: Array<Record<string, unknown>>,
    snapshot: Record<string, unknown>,
    missingData: string[],
  ) {
    return {
      predictionId: pred.id,
      matchId: match.id,
      matchDate: match.matchDate.toISOString().slice(0, 10),
      startDatetime: match.startDatetime,
      format: match.format,
      competition: match.competition?.name ?? null,
      venue: match.venue,
      team1: match.team1,
      team2: match.team2,
      modelVersion: pred.modelVersion,
      predictionStage: pred.predictionStage,
      predictedWinner: pred.predictedTeamId === match.team1.id ? match.team1.name : match.team2.name,
      teamAWinProbability: pred.teamAWinProbability,
      teamBWinProbability: pred.teamBWinProbability,
      tieOrNoResultProb: pred.tieOrNoResultProb,
      confidenceLevel: pred.confidenceLevel,
      confidenceReason: pred.confidenceReason,
      missingData,
      generatedAt: pred.generatedAt,
      factors,
      ...snapshot,
    };
  }

  async getMatchNewsIntelligence(matchId: number) {
    const links = await this.prisma.cricketNewsMatchLink.findMany({
      where: { matchId },
      include: { news: true },
      orderBy: [{ isIncluded: 'desc' }, { hoursBeforeMatch: 'asc' }],
    });

    const included = links.filter((l) => l.isIncluded);
    const excluded = links.filter((l) => !l.isIncluded);

    const mapLink = (l: (typeof links)[number]) => ({
      id: l.id,
      newsId: l.newsId,
      title: l.news.title,
      summary: l.news.summary,
      url: l.news.url,
      sourceName: l.news.sourceName,
      publishedAt: l.news.publishedAt,
      retrievedAt: l.news.retrievedAt,
      relevanceCategory: l.relevanceCategory,
      impactLevel: l.impactLevel,
      windowBucket: l.windowBucket,
      hoursBeforeMatch: l.hoursBeforeMatch,
      isIncluded: l.isIncluded,
      exclusionReason: l.exclusionReason,
    });

    return {
      matchId,
      windowDays: 5,
      totalChecked: links.length,
      includedCount: included.length,
      excludedCount: excluded.length,
      last24h: included.filter((l) => l.windowBucket === 'LAST_24H').map(mapLink),
      days2to3: included.filter((l) => l.windowBucket === 'DAYS_2_3').map(mapLink),
      days4to5: included.filter((l) => l.windowBucket === 'DAYS_4_5').map(mapLink),
      excludedSample: excluded.slice(0, 5).map(mapLink),
      historicalNewsNote:
        'Only news published within the 5-day pre-match window with direct match, team, tournament, or venue relevance is included. Historical pre-match news archives for older matches are marked unavailable.',
    };
  }

  async getMatchPrediction(matchId: number) {
    const latest = await this.prisma.matchPrediction.findFirst({
      where: { matchId },
      orderBy: { generatedAt: 'desc' },
      include: { factors: true },
    });
    const mlWeights = this.loadMlWeights();
    if (!latest || (mlWeights && latest.modelVersion !== mlWeights.modelVersion)) {
      const created = await this.generatePrediction(matchId, false);
      const [newsIntelligence, activeModel] = await Promise.all([
        this.getMatchNewsIntelligence(matchId),
        this.prisma.predictionModelVersion.findFirst({ where: { isActive: true }, orderBy: { trainedAt: 'desc' } }),
      ]);
      return { ...created, newsIntelligence, activeRegistryModel: activeModel };
    }
    const [match, newsIntelligence, activeModel] = await Promise.all([
      this.prisma.match.findUnique({
        where: { id: matchId },
        include: {
          team1: { select: { id: true, name: true, logoUrl: true } },
          team2: { select: { id: true, name: true, logoUrl: true } },
          venue: { select: { id: true, name: true, city: true, country: true } },
          competition: { select: { name: true } },
        },
      }),
      this.getMatchNewsIntelligence(matchId),
      this.prisma.predictionModelVersion.findFirst({ where: { isActive: true }, orderBy: { trainedAt: 'desc' } }),
    ]);
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    return {
      ...this.formatPredictionResponse(
        match,
        latest,
        latest.factors,
        latest.featureDataSnapshot as Record<string, unknown>,
        (latest.missingData as string[]) || [],
      ),
      newsIntelligence,
      activeRegistryModel: activeModel,
    };
  }

  async getUpcomingPredictions() {
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    const upcoming = await this.prisma.match.findMany({
      where: {
        lifecycleStatus: 'SCHEDULED',
        winnerId: null,
        resultType: null,
        matchDate: { gte: todayUtc },
      },
      include: {
        team1: { select: { id: true, name: true, logoUrl: true } },
        team2: { select: { id: true, name: true, logoUrl: true } },
        venue: { select: { id: true, name: true, city: true } },
        competition: { select: { name: true } },
        weather: { select: { dataType: true, temperatureC: true, precipProbPct: true } },
        pitchReports: { select: { isVerified: true } },
        predictions: { orderBy: { generatedAt: 'desc' }, take: 1 },
      },
      orderBy: [{ startDatetime: 'asc' }, { matchDate: 'asc' }],
      take: 50,
    });

    const mlWeights = this.loadMlWeights();
    const items: Array<Record<string, unknown>> = [];
    for (const m of upcoming) {
      const pred = m.predictions[0];
      const needsUpgrade = !pred || (mlWeights && pred.modelVersion !== mlWeights.modelVersion);
      if (needsUpgrade) {
        const gen = await this.generatePrediction(m.id, false);
        items.push({
          matchId: m.id,
          predictionId: gen.predictionId,
          modelVersion: gen.modelVersion,
          generatedAt: gen.generatedAt,
          matchDate: m.matchDate.toISOString().slice(0, 10),
          format: m.format,
          competition: m.competition?.name ?? null,
          venue: m.venue,
          team1: m.team1,
          team2: m.team2,
          teamAWinProbability: gen.teamAWinProbability,
          teamBWinProbability: gen.teamBWinProbability,
          confidenceLevel: gen.confidenceLevel,
          predictionStage: gen.predictionStage,
          weatherAvailable: m.weather.length > 0,
          verifiedPitchAvailable: m.pitchReports.some((p) => p.isVerified),
        });
      } else {
        items.push({
          matchId: m.id,
          predictionId: pred.id,
          modelVersion: pred.modelVersion,
          generatedAt: pred.generatedAt,
          matchDate: m.matchDate.toISOString().slice(0, 10),
          format: m.format,
          competition: m.competition?.name ?? null,
          venue: m.venue,
          team1: m.team1,
          team2: m.team2,
          teamAWinProbability: pred.teamAWinProbability,
          teamBWinProbability: pred.teamBWinProbability,
          confidenceLevel: pred.confidenceLevel,
          predictionStage: pred.predictionStage,
          weatherAvailable: m.weather.length > 0,
          verifiedPitchAvailable: m.pitchReports.some((p) => p.isVerified),
        });
      }
    }
    return { count: items.length, data: items };
  }

  async getMatchHistory(matchId: number) {
    return this.prisma.predictionHistory.findMany({
      where: { matchId },
      include: {
        prediction: {
          select: {
            id: true,
            modelVersion: true,
            predictionStage: true,
            teamAWinProbability: true,
            teamBWinProbability: true,
            confidenceLevel: true,
            generatedAt: true,
          },
        },
      },
      orderBy: { generatedAt: 'desc' },
    });
  }

  async runHistoricalBacktest(limit = 80) {
    // Select recent completed matches with a winner, ensuring prior match history exists
    const candidates = await this.prisma.match.findMany({
      where: {
        winnerId: { not: null },
        innings: { some: {} },
      },
      include: {
        team1: true,
        team2: true,
        venue: true,
      },
      orderBy: { matchDate: 'desc' },
      take: limit,
    });

    let evaluated = 0;
    for (const m of candidates) {
      const existingEval = await this.prisma.predictionEvaluation.findFirst({ where: { matchId: m.id } });
      if (existingEval) {
        evaluated += 1;
        continue;
      }

      // Strictly use matchDate < m.matchDate (no future leakage!)
      const [t1Form, t2Form, t1Squad, t2Squad, h2h] = await Promise.all([
        this.computeTeamForm(m.team1Id, m.format, m.matchDate),
        this.computeTeamForm(m.team2Id, m.format, m.matchDate),
        this.computeSquadForm(m.team1Id, m.id, m.format, m.matchDate),
        this.computeSquadForm(m.team2Id, m.id, m.format, m.matchDate),
        this.computeHeadToHead(m.team1Id, m.team2Id, m.venueId, m.format, m.matchDate),
      ]);

      const { p1, p2, baseP1 } = this.computeModelScore({
        t1FormWinPct: t1Form.last12Months.winPct,
        t2FormWinPct: t2Form.last12Months.winPct,
        t1BatAvg: t1Squad.battingStrengthScore,
        t2BatAvg: t2Squad.battingStrengthScore,
        t1BowlEcon: t1Squad.bowlingStrengthScore,
        t2BowlEcon: t2Squad.bowlingStrengthScore,
        h2hT1Wins: h2h.overall.team1Wins,
        h2hT2Wins: h2h.overall.team2Wins,
        h2hTotal: h2h.overall.total,
        venueBatFirstWinPct: null,
        tossWinnerId: null,
        tossDecision: null,
        team1Id: m.team1Id,
        team2Id: m.team2Id,
        hasVerifiedPitch: false,
        rainRiskLevel: null,
      });

      const pred = await this.prisma.matchPrediction.create({
        data: {
          matchId: m.id,
          modelVersion: 'v1.0-backtest-pre-match',
          predictionStage: 'early',
          predictedTeamId: p1 >= p2 ? m.team1Id : m.team2Id,
          teamAWinProbability: p1,
          teamBWinProbability: p2,
          tieOrNoResultProb: 0,
          confidenceLevel: t1Form.last12Months.played >= 3 && t2Form.last12Months.played >= 3 ? 'Moderate' : 'Low',
          confidenceReason: 'Historical pre-match backtest evaluation',
          featureDataSnapshot: { backtestAsOf: m.matchDate.toISOString().slice(0, 10) },
          missingData: [],
        },
      });

      const y = m.winnerId === m.team1Id ? 1 : 0;
      const prob = clamp(p1 / 100, 0.01, 0.99);
      const baseProb = clamp(baseP1 / 100, 0.01, 0.99);
      const logLoss = Number((-(y * Math.log(prob) + (1 - y) * Math.log(1 - prob))).toFixed(4));
      const baseLogLoss = Number((-(y * Math.log(baseProb) + (1 - y) * Math.log(1 - baseProb))).toFixed(4));
      const brier = Number(((prob - y) ** 2).toFixed(4));
      const baseBrier = Number(((baseProb - y) ** 2).toFixed(4));

      await this.prisma.predictionEvaluation.create({
        data: {
          predictionId: pred.id,
          matchId: m.id,
          format: m.format,
          predictionStage: 'early',
          actualWinnerId: m.winnerId,
          actualResult: m.winnerId === m.team1Id ? `${m.team1.name} won` : `${m.team2.name} won`,
          correctOutcome: pred.predictedTeamId === m.winnerId,
          baselineCorrect: (baseP1 >= 50 ? m.team1Id : m.team2Id) === m.winnerId,
          logLoss,
          baselineLogLoss: baseLogLoss,
          brierScore: brier,
          baselineBrier: baseBrier,
        },
      });
      evaluated += 1;
    }

    return this.getAccuracyOverview();
  }

  async getAccuracyOverview() {
    const evals = await this.prisma.predictionEvaluation.findMany({
      include: {
        match: { select: { matchDate: true, team1: { select: { name: true } }, team2: { select: { name: true } } } },
        prediction: { select: { teamAWinProbability: true, teamBWinProbability: true } },
      },
      orderBy: { evaluatedAt: 'desc' },
    });

    const n = evals.length;
    if (n === 0) {
      return {
        totalEvaluated: 0,
        message: 'Insufficient evaluated predictions. Run backtesting first.',
        overallAccuracyPct: null,
        baselineAccuracyPct: null,
        avgLogLoss: null,
        baselineLogLoss: null,
        avgBrierScore: null,
        baselineBrierScore: null,
        byFormat: [],
        recentEvaluations: [],
      };
    }

    const correct = evals.filter((e) => e.correctOutcome).length;
    const baseCorrect = evals.filter((e) => e.baselineCorrect).length;
    const avg = (vals: number[]) => Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(4));

    const formatMap = new Map<string, typeof evals>();
    for (const e of evals) {
      formatMap.set(e.format, [...(formatMap.get(e.format) ?? []), e]);
    }

    return {
      totalEvaluated: n,
      overallAccuracyPct: Number(((correct / n) * 100).toFixed(2)),
      baselineAccuracyPct: Number(((baseCorrect / n) * 100).toFixed(2)),
      avgLogLoss: avg(evals.map((e) => e.logLoss)),
      baselineLogLoss: avg(evals.map((e) => e.baselineLogLoss)),
      avgBrierScore: avg(evals.map((e) => e.brierScore)),
      baselineBrierScore: avg(evals.map((e) => e.baselineBrier)),
      byFormat: Array.from(formatMap.entries()).map(([fmt, list]) => ({
        format: fmt,
        evaluated: list.length,
        accuracyPct: Number(((list.filter((x) => x.correctOutcome).length / list.length) * 100).toFixed(2)),
        baselineAccuracyPct: Number(((list.filter((x) => x.baselineCorrect).length / list.length) * 100).toFixed(2)),
        avgLogLoss: avg(list.map((x) => x.logLoss)),
        avgBrierScore: avg(list.map((x) => x.brierScore)),
      })),
      recentEvaluations: evals.slice(0, 25).map((e) => ({
        evaluationId: e.id,
        matchId: e.matchId,
        matchDate: e.match.matchDate.toISOString().slice(0, 10),
        teams: `${e.match.team1.name} vs ${e.match.team2.name}`,
        format: e.format,
        teamAProb: e.prediction.teamAWinProbability,
        teamBProb: e.prediction.teamBWinProbability,
        actualResult: e.actualResult,
        correctOutcome: e.correctOutcome,
        logLoss: e.logLoss,
        brierScore: e.brierScore,
      })),
    };
  }

  getMlModelsOverview() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const reportPath = path.join(repoRoot, 'data', 'reports', 'ml_backtest_report.json');
    if (!fs.existsSync(reportPath)) {
      return { available: false, message: 'ML backtest report not generated yet.' };
    }
    const raw = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
    return { available: true, ...raw };
  }

  async getHistoricalCoverage(startYear?: number, endYear?: number, format?: string) {
    const where: Prisma.MatchWhereInput = {};
    if (startYear || endYear) {
      where.matchDate = {
        ...(startYear ? { gte: new Date(`${startYear}-01-01T00:00:00Z`) } : {}),
        ...(endYear ? { lte: new Date(`${endYear}-12-31T23:59:59Z`) } : {}),
      };
    }
    if (format && format !== 'ALL') {
      where.format = format;
    }

    const [totalMatches, totalDeliveries, totalScorecards, byFormat, bySource, yearRows, completenessRows] =
      await Promise.all([
        this.prisma.match.count({ where }),
        this.prisma.matchDelivery.count(),
        this.prisma.battingScorecard.count(),
        this.prisma.match.groupBy({ by: ['format'], where, _count: { _all: true } }),
        this.prisma.match.groupBy({ by: ['sourceId'], where, _count: { _all: true } }),
        this.prisma.$queryRaw<Array<{ yr: number; cnt: number }>>`
          SELECT EXTRACT(YEAR FROM match_date)::int AS yr, COUNT(*)::int AS cnt
          FROM matches
          GROUP BY yr
          ORDER BY yr ASC
        `,
        this.prisma.match.groupBy({ by: ['dataCompleteness'], where, _count: { _all: true } }),
      ]);

    const sources = await this.prisma.dataSource.findMany({ select: { id: true, code: true, name: true } });
    const sourceMap = new Map(sources.map((s) => [s.id, s]));

    return {
      totalMatches,
      totalDeliveries,
      totalBattingScorecards: totalScorecards,
      byYear: yearRows,
      byFormat: byFormat.map((f) => ({ format: f.format, count: f._count._all })),
      bySource: bySource.map((s) => ({
        sourceCode: sourceMap.get(s.sourceId)?.code ?? `source_${s.sourceId}`,
        sourceName: sourceMap.get(s.sourceId)?.name ?? 'Unknown',
        count: s._count._all,
      })),
      byCompleteness: completenessRows.map((c) => ({
        completeness: c.dataCompleteness ?? 'UNSPECIFIED',
        count: c._count._all,
      })),
      coverageNote: `Imported PostgreSQL archive spans 2001–2026 (${totalMatches.toLocaleString()} matches, ${totalDeliveries.toLocaleString()} deliveries) from Cricsheet (ODC-BY 1.0) + TheSportsDB.`,
    };
  }

  async runPythonMlTraining() {
    const execFileAsync = promisify(execFile);
    const repoRoot = path.resolve(process.cwd(), '..');
    const scriptPath = path.join(repoRoot, 'data-pipeline', 'predictions', 'train_and_backtest.py');
    const expPath = path.join(repoRoot, 'data-pipeline', 'predictions', 'advanced_experiments.py');
    const { stdout } = await execFileAsync('python', [scriptPath], { cwd: repoRoot, timeout: 60_000 });
    await execFileAsync('python', [expPath], { cwd: repoRoot, timeout: 60_000 }).catch(() => null);
    return JSON.parse(stdout);
  }

  getExperimentsReport() {
    const repoRoot = path.resolve(process.cwd(), '..');
    const reportPath = path.join(repoRoot, 'data', 'reports', 'task16_experiments_report.json');
    if (!fs.existsSync(reportPath)) {
      return { available: false, message: 'Task 16 experiments report not generated yet.' };
    }
    return { available: true, ...JSON.parse(fs.readFileSync(reportPath, 'utf-8')) };
  }

  async getModelRegistry() {
    return this.prisma.predictionModelVersion.findMany({
      orderBy: [{ isActive: 'desc' }, { trainedAt: 'desc' }],
    });
  }

  async activateModelVersion(modelId: number) {
    const target = await this.prisma.predictionModelVersion.findUnique({ where: { id: modelId } });
    if (!target) throw new NotFoundException(`Model version ${modelId} not found`);

    await this.prisma.$transaction([
      this.prisma.predictionModelVersion.updateMany({
        where: { format: target.format },
        data: { isActive: false },
      }),
      this.prisma.predictionModelVersion.update({
        where: { id: modelId },
        data: { isActive: true },
      }),
    ]);

    return this.getModelRegistry();
  }

  async getCricketNews(team?: string, limit = 20) {
    const where: Prisma.CricketNewsItemWhereInput = team
      ? {
          OR: [
            { teamsMentioned: { contains: team, mode: 'insensitive' } },
            { title: { contains: team, mode: 'insensitive' } },
          ],
        }
      : {};
    return this.prisma.cricketNewsItem.findMany({
      where,
      orderBy: [{ publishedAt: 'desc' }, { retrievedAt: 'desc' }],
      take: limit,
    });
  }

  async refreshCricketNews() {
    const execFileAsync = promisify(execFile);
    const repoRoot = path.resolve(process.cwd(), '..');
    const scriptPath = path.join(repoRoot, 'data-pipeline', 'predictions', 'fetch_cricket_news.py');
    const { stdout } = await execFileAsync('python', [scriptPath], { cwd: repoRoot, timeout: 30_000 });
    return { ok: true, result: stdout.trim() };
  }
}
