import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { execFile, spawn } from 'child_process';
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
  private readonly inFlightPredictions = new Map<number, Promise<any>>();
  private mlWeightsCache: MlWeightsArtifact | null | undefined = undefined;
  private teamElosCache: Record<string, number> | null | undefined = undefined;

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

  private loadTeamElos(): Record<string, number> {
    if (this.teamElosCache !== undefined && this.teamElosCache !== null) return this.teamElosCache;
    const candidates = [
      path.resolve(process.cwd(), 'data/models/team_elos.json'),
      path.resolve(process.cwd(), '../data/models/team_elos.json'),
      path.resolve(__dirname, '../../../../data/models/team_elos.json'),
    ];
    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) {
          this.teamElosCache = JSON.parse(fs.readFileSync(p, 'utf-8')) as Record<string, number>;
          return this.teamElosCache;
        }
      } catch (err) {
        this.logger.warn(`Failed reading team Elos at ${p}: ${(err as Error).message}`);
      }
    }
    this.teamElosCache = {};
    return this.teamElosCache;
  }

  private predictWithTrainedMl(featureMap: Record<string, number>): {
    p1: number;
    p2: number;
    modelName: string;
    modelVersion: string;
    totalDecidedMatches: number;
    t20AccuracyPct: number | null;
    breakdown: Record<string, number> | null;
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
      modelName: 'logistic_regression',
      modelVersion: artifact.modelVersion,
      totalDecidedMatches: artifact.totalDecidedMatches,
      t20AccuracyPct: t20Acc !== null ? Number((t20Acc * 100).toFixed(1)) : null,
      breakdown: null as Record<string, number> | null,
    };
  }

  private async predictWithPythonPkl(featureMap: Record<string, number>) {
    const weightsMeta = this.loadMlWeights();
    const scriptCandidates = [
      path.resolve(process.cwd(), 'data-pipeline/predictions/predict_match_v2.py'),
      path.resolve(process.cwd(), '../data-pipeline/predictions/predict_match_v2.py'),
    ];
    const scriptPath = scriptCandidates.find((p) => fs.existsSync(p));
    if (!scriptPath) {
      this.logger.error('Active XGBoost scorer script predict_match_v2.py not found.');
      return null;
    }

    try {
      const result = await new Promise<{
        modelVersion: string;
        modelName: string;
        p1: number;
        p2: number;
        breakdown?: Record<string, number>;
      } | null>((resolve) => {
        const child = spawn('python', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let errOut = '';
        const timer = setTimeout(() => {
          child.kill();
          this.logger.error('Active XGBoost scorer timed out after 12000ms.');
          resolve(null);
        }, 12000);
        child.stdout.on('data', (d) => {
          out += d.toString();
        });
        child.stderr.on('data', (d) => {
          errOut += d.toString();
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          this.logger.error(`Active XGBoost scorer spawn error: ${err.message}`);
          resolve(null);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0 || !out.trim()) {
            this.logger.error(`Active XGBoost scorer exited with code ${code}: ${errOut.trim()}`);
            return resolve(null);
          }
          try {
            resolve(JSON.parse(out.trim()));
          } catch (e) {
            this.logger.error(`Active XGBoost scorer invalid JSON output: ${(e as Error).message}`);
            resolve(null);
          }
        });
        child.stdin.write(JSON.stringify({ features: featureMap }));
        child.stdin.end();
      });

      if (result && typeof result.p1 === 'number') {
        const t20Acc = weightsMeta?.t20OutOfSampleMetrics?.accuracy ?? weightsMeta?.outOfSampleMetrics?.accuracy ?? null;
        return {
          p1: result.p1,
          p2: result.p2,
          modelName: result.modelName,
          modelVersion: result.modelVersion,
          totalDecidedMatches: weightsMeta?.totalDecidedMatches ?? 21878,
          t20AccuracyPct: t20Acc !== null ? Number((t20Acc * 100).toFixed(1)) : 69.3,
          breakdown: result.breakdown ?? null,
        };
      }
    } catch (err) {
      this.logger.error(`Active XGBoost scorer failed: ${(err as Error).message}`);
    }
    return null;
  }

  private async computeMlTeamFormatStats(teamId: number, fmtBucket: string, asOfDate: Date, defaultPar: number) {
    const fmtMatches = await this.prisma.match.findMany({
      where: {
        matchDate: { lt: asOfDate },
        winnerId: { not: null },
        isLive: false,
        format: { contains: fmtBucket, mode: 'insensitive' },
        OR: [{ team1Id: teamId }, { team2Id: teamId }],
      },
      include: {
        innings: {
          select: { inningsNumber: true, battingTeamId: true, totalRuns: true },
        },
      },
      orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
      take: 100,
    });

    const recent30 = fmtMatches.slice(0, 30);
    const results = recent30.map((m) => (m.winnerId === teamId ? 1 : 0));
    const avgSlice = (arr: number[], k: number, def: number) =>
      arr.length > 0 ? arr.slice(0, k).reduce((a, b) => a + b, 0) / Math.min(arr.length, k) : def;

    const runsFor: number[] = [];
    const runsAgainst: number[] = [];
    let bfWins = 0;
    let bfTot = 0;
    let chWins = 0;
    let chTot = 0;

    for (const m of fmtMatches) {
      const inn1 = m.innings.find((i) => i.inningsNumber === 1);
      const inn2 = m.innings.find((i) => i.inningsNumber === 2);
      if (inn1?.battingTeamId === teamId) {
        runsFor.push(inn1.totalRuns);
        bfTot += 1;
        if (m.winnerId === teamId) bfWins += 1;
      } else if (inn1) {
        runsAgainst.push(inn1.totalRuns);
        chTot += 1;
        if (m.winnerId === teamId) chWins += 1;
      }
      if (inn2?.battingTeamId === teamId) {
        runsFor.push(inn2.totalRuns);
      } else if (inn2) {
        runsAgainst.push(inn2.totalRuns);
      }
    }

    return {
      wr3: avgSlice(results, 3, 0.5),
      wr5: avgSlice(results, 5, 0.5),
      wr10: avgSlice(results, 10, 0.5),
      avgRuns10: avgSlice(runsFor, 10, defaultPar),
      avgConc10: avgSlice(runsAgainst, 10, defaultPar),
      bfWr: (bfWins + 1) / (bfTot + 2),
      chWr: (chWins + 1) / (chTot + 2),
      recentCount: recent30.length,
      lastMatchDate: fmtMatches[0]?.matchDate ?? null,
    };
  }

  private async computeFormatVenueStats(venueId: number | null, fmtBucket: string, asOfDate: Date, defaultPar: number) {
    if (!venueId) {
      return { batFirstWinRate: 0.5, avgFirstInn: defaultPar, samples: 0 };
    }
    const vMatches = await this.prisma.match.findMany({
      where: {
        venueId,
        matchDate: { lt: asOfDate },
        winnerId: { not: null },
        isLive: false,
        format: { contains: fmtBucket, mode: 'insensitive' },
      },
      include: {
        innings: {
          where: { inningsNumber: 1 },
          select: { battingTeamId: true, totalRuns: true },
        },
      },
      orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    const scores: number[] = [];
    let bfWins = 0;
    let bfTot = 0;
    for (const m of vMatches) {
      const inn1 = m.innings[0];
      if (!inn1) continue;
      scores.push(inn1.totalRuns);
      bfTot += 1;
      if (m.winnerId === inn1.battingTeamId) bfWins += 1;
    }
    const last25 = scores.slice(0, 25);
    return {
      batFirstWinRate: (bfWins + 1) / (bfTot + 2),
      avgFirstInn: last25.length > 0 ? last25.reduce((a, b) => a + b, 0) / last25.length : defaultPar,
      samples: scores.length,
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
      lastMatchDate: pool[0]?.matchDate ?? null,
      dateRange: {
        from: twelveMonthsAgo.toISOString().slice(0, 10),
        to: asOfDate.toISOString().slice(0, 10),
      },
      last3: summarize(pool.slice(0, 3)),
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

    const officialXiCount = confirmedLineups.filter((l) => !l.isSquadOnly).length;
    const lineupStatus = officialXiCount >= 6 ? 'Confirmed XI' : 'Provisional Squad (Recent Players)';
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

    const availabilityStatus =
      officialXiCount >= 6
        ? 'OFFICIAL_CONFIRMED'
        : confirmedLineups.length >= 6 || candidatePlayerIds.length >= 6
          ? 'PROBABLE'
          : candidatePlayerIds.length > 0
            ? 'UNCONFIRMED'
            : 'UNKNOWN';

    if (candidatePlayerIds.length === 0) {
      return {
        lineupStatus: 'Unknown Availability',
        availabilityStatus: 'UNKNOWN' as const,
        playerIds: [] as number[],
        playerCount: 0,
        battingStrengthScore: null as number | null,
        bowlingStrengthScore: null as number | null,
        squadBatPerMatch: null as number | null,
        squadBowlPerMatch: null as number | null,
        top3Bat: null as number | null,
        top3Econ: null as number | null,
        squadExp: null as number | null,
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

    const pmsSummary = await this.prisma.$queryRaw<
      Array<{
        avgRunsPerMatch: number | null;
        avgWktsPerMatch: number | null;
        top3Bat: number | null;
        top3Econ: number | null;
        squadExp: number | null;
      }>
    >(Prisma.sql`
      WITH recent_pms AS (
        SELECT
          pms.player_id,
          COALESCE(pms.runs_scored, 0)::float AS runs_scored,
          COALESCE(pms.wickets_taken, 0)::float AS wickets_taken,
          COALESCE(pms.runs_conceded, 0)::float AS runs_conceded,
          COALESCE(pms.balls_bowled, 0)::float AS balls_bowled,
          ROW_NUMBER() OVER (PARTITION BY pms.player_id ORDER BY m.match_date DESC, m.id DESC) AS rn
        FROM player_match_statistics pms
        JOIN matches m ON m.id = pms.match_id
        WHERE pms.player_id IN (${Prisma.join(candidatePlayerIds)})
          AND m.match_date < ${asOfDate}
          AND UPPER(m.format) = UPPER(${format})
      ),
      per_player AS (
        SELECT
          player_id,
          AVG(runs_scored) AS avg_runs,
          AVG(wickets_taken) AS avg_wkts,
          CASE WHEN SUM(balls_bowled) >= 24 THEN SUM(runs_conceded) / (SUM(balls_bowled) / 6.0) ELSE NULL END AS bowl_econ,
          LEAST(COUNT(*), 50)::float AS exp_matches
        FROM recent_pms
        WHERE rn <= 15
        GROUP BY player_id
      ),
      top_bat AS (
        SELECT AVG(avg_runs) AS val FROM (SELECT avg_runs FROM per_player ORDER BY avg_runs DESC LIMIT 3) tb
      ),
      top_econ AS (
        SELECT AVG(bowl_econ) AS val FROM (SELECT bowl_econ FROM per_player WHERE bowl_econ IS NOT NULL ORDER BY bowl_econ ASC LIMIT 3) te
      )
      SELECT
        AVG(per_player.avg_runs) AS "avgRunsPerMatch",
        AVG(per_player.avg_wkts) AS "avgWktsPerMatch",
        (SELECT val FROM top_bat) AS "top3Bat",
        (SELECT val FROM top_econ) AS "top3Econ",
        AVG(per_player.exp_matches) AS "squadExp"
      FROM per_player
    `);

    const avgBat = keyBatters.filter((b) => b.average !== null).map((b) => b.average as number);
    const avgEcon = keyBowlers.filter((b) => b.economy !== null).map((b) => b.economy as number);

    return {
      lineupStatus,
      availabilityStatus,
      playerIds: candidatePlayerIds,
      playerCount: candidatePlayerIds.length,
      battingStrengthScore: avgBat.length > 0 ? Number((avgBat.reduce((a, b) => a + b, 0) / avgBat.length).toFixed(2)) : null,
      bowlingStrengthScore: avgEcon.length > 0 ? Number((avgEcon.reduce((a, b) => a + b, 0) / avgEcon.length).toFixed(2)) : null,
      squadBatPerMatch: pmsSummary[0]?.avgRunsPerMatch != null ? Number(Number(pmsSummary[0].avgRunsPerMatch).toFixed(2)) : null,
      squadBowlPerMatch: pmsSummary[0]?.avgWktsPerMatch != null ? Number(Number(pmsSummary[0].avgWktsPerMatch).toFixed(3)) : null,
      top3Bat: pmsSummary[0]?.top3Bat != null ? Number(Number(pmsSummary[0].top3Bat).toFixed(2)) : null,
      top3Econ: pmsSummary[0]?.top3Econ != null ? Number(Number(pmsSummary[0].top3Econ).toFixed(2)) : null,
      squadExp: pmsSummary[0]?.squadExp != null ? Number(Number(pmsSummary[0].squadExp).toFixed(2)) : null,
      keyBatters,
      keyBowlers,
    };
  }

  private async computePlayerMatchups(
    t1PlayerIds: number[],
    t2PlayerIds: number[],
    team1Id: number,
    team2Id: number,
    asOfDate: Date,
    format: string,
  ) {
    if (t1PlayerIds.length === 0 || t2PlayerIds.length === 0) {
      return {
        batterVsBowler: [],
        team1PlayersVsTeam2: [],
        team2PlayersVsTeam1: [],
        note: 'Insufficient candidate squad data to compute player matchups.',
      };
    }

    const [pvpDeliveries, t1VsT2Bat, t2VsT1Bat] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          batterId: number;
          batterName: string;
          bowlerId: number;
          bowlerName: string;
          balls: bigint;
          runs: bigint;
          dismissals: bigint;
          dots: bigint;
          boundaries: bigint;
        }>
      >(Prisma.sql`
        SELECT
          d.batter_id AS "batterId",
          COALESCE(pb.full_name, pb.name) AS "batterName",
          d.bowler_id AS "bowlerId",
          COALESCE(pw.full_name, pw.name) AS "bowlerName",
          COUNT(*) FILTER (WHERE d.is_legal_delivery = true) AS balls,
          COALESCE(SUM(d.runs_batter), 0) AS runs,
          COUNT(*) FILTER (WHERE d.is_wicket = true) AS dismissals,
          COUNT(*) FILTER (WHERE d.is_legal_delivery = true AND d.runs_total = 0) AS dots,
          COUNT(*) FILTER (WHERE d.runs_batter IN (4, 6)) AS boundaries
        FROM match_deliveries d
        JOIN matches m ON m.id = d.match_id
        JOIN players pb ON pb.id = d.batter_id
        JOIN players pw ON pw.id = d.bowler_id
        WHERE m.match_date < ${asOfDate}
          AND UPPER(m.format) = UPPER(${format})
          AND (
            (d.batter_id IN (${Prisma.join(t1PlayerIds)}) AND d.bowler_id IN (${Prisma.join(t2PlayerIds)}))
            OR
            (d.batter_id IN (${Prisma.join(t2PlayerIds)}) AND d.bowler_id IN (${Prisma.join(t1PlayerIds)}))
          )
        GROUP BY d.batter_id, pb.name, pb.full_name, d.bowler_id, pw.name, pw.full_name
        HAVING COUNT(*) FILTER (WHERE d.is_legal_delivery = true) >= 12
        ORDER BY balls DESC
        LIMIT 12
      `),
      this.prisma.$queryRaw<
        Array<{ playerId: number; name: string; innings: bigint; runs: bigint; balls: bigint; dismissals: bigint }>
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
        WHERE bc.player_id IN (${Prisma.join(t1PlayerIds)})
          AND (m.team1_id = ${team2Id} OR m.team2_id = ${team2Id})
          AND m.match_date < ${asOfDate}
          AND UPPER(m.format) = UPPER(${format})
        GROUP BY p.id, p.name, p.full_name
        HAVING COUNT(*) >= 2
        ORDER BY runs DESC
        LIMIT 5
      `),
      this.prisma.$queryRaw<
        Array<{ playerId: number; name: string; innings: bigint; runs: bigint; balls: bigint; dismissals: bigint }>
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
        WHERE bc.player_id IN (${Prisma.join(t2PlayerIds)})
          AND (m.team1_id = ${team1Id} OR m.team2_id = ${team1Id})
          AND m.match_date < ${asOfDate}
          AND UPPER(m.format) = UPPER(${format})
        GROUP BY p.id, p.name, p.full_name
        HAVING COUNT(*) >= 2
        ORDER BY runs DESC
        LIMIT 5
      `),
    ]);

    return {
      batterVsBowler: pvpDeliveries.map((r) => {
        const balls = Number(r.balls);
        const runs = Number(r.runs);
        const dismissals = Number(r.dismissals);
        return {
          batterId: r.batterId,
          batterName: r.batterName,
          bowlerId: r.bowlerId,
          bowlerName: r.bowlerName,
          balls,
          runs,
          dismissals,
          strikeRate: balls > 0 ? Number(((runs / balls) * 100).toFixed(1)) : 0,
          dotPct: balls > 0 ? Number(((Number(r.dots) / balls) * 100).toFixed(1)) : 0,
          boundaries: Number(r.boundaries),
          sampleReliability: balls >= 30 ? 'High' : 'Moderate (12-29 balls)',
        };
      }),
      team1PlayersVsTeam2: t1VsT2Bat.map((r) => ({
        playerId: r.playerId,
        name: r.name,
        innings: Number(r.innings),
        runs: Number(r.runs),
        average: Number(r.dismissals) > 0 ? Number((Number(r.runs) / Number(r.dismissals)).toFixed(2)) : null,
        strikeRate: Number(r.balls) > 0 ? Number(((Number(r.runs) / Number(r.balls)) * 100).toFixed(1)) : null,
      })),
      team2PlayersVsTeam1: t2VsT1Bat.map((r) => ({
        playerId: r.playerId,
        name: r.name,
        innings: Number(r.innings),
        runs: Number(r.runs),
        average: Number(r.dismissals) > 0 ? Number((Number(r.runs) / Number(r.dismissals)).toFixed(2)) : null,
        strikeRate: Number(r.balls) > 0 ? Number(((Number(r.runs) / Number(r.balls)) * 100).toFixed(1)) : null,
      })),
      note:
        pvpDeliveries.length === 0
          ? 'Insufficient head-to-head delivery sample (>=12 balls) between expected players.'
          : 'Computed from historical ball-by-ball deliveries (minimum 12-ball sample guard).',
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
    if (!force) {
      const existing = this.inFlightPredictions.get(matchId);
      if (existing) return existing;
    }
    const task = this.executeGeneratePrediction(matchId, force).finally(() => {
      if (this.inFlightPredictions.get(matchId) === task) {
        this.inFlightPredictions.delete(matchId);
      }
    });
    if (!force) this.inFlightPredictions.set(matchId, task);
    return task;
  }

  private async executeGeneratePrediction(matchId: number, force = false) {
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

    const pvpMatchups = await this.computePlayerMatchups(
      t1Squad.playerIds,
      t2Squad.playerIds,
      match.team1Id,
      match.team2Id,
      now,
      match.format,
    );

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
    const fmtBucket = fmtUpper.includes('T20') ? 'T20' : fmtUpper.includes('ODI') ? 'ODI' : 'TEST';
    const defaultPar = fmtBucket === 'T20' ? 160 : fmtBucket === 'ODI' ? 255 : 320;
    const defaultBatStrength = fmtBucket === 'T20' ? 18 : fmtBucket === 'ODI' ? 26 : 32;
    const defaultBowlStrength = fmtBucket === 'T20' ? 0.75 : fmtBucket === 'ODI' ? 0.85 : 1.15;

    const [mlT1, mlT2, mlVenue] = await Promise.all([
      this.computeMlTeamFormatStats(match.team1Id, fmtBucket, match.matchDate, defaultPar),
      this.computeMlTeamFormatStats(match.team2Id, fmtBucket, match.matchDate, defaultPar),
      this.computeFormatVenueStats(match.venueId, fmtBucket, match.matchDate, defaultPar),
    ]);

    const elos = this.loadTeamElos();
    const t1Elo = elos[`${match.team1Id}:${fmtBucket}`] ?? 1500;
    const t2Elo = elos[`${match.team2Id}:${fmtBucket}`] ?? 1500;
    const eloDiff = t1Elo - t2Elo;
    const eloWinProb = 1 / (1 + Math.pow(10, -eloDiff / 400));

    const h2hPool = h2h.sameFormat;
    const venueCountry = (match.venue?.country ?? '').trim().toLowerCase();
    const t1Home = venueCountry && (match.team1.country ?? '').trim().toLowerCase() === venueCountry ? 1 : 0;
    const t2Home = venueCountry && (match.team2.country ?? '').trim().toLowerCase() === venueCountry ? 1 : 0;

    const t1SqBat = t1Squad.squadBatPerMatch ?? defaultBatStrength;
    const t2SqBat = t2Squad.squadBatPerMatch ?? defaultBatStrength;
    const t1SqBowl = t1Squad.squadBowlPerMatch ?? defaultBowlStrength;
    const t2SqBowl = t2Squad.squadBowlPerMatch ?? defaultBowlStrength;

    const restDays = (d: Date | null) =>
      d ? clamp(Math.round((match.matchDate.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)), 0, 30) : 14;

    const mlPrediction = await this.predictWithPythonPkl({
      t1_elo: t1Elo,
      t2_elo: t2Elo,
      elo_diff: eloDiff,
      elo_win_prob: eloWinProb,
      t1_win_rate_3: mlT1.wr3,
      t1_win_rate_5: mlT1.wr5,
      t1_win_rate_10: mlT1.wr10,
      t2_win_rate_3: mlT2.wr3,
      t2_win_rate_5: mlT2.wr5,
      t2_win_rate_10: mlT2.wr10,
      win_rate_diff_10: mlT1.wr10 - mlT2.wr10,
      t1_avg_runs_10: mlT1.avgRuns10,
      t2_avg_runs_10: mlT2.avgRuns10,
      avg_runs_diff_10: mlT1.avgRuns10 - mlT2.avgRuns10,
      t1_avg_conceded_10: mlT1.avgConc10,
      t2_avg_conceded_10: mlT2.avgConc10,
      t1_net_runs_10: mlT1.avgRuns10 - mlT1.avgConc10,
      t2_net_runs_10: mlT2.avgRuns10 - mlT2.avgConc10,
      t1_bat_first_wr: mlT1.bfWr,
      t1_chase_wr: mlT1.chWr,
      t2_bat_first_wr: mlT2.bfWr,
      t2_chase_wr: mlT2.chWr,
      h2h_t1_rate_shrunk: (h2hPool.team1Wins + 1.0) / (h2hPool.total + 2.0),
      h2h_samples: h2hPool.total,
      venue_bat_first_win_rate: mlVenue.batFirstWinRate,
      venue_avg_first_inn: mlVenue.avgFirstInn,
      venue_samples: mlVenue.samples,
      t1_is_home: t1Home,
      t2_is_home: t2Home,
      t1_squad_bat_strength: t1SqBat,
      t2_squad_bat_strength: t2SqBat,
      t1_squad_bowl_strength: t1SqBowl,
      t2_squad_bowl_strength: t2SqBowl,
      squad_strength_diff: t1SqBat - t2SqBat + 20 * (t1SqBowl - t2SqBowl),
      t1_top3_bat: t1Squad.top3Bat ?? defaultBatStrength,
      t2_top3_bat: t2Squad.top3Bat ?? defaultBatStrength,
      t1_top3_econ: t1Squad.top3Econ ?? 8.0,
      t2_top3_econ: t2Squad.top3Econ ?? 8.0,
      t1_squad_exp: t1Squad.squadExp ?? 5.0,
      t2_squad_exp: t2Squad.squadExp ?? 5.0,
      t1_recent_matches: mlT1.recentCount,
      t2_recent_matches: mlT2.recentCount,
      t1_rest_days: restDays(mlT1.lastMatchDate),
      t2_rest_days: restDays(mlT2.lastMatchDate),
      is_t20: fmtBucket === 'T20' ? 1 : 0,
      is_odi: fmtBucket === 'ODI' ? 1 : 0,
      is_test: fmtBucket === 'TEST' ? 1 : 0,
    });

    if (!mlPrediction) {
      throw new ServiceUnavailableException(
        'Active XGBoost prediction scorer failed or is unavailable; refusing to generate fallback probabilities.',
      );
    }

    const p1 = Number((match.tossWinnerId ? mlPrediction.p1 * 0.9 + heuristic.p1 * 0.1 : mlPrediction.p1).toFixed(1));
    const p2 = Number((100 - p1).toFixed(1));
    const modelVersion = mlPrediction.modelVersion;
    const factors = [
      {
        factorName: `Trained ML Model (${mlPrediction.modelName} • ${mlPrediction.modelVersion})`,
        factorValue: `${mlPrediction.p1.toFixed(1)}% vs ${mlPrediction.p2.toFixed(1)}% | Elo ${Math.round(t1Elo)} vs ${Math.round(t2Elo)}`,
        factorWeight: 0.9,
        factorContribution: Number((((mlPrediction.p1 - 50) / 50) * 0.9).toFixed(4)),
        sourceReferences: `data/models/match_winner_model.pkl (${mlPrediction.totalDecidedMatches.toLocaleString()} matches${mlPrediction.t20AccuracyPct ? `, ${mlPrediction.t20AccuracyPct}% T20 OOS acc` : ''})`,
        explanation: `47-feature chronological ${mlPrediction.modelName} model combining format Elo (${Math.round(t1Elo)} vs ${Math.round(t2Elo)}), top-3 batting/bowling strength, squad experience, batting-first/chasing splits, same-format H2H, home advantage, rest days, and venue history.`,
      },
      {
        factorName: 'Player vs Opponent & Batter-vs-Bowler Matchups',
        factorValue: `${pvpMatchups.batterVsBowler.length} PvP pairs (>=12 balls)`,
        factorWeight: 0.1,
        factorContribution: 0,
        sourceReferences: 'match_deliveries + batting_scorecards',
        explanation: pvpMatchups.note,
      },
      ...heuristic.factors,
    ];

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
      pvpMatchups,
      eloRatings: { team1: t1Elo, team2: t2Elo, format: fmtBucket },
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
    let isStale = false;
    let staleReason: string | null = null;
    if (!latest || (mlWeights && latest.modelVersion !== mlWeights.modelVersion)) {
      try {
        const created = await this.generatePrediction(matchId, false);
        const [newsIntelligence, activeModel] = await Promise.all([
          this.getMatchNewsIntelligence(matchId),
          this.prisma.predictionModelVersion.findFirst({ where: { isActive: true }, orderBy: { trainedAt: 'desc' } }),
        ]);
        return { ...created, isStale: false, staleReason: null, newsIntelligence, activeRegistryModel: activeModel };
      } catch (err) {
        if (!latest) throw err;
        isStale = true;
        staleReason = (err as Error).message;
        this.logger.warn(`Serving stale prediction #${latest.id} for match ${matchId}: ${staleReason}`);
      }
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
      isStale,
      staleReason,
      newsIntelligence,
      activeRegistryModel: activeModel,
    };
  }

  async getUpcomingPredictions() {
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    const fiveDaysAgoUtc = new Date(todayUtc);
    fiveDaysAgoUtc.setUTCDate(fiveDaysAgoUtc.getUTCDate() - 5);
    const upcoming = await this.prisma.match.findMany({
      where: {
        lifecycleStatus: 'SCHEDULED',
        winnerId: null,
        resultType: null,
        OR: [
          { matchDate: { gte: todayUtc } },
          { format: { contains: 'Test', mode: 'insensitive' }, matchDate: { gte: fiveDaysAgoUtc } },
        ],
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
      take: 150,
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

  async evaluateProspectivePredictions() {
    const preds = await this.prisma.matchPrediction.findMany({
      where: {
        modelVersion: { not: 'v1.0-backtest-pre-match' },
      },
      include: {
        match: {
          include: {
            team1: { select: { id: true, name: true } },
            team2: { select: { id: true, name: true } },
            winner: { select: { id: true, name: true } },
          },
        },
        evaluations: true,
      },
      orderBy: [{ matchId: 'asc' }, { generatedAt: 'asc' }],
    });

    const earliestByMatch = new Map<number, (typeof preds)[number]>();
    for (const p of preds) {
      const cutoff = p.match.startDatetime ?? new Date(p.match.matchDate.getTime() + 24 * 60 * 60 * 1000);
      if (p.generatedAt >= cutoff) continue;
      if (!earliestByMatch.has(p.matchId)) {
        earliestByMatch.set(p.matchId, p);
      }
    }

    let newlyEvaluated = 0;
    for (const orig of earliestByMatch.values()) {
      if (orig.evaluations.length > 0) continue;
      const m = orig.match;
      const rt = (m.resultType ?? '').toLowerCase();
      const isExcluded = ['no result', 'abandoned', 'tie', 'draw'].some((k) => rt.includes(k)) && !m.winnerId;
      if (!m.winnerId && !isExcluded) continue;

      if (isExcluded) {
        await this.prisma.predictionEvaluation.create({
          data: {
            predictionId: orig.id,
            matchId: m.id,
            format: m.format,
            predictionStage: 'prospective_original',
            actualWinnerId: null,
            actualResult: m.resultType ?? 'No result',
            correctOutcome: false,
            logLoss: 0,
            brierScore: 0,
            evaluationStatus: 'excluded_no_result',
          },
        });
        newlyEvaluated += 1;
        continue;
      }

      const actualT1Win = m.winnerId === m.team1Id ? 1 : 0;
      const p1 = clamp(orig.teamAWinProbability / 100, 1e-4, 1 - 1e-4);
      const predictedCorrect = orig.predictedTeamId === m.winnerId;
      const ll = -(actualT1Win * Math.log(p1) + (1 - actualT1Win) * Math.log(1 - p1));
      const brier = (p1 - actualT1Win) ** 2;

      await this.prisma.predictionEvaluation.create({
        data: {
          predictionId: orig.id,
          matchId: m.id,
          format: m.format,
          predictionStage: 'prospective_original',
          actualWinnerId: m.winnerId,
          actualResult: m.winner?.name ? `${m.winner.name} won` : m.resultType ?? 'Completed',
          correctOutcome: predictedCorrect,
          logLoss: Number(ll.toFixed(4)),
          brierScore: Number(brier.toFixed(4)),
          evaluationStatus: 'evaluated',
        },
      });
      newlyEvaluated += 1;
    }

    const report = await this.getProspectiveValidationReport();
    return { newlyEvaluated, ...report };
  }

  async getProspectiveValidationReport() {
    const preds = await this.prisma.matchPrediction.findMany({
      where: { modelVersion: { not: 'v1.0-backtest-pre-match' } },
      include: {
        match: {
          include: {
            team1: { select: { id: true, name: true } },
            team2: { select: { id: true, name: true } },
            winner: { select: { id: true, name: true } },
          },
        },
        evaluations: true,
      },
      orderBy: [{ matchId: 'asc' }, { generatedAt: 'asc' }],
    });

    const grouped = new Map<number, (typeof preds)>();
    for (const p of preds) {
      const cutoff = p.match.startDatetime ?? new Date(p.match.matchDate.getTime() + 24 * 60 * 60 * 1000);
      if (p.generatedAt >= cutoff) continue;
      const list = grouped.get(p.matchId) ?? [];
      list.push(p);
      grouped.set(p.matchId, list);
    }

    let pendingMatches = 0;
    let resolvedMatches = 0;
    let excludedMatches = 0;
    let correctPredictions = 0;
    let incorrectPredictions = 0;
    const logLosses: number[] = [];
    const briers: number[] = [];
    const byFormatMap = new Map<string, { resolved: number; correct: number; logLosses: number[] }>();
    const records: Array<Record<string, unknown>> = [];

    for (const [matchId, list] of grouped.entries()) {
      const orig = list[0];
      const latest = list[list.length - 1];
      const m = orig.match;
      const evalRow = orig.evaluations[0];

      let status = 'PENDING';
      if (evalRow) {
        if (evalRow.evaluationStatus === 'excluded_no_result') {
          status = 'EXCLUDED_NO_RESULT';
          excludedMatches += 1;
        } else {
          status = evalRow.correctOutcome ? 'CORRECT' : 'INCORRECT';
          resolvedMatches += 1;
          if (evalRow.correctOutcome) correctPredictions += 1;
          else incorrectPredictions += 1;
          logLosses.push(evalRow.logLoss);
          briers.push(evalRow.brierScore);

          const fb = m.format.toUpperCase().includes('T20') ? 'T20' : m.format.toUpperCase().includes('ODI') ? 'ODI' : 'TEST';
          const bucket = byFormatMap.get(fb) ?? { resolved: 0, correct: 0, logLosses: [] };
          bucket.resolved += 1;
          if (evalRow.correctOutcome) bucket.correct += 1;
          bucket.logLosses.push(evalRow.logLoss);
          byFormatMap.set(fb, bucket);
        }
      } else {
        pendingMatches += 1;
      }

      records.push({
        matchId,
        teams: `${m.team1.name} vs ${m.team2.name}`,
        format: m.format,
        scheduledDate: m.matchDate.toISOString().slice(0, 10),
        originalPredictionId: orig.id,
        originalModelVersion: orig.modelVersion,
        originalGeneratedAt: orig.generatedAt,
        originalProbabilities: [orig.teamAWinProbability, orig.teamBWinProbability],
        latestPredictionId: latest.id,
        latestProbabilities: [latest.teamAWinProbability, latest.teamBWinProbability],
        status,
        actualWinner: m.winner?.name ?? null,
      });
    }

    const avg = (arr: number[]) => (arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4)) : null);
    const byFormat: Record<string, unknown> = {};
    for (const [fmt, b] of byFormatMap.entries()) {
      byFormat[fmt] = {
        resolved: b.resolved,
        correct: b.correct,
        accuracyPct: b.resolved > 0 ? Number(((b.correct / b.resolved) * 100).toFixed(2)) : null,
        logLoss: avg(b.logLosses),
      };
    }

    return {
      targetSampleCount: 100,
      totalProspectiveMatches: grouped.size,
      pendingMatches,
      resolvedMatches,
      excludedMatches,
      correctPredictions,
      incorrectPredictions,
      accuracyPct: resolvedMatches > 0 ? Number(((correctPredictions / resolvedMatches) * 100).toFixed(2)) : null,
      logLoss: avg(logLosses),
      brierScore: avg(briers),
      byFormat,
      records: records.slice(0, 100),
    };
  }

  async getLiveMatchWinProbability(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        team1: { select: { id: true, name: true } },
        team2: { select: { id: true, name: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const resultTypeUpper = (match.resultType ?? '').toUpperCase();
    if (resultTypeUpper.includes('ABANDON') || resultTypeUpper.includes('NO RESULT')) {
      return {
        matchId,
        isLiveModel: false,
        status: 'ABANDONED',
        reason: `Match result recorded as ${match.resultType}.`,
      };
    }

    if (match.winnerId != null || match.lifecycleStatus === 'FINALIZED') {
      return {
        matchId,
        isLiveModel: false,
        status: 'COMPLETED',
        reason: 'Match is already completed/finalized. Live in-play win probability applies only to active chases.',
      };
    }

    const fmtUpper = (match.format ?? '').toUpperCase();
    if (!fmtUpper.includes('T20')) {
      return {
        matchId,
        isLiveModel: false,
        status: 'FORMAT_NOT_SUPPORTED',
        reason: `Dedicated live chasing model currently supports T20 only (match format: ${match.format}).`,
      };
    }

    const inn1 = match.innings.find((i) => i.inningsNumber === 1);
    const inn2 = match.innings.find((i) => i.inningsNumber === 2);
    if (!inn1 || !inn2) {
      if (!inn1 && match.lifecycleStatus === 'SCHEDULED' && !match.isLive) {
        return {
          matchId,
          isLiveModel: false,
          status: 'MATCH_NOT_STARTED',
          reason: 'Match has not started yet; pre-match model applies.',
        };
      }
      return {
        matchId,
        isLiveModel: false,
        status: 'LIVE_DATA_UNAVAILABLE',
        reason: !inn1
          ? 'No live innings records stored for this match yet.'
          : '2nd-innings chase has not started yet; pre-match model applies.',
      };
    }

    const target = match.targetRuns ?? inn1.totalRuns + 1;
    if (
      target <= 0 ||
      inn2.legalBalls < 0 ||
      inn2.legalBalls > 120 ||
      inn2.totalWickets < 0 ||
      inn2.totalWickets > 10 ||
      inn2.totalRuns < 0
    ) {
      return {
        matchId,
        isLiveModel: false,
        status: 'INVALID_MATCH_STATE',
        reason: 'Innings state is out of valid T20 bounds (overs 0..20, wickets 0..10, target > 0).',
      };
    }

    const staleThresholdMs = 5 * 60 * 1000;
    const isStaleLive =
      match.isLive &&
      match.providerUpdatedAt != null &&
      Date.now() - match.providerUpdatedAt.getTime() > staleThresholdMs;
    const battingTeam = inn2.battingTeamId === match.team1Id ? match.team1 : match.team2;
    const bowlingTeam = inn2.battingTeamId === match.team1Id ? match.team2 : match.team1;

    const scriptCandidates = [
      path.resolve(process.cwd(), 'data-pipeline/predictions/predict_live_t20.py'),
      path.resolve(process.cwd(), '../data-pipeline/predictions/predict_live_t20.py'),
    ];
    const scriptPath = scriptCandidates.find((p) => fs.existsSync(p));
    if (!scriptPath) {
      throw new ServiceUnavailableException('Live T20 scorer script predict_live_t20.py not found.');
    }

    const result = await new Promise<Record<string, unknown> | null>((resolve) => {
      const child = spawn('python', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => {
        child.kill();
        resolve(null);
      }, 12000);
      child.stdout.on('data', (d) => {
        out += d.toString();
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve(null);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 || !out.trim()) return resolve(null);
        try {
          resolve(JSON.parse(out.trim()) as Record<string, unknown>);
        } catch {
          resolve(null);
        }
      });
      child.stdin.write(
        JSON.stringify({
          target,
          runs: inn2.totalRuns,
          wickets: inn2.totalWickets,
          legalBalls: inn2.legalBalls,
        }),
      );
      child.stdin.end();
    });

    if (!result) {
      throw new ServiceUnavailableException('Live T20 win-probability scorer failed or timed out.');
    }

    return {
      matchId,
      predictionType: isStaleLive ? 'STALE_LIVE_DATA' : 'LIVE_IN_PLAY',
      status: isStaleLive ? 'STALE_LIVE_DATA' : 'LIVE_IN_PLAY',
      isStale: isStaleLive,
      chasingTeam: battingTeam,
      defendingTeam: bowlingTeam,
      scoreSummary: `${battingTeam.name} ${inn2.totalRuns}/${inn2.totalWickets} (${Math.floor(inn2.legalBalls / 6)}.${inn2.legalBalls % 6} ov) chasing ${target}`,
      ...result,
    };
  }

  getGptIntelligenceStatus() {
    const rawEnabled = (process.env.OPENAI_FEATURE_ENABLED || 'false').trim().toLowerCase();
    const featureEnabled = ['1', 'true', 'yes', 'on'].includes(rawEnabled);
    const apiKeyConfigured = Boolean((process.env.OPENAI_API_KEY || '').trim());
    const model = (process.env.OPENAI_MODEL || 'gpt-6.2-sol').trim() || 'gpt-6.2-sol';
    const maxDailyBudgetUsd = Number(process.env.OPENAI_MAX_DAILY_BUDGET || '2.0');
    const mode = !featureEnabled
      ? 'disabled_by_flag'
      : !apiKeyConfigured
        ? 'disabled_no_key'
        : 'live';

    const repoRoot = path.resolve(process.cwd(), '..');
    const readJsonSafe = (relPath: string): Record<string, unknown> | null => {
      const fullPath = path.join(repoRoot, relPath);
      if (!fs.existsSync(fullPath)) return null;
      try {
        return JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Record<string, unknown>;
      } catch {
        return null;
      }
    };

    const ledger = readJsonSafe('data/reports/gpt_usage_ledger.json');
    const enrichment = readJsonSafe('data/reports/task11_enrichment_registry.json');
    const todayKey = new Date().toISOString().slice(0, 10);
    const days = (ledger?.days as Record<string, unknown>) || {};
    const todayUsage = (days[todayKey] as Record<string, unknown>) || {
      calls: 0,
      cacheHits: 0,
      errors: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedUsd: 0,
    };

    return {
      provider: 'openai-responses-api',
      mode,
      featureEnabled,
      apiKeyConfigured,
      model,
      supportedModels: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'],
      maxDailyBudgetUsd: Number.isFinite(maxDailyBudgetUsd) ? maxDailyBudgetUsd : 2.0,
      todayUsage,
      probabilityAuthority: 'ml-models-only (v18.0-elo-player-ml & live-t20-chase-v1)',
      enrichmentBuckets: (enrichment?.enrichmentBuckets as Record<string, unknown>) || null,
      reason:
        mode === 'disabled_by_flag'
          ? 'OPENAI_FEATURE_ENABLED is false (feature-flagged off). Existing ML models run normally.'
          : mode === 'disabled_no_key'
            ? 'Not configured (OPENAI_API_KEY missing). Existing ML models run normally.'
            : `OpenAI Responses API enabled (${model}).`,
    };
  }
}
