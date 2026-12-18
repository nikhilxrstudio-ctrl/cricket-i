import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  classifyFormatBucket,
  classifyPhase,
  computeBallsPerBoundary,
  computeBattingAverage,
  computeBattingStrikeRate,
  computePercentage,
  computeStdDev,
  formatHighestScore,
} from './batting.utils';
import { QueryBattingDto } from './dto/query-batting.dto';

const DATASET_SCOPE = 'Imported Cricsheet historical dataset (completed matches in PostgreSQL)';

@Injectable()
export class BattingService {
  constructor(private readonly prisma: PrismaService) {}

  private buildMatchWhereSql(query: QueryBattingDto): Prisma.Sql {
    const clauses: Prisma.Sql[] = [];
    if (query.format) {
      clauses.push(Prisma.sql`LOWER(m.format) = LOWER(${query.format})`);
    }
    if (query.competitionId) {
      clauses.push(Prisma.sql`m.competition_id = ${query.competitionId}`);
    }
    if (query.seasonId) {
      clauses.push(Prisma.sql`m.season_id = ${query.seasonId}`);
    }
    if (query.startDate) {
      clauses.push(Prisma.sql`m.match_date >= ${new Date(query.startDate)}`);
    }
    if (query.endDate) {
      clauses.push(Prisma.sql`m.match_date <= ${new Date(query.endDate)}`);
    }
    if (query.venueId) {
      clauses.push(Prisma.sql`m.venue_id = ${query.venueId}`);
    }
    if (query.teamId) {
      clauses.push(Prisma.sql`mi.batting_team_id = ${query.teamId}`);
    }
    if (query.opponentId) {
      clauses.push(Prisma.sql`mi.bowling_team_id = ${query.opponentId}`);
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      clauses.push(Prisma.sql`(p.name ILIKE ${pattern} OR COALESCE(p.full_name, '') ILIKE ${pattern})`);
    }
    if (clauses.length === 0) return Prisma.empty;
    return Prisma.sql`AND ${Prisma.join(clauses, ' AND ')}`;
  }

  private buildPhaseSql(phase?: string): Prisma.Sql {
    if (!phase) return Prisma.empty;
    const p = phase.toLowerCase();
    if (p === 'powerplay' || p === 'early') {
      return Prisma.sql`AND (
        (LOWER(m.format) = 'odi' AND d.over_number < 10) OR
        (LOWER(m.format) IN ('test', 'mdm') AND d.over_number < 20) OR
        (LOWER(m.format) NOT IN ('odi', 'test', 'mdm') AND d.over_number < 6)
      )`;
    }
    if (p === 'middle') {
      return Prisma.sql`AND (
        (LOWER(m.format) = 'odi' AND d.over_number >= 10 AND d.over_number < 40) OR
        (LOWER(m.format) IN ('test', 'mdm') AND d.over_number >= 20 AND d.over_number < 60) OR
        (LOWER(m.format) NOT IN ('odi', 'test', 'mdm') AND d.over_number >= 6 AND d.over_number < 15)
      )`;
    }
    if (p === 'death' || p === 'late') {
      return Prisma.sql`AND (
        (LOWER(m.format) = 'odi' AND d.over_number >= 40) OR
        (LOWER(m.format) IN ('test', 'mdm') AND d.over_number >= 60) OR
        (LOWER(m.format) NOT IN ('odi', 'test', 'mdm') AND d.over_number >= 15)
      )`;
    }
    return Prisma.empty;
  }

  private async ensurePlayer(playerId: number) {
    if (!playerId || Number.isNaN(playerId)) {
      throw new BadRequestException('Valid playerId is required');
    }
    const player = await this.prisma.player.findUnique({
      where: { id: playerId },
      select: {
        id: true,
        name: true,
        fullName: true,
        country: true,
        role: true,
        battingStyle: true,
        bowlingStyle: true,
        imageUrl: true,
      },
    });
    if (!player) throw new NotFoundException(`Player ${playerId} not found`);
    return player;
  }

  async getOverview(format?: string) {
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const minQualBalls = format?.toUpperCase() === 'TEST' ? 120 : 60;
    const minQualInnings = 5;

    const [summaryRows, topRunScorers, highestAverages, highestStrikeRates, recentPerformances] =
      await Promise.all([
        this.prisma.$queryRaw<
          Array<{
            totalBatters: bigint;
            totalInnings: bigint;
            totalMatches: bigint;
            totalRuns: bigint;
            totalBalls: bigint;
            totalHundreds: bigint;
            totalFifties: bigint;
            totalFours: bigint;
            totalSixes: bigint;
          }>
        >(Prisma.sql`
          SELECT
            COUNT(DISTINCT bc.player_id) AS "totalBatters",
            COUNT(DISTINCT bc.innings_id) AS "totalInnings",
            COUNT(DISTINCT bc.match_id) AS "totalMatches",
            COALESCE(SUM(bc.runs), 0) AS "totalRuns",
            COALESCE(SUM(bc.balls_faced), 0) AS "totalBalls",
            COUNT(*) FILTER (WHERE bc.runs >= 100) AS "totalHundreds",
            COUNT(*) FILTER (WHERE bc.runs >= 50 AND bc.runs < 100) AS "totalFifties",
            COALESCE(SUM(bc.fours), 0) AS "totalFours",
            COALESCE(SUM(bc.sixes), 0) AS "totalSixes"
          FROM batting_scorecards bc
          JOIN matches m ON m.id = bc.match_id
          WHERE 1=1 ${formatSql}
        `),
        this.getRankingsList({ format, metric: 'runs', minInnings: 1, minBalls: 1, limit: 10 }),
        this.getRankingsList({ format, metric: 'average', minInnings: minQualInnings, minBalls: minQualBalls, limit: 10 }),
        this.getRankingsList({ format, metric: 'strikeRate', minInnings: minQualInnings, minBalls: minQualBalls, limit: 10 }),
        this.prisma.$queryRaw<
          Array<{
            scorecardId: number;
            playerId: number;
            playerName: string;
            imageUrl: string | null;
            matchId: number;
            matchDate: Date;
            format: string;
            opponentName: string;
            runs: number;
            ballsFaced: number;
            fours: number;
            sixes: number;
            strikeRate: number;
            isOut: boolean;
            dismissalKind: string | null;
          }>
        >(Prisma.sql`
          SELECT
            bc.id AS "scorecardId",
            p.id AS "playerId",
            COALESCE(p.full_name, p.name) AS "playerName",
            p.image_url AS "imageUrl",
            m.id AS "matchId",
            m.match_date AS "matchDate",
            m.format,
            opp.name AS "opponentName",
            bc.runs,
            bc.balls_faced AS "ballsFaced",
            bc.fours,
            bc.sixes,
            bc.strike_rate AS "strikeRate",
            bc.is_out AS "isOut",
            bc.dismissal_kind AS "dismissalKind"
          FROM batting_scorecards bc
          JOIN players p ON p.id = bc.player_id
          JOIN matches m ON m.id = bc.match_id
          JOIN match_innings mi ON mi.id = bc.innings_id
          JOIN teams opp ON opp.id = mi.bowling_team_id
          WHERE bc.runs >= 30 ${formatSql}
          ORDER BY m.match_date DESC, bc.runs DESC
          LIMIT 10
        `),
      ]);

    const s = summaryRows[0];
    const totalRuns = Number(s?.totalRuns || 0);
    const totalBalls = Number(s?.totalBalls || 0);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      strikeRateMethod: 'Aggregate (totalRuns / totalBallsFaced) * 100 across all recorded batting innings',
      summary: {
        totalBatters: Number(s?.totalBatters || 0),
        totalInnings: Number(s?.totalInnings || 0),
        totalMatches: Number(s?.totalMatches || 0),
        totalRuns,
        totalBallsFaced: totalBalls,
        totalHundreds: Number(s?.totalHundreds || 0),
        totalFifties: Number(s?.totalFifties || 0),
        totalFours: Number(s?.totalFours || 0),
        totalSixes: Number(s?.totalSixes || 0),
        averageStrikeRate: computeBattingStrikeRate(totalRuns, totalBalls),
      },
      topRunScorers: topRunScorers.items,
      highestAverages: highestAverages.items,
      highestStrikeRates: highestStrikeRates.items,
      qualification: { minBalls: minQualBalls, minInnings: minQualInnings },
      recentPerformances: recentPerformances.map((r) => ({
        ...r,
        matchDate: r.matchDate.toISOString().slice(0, 10),
        scoreDisplay: formatHighestScore(r.runs, r.isOut),
      })),
    };
  }

  async getLeaderboard(query: QueryBattingDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const offset = (page - 1) * limit;
    const minBalls = query.minBalls ?? 0;
    const minInnings = query.minInnings ?? 0;

    if (query.phase) {
      return this.getPhaseFilteredLeaderboard(query, page, limit, offset);
    }

    const whereSql = this.buildMatchWhereSql(query);
    const sortColumnMap: Record<string, string> = {
      runs: '"runs"',
      average: '"average"',
      strikeRate: '"strikeRate"',
      hundreds: '"hundreds"',
      fifties: '"fifties"',
      fours: '"fours"',
      sixes: '"sixes"',
      highestScore: '"highestScore"',
      innings: '"innings"',
    };
    const sortCol = sortColumnMap[query.sortBy || 'runs'] || '"runs"';
    const sortDir = (query.sortOrder?.toUpperCase() as 'ASC' | 'DESC') || 'DESC';

    const rows = await this.prisma.$queryRaw<
      Array<{
        playerId: number;
        playerName: string;
        imageUrl: string | null;
        country: string | null;
        battingStyle: string | null;
        matches: bigint;
        innings: bigint;
        notOuts: bigint;
        dismissals: bigint;
        runs: bigint;
        ballsFaced: bigint;
        fours: bigint;
        sixes: bigint;
        hundreds: bigint;
        fifties: bigint;
        thirties: bigint;
        ducks: bigint;
        highestScore: number;
        highestIsOut: boolean;
        average: number | null;
        strikeRate: number | null;
        totalCount: bigint;
      }>
    >(Prisma.sql`
      WITH agg AS (
        SELECT
          p.id AS "playerId",
          COALESCE(p.full_name, p.name) AS "playerName",
          p.image_url AS "imageUrl",
          p.country,
          p.batting_style AS "battingStyle",
          COUNT(DISTINCT bc.match_id) AS "matches",
          COUNT(DISTINCT bc.innings_id) AS "innings",
          COUNT(*) FILTER (WHERE bc.is_out = false) AS "notOuts",
          COUNT(*) FILTER (WHERE bc.is_out = true) AS "dismissals",
          SUM(bc.runs) AS "runs",
          SUM(bc.balls_faced) AS "ballsFaced",
          SUM(bc.fours) AS "fours",
          SUM(bc.sixes) AS "sixes",
          COUNT(*) FILTER (WHERE bc.runs >= 100) AS "hundreds",
          COUNT(*) FILTER (WHERE bc.runs >= 50 AND bc.runs < 100) AS "fifties",
          COUNT(*) FILTER (WHERE bc.runs >= 30 AND bc.runs < 50) AS "thirties",
          COUNT(*) FILTER (WHERE bc.runs = 0 AND bc.is_out = true) AS "ducks",
          (ARRAY_AGG(bc.runs ORDER BY bc.runs DESC, bc.is_out ASC))[1] AS "highestScore",
          (ARRAY_AGG(bc.is_out ORDER BY bc.runs DESC, bc.is_out ASC))[1] AS "highestIsOut"
        FROM batting_scorecards bc
        JOIN players p ON p.id = bc.player_id
        JOIN matches m ON m.id = bc.match_id
        JOIN match_innings mi ON mi.id = bc.innings_id
        WHERE 1=1 ${whereSql}
        GROUP BY p.id, p.name, p.full_name, p.image_url, p.country, p.batting_style
        HAVING SUM(bc.balls_faced) >= ${minBalls} AND COUNT(DISTINCT bc.innings_id) >= ${minInnings}
      ),
      scored AS (
        SELECT
          *,
          CASE WHEN "dismissals" > 0 THEN ROUND(("runs"::numeric / "dismissals"::numeric), 2)::float ELSE NULL END AS "average",
          CASE WHEN "ballsFaced" > 0 THEN ROUND((("runs"::numeric * 100.0) / "ballsFaced"::numeric), 2)::float ELSE NULL END AS "strikeRate"
        FROM agg
      )
      SELECT *, COUNT(*) OVER() AS "totalCount"
      FROM scored
      ORDER BY ${Prisma.raw(`${sortCol} ${sortDir} NULLS LAST`)}, "runs" DESC, "innings" ASC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
    const data = rows.map((r, idx) => {
      const runs = Number(r.runs);
      const fours = Number(r.fours);
      const sixes = Number(r.sixes);
      const boundaryRuns = fours * 4 + sixes * 6;
      return {
        rank: offset + idx + 1,
        playerId: r.playerId,
        playerName: r.playerName,
        imageUrl: r.imageUrl,
        country: r.country,
        battingStyle: r.battingStyle,
        matches: Number(r.matches),
        innings: Number(r.innings),
        notOuts: Number(r.notOuts),
        dismissals: Number(r.dismissals),
        runs,
        ballsFaced: Number(r.ballsFaced),
        fours,
        sixes,
        boundaryRuns,
        boundaryPct: computePercentage(boundaryRuns, runs),
        hundreds: Number(r.hundreds),
        fifties: Number(r.fifties),
        thirties: Number(r.thirties),
        ducks: Number(r.ducks),
        highestScore: r.highestScore,
        highestScoreDisplay: formatHighestScore(r.highestScore, r.highestIsOut),
        average: r.average,
        strikeRate: r.strikeRate,
      };
    });

    return {
      datasetScope: DATASET_SCOPE,
      data,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  private async getPhaseFilteredLeaderboard(query: QueryBattingDto, page: number, limit: number, offset: number) {
    const whereSql = this.buildMatchWhereSql(query);
    const phaseSql = this.buildPhaseSql(query.phase);
    const minBalls = query.minBalls ?? 20;
    const minInnings = query.minInnings ?? 2;

    const rows = await this.prisma.$queryRaw<
      Array<{
        playerId: number;
        playerName: string;
        imageUrl: string | null;
        country: string | null;
        battingStyle: string | null;
        matches: bigint;
        innings: bigint;
        runs: bigint;
        ballsFaced: bigint;
        fours: bigint;
        sixes: bigint;
        dotBalls: bigint;
        dismissals: bigint;
        totalCount: bigint;
      }>
    >(Prisma.sql`
      WITH agg AS (
        SELECT
          p.id AS "playerId",
          COALESCE(p.full_name, p.name) AS "playerName",
          p.image_url AS "imageUrl",
          p.country,
          p.batting_style AS "battingStyle",
          COUNT(DISTINCT d.match_id) AS "matches",
          COUNT(DISTINCT d.innings_id) AS "innings",
          SUM(d.runs_batter) AS "runs",
          SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END) AS "ballsFaced",
          SUM(CASE WHEN d.runs_batter = 4 THEN 1 ELSE 0 END) AS "fours",
          SUM(CASE WHEN d.runs_batter = 6 THEN 1 ELSE 0 END) AS "sixes",
          SUM(CASE WHEN d.wide_runs = 0 AND d.runs_batter = 0 THEN 1 ELSE 0 END) AS "dotBalls",
          SUM(CASE WHEN d.is_wicket AND d.player_out_id = d.batter_id AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN ('retired hurt', 'retired not out') THEN 1 ELSE 0 END) AS "dismissals"
        FROM match_deliveries d
        JOIN players p ON p.id = d.batter_id
        JOIN matches m ON m.id = d.match_id
        JOIN match_innings mi ON mi.id = d.innings_id
        WHERE 1=1 ${whereSql} ${phaseSql}
        GROUP BY p.id, p.name, p.full_name, p.image_url, p.country, p.batting_style
        HAVING SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END) >= ${minBalls}
          AND COUNT(DISTINCT d.innings_id) >= ${minInnings}
      )
      SELECT *, COUNT(*) OVER() AS "totalCount"
      FROM agg
      ORDER BY (CASE WHEN "ballsFaced" > 0 THEN ("runs"::float * 100.0 / "ballsFaced") ELSE 0 END) DESC, "runs" DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
    const data = rows.map((r, idx) => {
      const runs = Number(r.runs);
      const balls = Number(r.ballsFaced);
      const fours = Number(r.fours);
      const sixes = Number(r.sixes);
      const dismissals = Number(r.dismissals);
      const boundaryRuns = fours * 4 + sixes * 6;
      return {
        rank: offset + idx + 1,
        playerId: r.playerId,
        playerName: r.playerName,
        imageUrl: r.imageUrl,
        country: r.country,
        battingStyle: r.battingStyle,
        matches: Number(r.matches),
        innings: Number(r.innings),
        notOuts: Math.max(0, Number(r.innings) - dismissals),
        dismissals,
        runs,
        ballsFaced: balls,
        fours,
        sixes,
        boundaryRuns,
        boundaryPct: computePercentage(boundaryRuns, runs),
        hundreds: 0,
        fifties: 0,
        thirties: 0,
        ducks: 0,
        highestScore: null,
        highestScoreDisplay: '—',
        average: computeBattingAverage(runs, dismissals),
        strikeRate: computeBattingStrikeRate(runs, balls),
        dotBallPct: computePercentage(Number(r.dotBalls), balls),
      };
    });

    return {
      datasetScope: DATASET_SCOPE,
      phase: query.phase,
      data,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getRankingsList(opts: {
    format?: string;
    metric?: string;
    minBalls?: number;
    minInnings?: number;
    limit?: number;
  }) {
    const metric = opts.metric || 'runs';
    const minBalls = opts.minBalls ?? (metric === 'runs' ? 1 : 60);
    const minInnings = opts.minInnings ?? (metric === 'runs' ? 1 : 5);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 15));

    const res = await this.getLeaderboard({
      format: opts.format,
      minBalls,
      minInnings,
      sortBy: metric,
      sortOrder: 'desc',
      page: 1,
      limit,
    });

    return {
      metric,
      format: opts.format || 'ALL',
      qualification: { minBalls, minInnings },
      items: res.data,
    };
  }

  async getAllRankings(format?: string, minBalls?: number, minInnings?: number, limit = 10) {
    const qBalls = minBalls ?? (format?.toUpperCase() === 'TEST' ? 120 : 60);
    const qInn = minInnings ?? 5;
    const phaseBalls = format?.toUpperCase() === 'TEST' ? 60 : 30;

    const [
      mostRuns,
      bestAverage,
      bestStrikeRate,
      mostHundreds,
      mostFifties,
      mostFours,
      mostSixes,
      bestPowerplay,
      bestMiddle,
      bestDeath,
      consistentPool,
    ] = await Promise.all([
      this.getRankingsList({ format, metric: 'runs', minBalls: 1, minInnings: 1, limit }),
      this.getRankingsList({ format, metric: 'average', minBalls: qBalls, minInnings: qInn, limit }),
      this.getRankingsList({ format, metric: 'strikeRate', minBalls: qBalls, minInnings: qInn, limit }),
      this.getRankingsList({ format, metric: 'hundreds', minBalls: 1, minInnings: 1, limit }),
      this.getRankingsList({ format, metric: 'fifties', minBalls: 1, minInnings: 1, limit }),
      this.getRankingsList({ format, metric: 'fours', minBalls: 1, minInnings: 1, limit }),
      this.getRankingsList({ format, metric: 'sixes', minBalls: 1, minInnings: 1, limit }),
      this.getLeaderboard({ format, phase: 'powerplay', minBalls: phaseBalls, minInnings: 2, page: 1, limit }),
      this.getLeaderboard({ format, phase: 'middle', minBalls: phaseBalls, minInnings: 2, page: 1, limit }),
      this.getLeaderboard({ format, phase: 'death', minBalls: Math.max(20, phaseBalls - 10), minInnings: 2, page: 1, limit }),
      this.getLeaderboard({ format, minBalls: qBalls, minInnings: Math.max(qInn, 6), sortBy: 'average', sortOrder: 'desc', page: 1, limit: 30 }),
    ]);

    const mostConsistent = [...consistentPool.data]
      .sort((a, b) => (b.average ?? 0) - (a.average ?? 0) || b.innings - a.innings)
      .slice(0, limit);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      categories: {
        mostRuns,
        bestAverage,
        bestStrikeRate,
        mostHundreds,
        mostFifties,
        mostFours,
        mostSixes,
        bestPowerplay: {
          metric: 'powerplayStrikeRate',
          format: format || 'ALL',
          qualification: { minBalls: phaseBalls, minInnings: 2 },
          items: bestPowerplay.data,
        },
        bestMiddle: {
          metric: 'middleStrikeRate',
          format: format || 'ALL',
          qualification: { minBalls: phaseBalls, minInnings: 2 },
          items: bestMiddle.data,
        },
        bestDeath: {
          metric: 'deathStrikeRate',
          format: format || 'ALL',
          qualification: { minBalls: Math.max(20, phaseBalls - 10), minInnings: 2 },
          items: bestDeath.data,
        },
        mostConsistent: {
          metric: 'consistency',
          format: format || 'ALL',
          qualification: { minBalls: qBalls, minInnings: Math.max(qInn, 6) },
          items: mostConsistent,
        },
      },
    };
  }

  async getBatterProfile(playerId: number, format?: string) {
    const player = await this.ensurePlayer(playerId);
    const [stats, formatAnalysis, recentForm] = await Promise.all([
      this.getBatterStatistics(playerId, format),
      this.getBatterFormatAnalysis(playerId),
      this.getBatterRecentForm(playerId, format, 10),
    ]);

    return {
      datasetScope: DATASET_SCOPE,
      player,
      imageAvailable: Boolean(player.imageUrl),
      careerSummary: stats.basic,
      advancedSummary: stats.advanced,
      milestones: stats.milestones,
      chasingVsBattingFirst: stats.chasingVsBattingFirst,
      byFormat: formatAnalysis.byFormat,
      bySeason: formatAnalysis.bySeason,
      byCompetition: formatAnalysis.byCompetition,
      byTeam: formatAnalysis.byTeam,
      recentMatches: recentForm.recentInnings,
    };
  }

  async getBatterStatistics(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const formatWhere = format ? { match: { format: { equals: format, mode: 'insensitive' as const } } } : {};

    const [cards, deliveries] = await Promise.all([
      this.prisma.battingScorecard.findMany({
        where: { playerId, ...formatWhere },
        include: {
          match: {
            select: {
              id: true,
              matchDate: true,
              format: true,
              winnerId: true,
              resultType: true,
              ballsPerOver: true,
            },
          },
          innings: {
            select: {
              inningsNumber: true,
              battingTeamId: true,
            },
          },
        },
        orderBy: { match: { matchDate: 'desc' } },
      }),
      this.prisma.matchDelivery.findMany({
        where: { batterId: playerId, ...formatWhere },
        select: {
          inningsId: true,
          deliveryNumber: true,
          overNumber: true,
          wideRuns: true,
          runsBatter: true,
        },
        orderBy: [{ inningsId: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      }),
    ]);

    const matchesSet = new Set(cards.map((c) => c.matchId));
    const inningsCount = cards.length;
    const dismissals = cards.filter((c) => c.isOut).length;
    const notOuts = inningsCount - dismissals;
    const runs = cards.reduce((s, c) => s + c.runs, 0);
    const ballsFaced = cards.reduce((s, c) => s + c.ballsFaced, 0);
    const fours = cards.reduce((s, c) => s + c.fours, 0);
    const sixes = cards.reduce((s, c) => s + c.sixes, 0);
    const boundaryRuns = fours * 4 + sixes * 6;
    const boundaries = fours + sixes;

    let highestScore: number | null = null;
    let highestScoreDisplay: string | null = null;
    if (cards.length > 0) {
      const sorted = [...cards].sort((a, b) => b.runs - a.runs || Number(a.isOut) - Number(b.isOut));
      highestScore = sorted[0].runs;
      highestScoreDisplay = formatHighestScore(sorted[0].runs, sorted[0].isOut);
    }

    // Milestones (non-overlapping bands + cumulative 30+/50+/100+)
    const thirties = cards.filter((c) => c.runs >= 30 && c.runs < 50).length;
    const fifties = cards.filter((c) => c.runs >= 50 && c.runs < 100).length;
    const hundreds = cards.filter((c) => c.runs >= 100).length;
    const oneFifties = cards.filter((c) => c.runs >= 150 && c.runs < 200).length;
    const twoHundreds = cards.filter((c) => c.runs >= 200).length;
    const ducks = cards.filter((c) => c.runs === 0 && c.isOut).length;
    const mostBoundariesInInnings = cards.length > 0 ? Math.max(...cards.map((c) => c.fours + c.sixes)) : 0;

    // Delivery-level scoring breakdown (exclude wides from balls faced)
    let dotBalls = 0;
    let singles = 0;
    let doubles = 0;
    let triples = 0;
    let first10Runs = 0;
    let first10Balls = 0;
    const ballsPerInn = new Map<number, number>();

    for (const d of deliveries) {
      if (d.wideRuns > 0) continue;
      if (d.runsBatter === 0) dotBalls += 1;
      else if (d.runsBatter === 1) singles += 1;
      else if (d.runsBatter === 2) doubles += 1;
      else if (d.runsBatter === 3) triples += 1;

      const count = (ballsPerInn.get(d.inningsId) ?? 0) + 1;
      ballsPerInn.set(d.inningsId, count);
      if (count <= 10) {
        first10Balls += 1;
        first10Runs += d.runsBatter;
      }
    }

    // Chasing vs Batting First
    const batFirstCards = cards.filter((c) => c.innings.inningsNumber === 1);
    const chaseCards = cards.filter((c) => c.innings.inningsNumber === 2);
    const summarizeSplit = (list: typeof cards) => {
      const r = list.reduce((s, c) => s + c.runs, 0);
      const b = list.reduce((s, c) => s + c.ballsFaced, 0);
      const d = list.filter((c) => c.isOut).length;
      const wins = list.filter((c) => c.match.winnerId && c.match.winnerId === c.innings.battingTeamId).length;
      return {
        innings: list.length,
        runs: r,
        ballsFaced: b,
        dismissals: d,
        average: computeBattingAverage(r, d),
        strikeRate: computeBattingStrikeRate(r, b),
        winsInSplit: wins,
      };
    };

    const runList = cards.map((c) => c.runs);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      basic: {
        matches: matchesSet.size,
        innings: inningsCount,
        notOuts,
        dismissals,
        runs,
        ballsFaced,
        average: computeBattingAverage(runs, dismissals),
        strikeRate: computeBattingStrikeRate(runs, ballsFaced),
        highestScore,
        highestScoreDisplay,
        hundreds,
        fifties,
        thirties,
        fours,
        sixes,
        boundaryRuns,
        boundaryPct: computePercentage(boundaryRuns, runs),
        dotBalls,
      },
      advanced: {
        runsPerInnings: inningsCount > 0 ? Number((runs / inningsCount).toFixed(2)) : null,
        ballsPerBoundary: computeBallsPerBoundary(ballsFaced, boundaries),
        boundaryFrequencyPct: computePercentage(boundaries, ballsFaced),
        dotBallPct: computePercentage(dotBalls, ballsFaced),
        singlePct: computePercentage(singles, ballsFaced),
        doublePct: computePercentage(doubles, ballsFaced),
        triplePct: computePercentage(triples, ballsFaced),
        fourPct: computePercentage(fours, ballsFaced),
        sixPct: computePercentage(sixes, ballsFaced),
        avgRunsPerOverWhileBatting: ballsFaced > 0 ? Number(((runs / ballsFaced) * 6).toFixed(2)) : null,
        first10Balls: {
          balls: first10Balls,
          runs: first10Runs,
          strikeRate: computeBattingStrikeRate(first10Runs, first10Balls),
        },
        consistencyStdDev: computeStdDev(runList),
      },
      milestones: {
        thirtyPlus: cards.filter((c) => c.runs >= 30).length,
        fiftyPlus: cards.filter((c) => c.runs >= 50).length,
        hundredPlus: hundreds,
        oneFiftyPlus: oneFifties + twoHundreds,
        twoHundredPlus: twoHundreds,
        ducks,
        mostBoundariesInInnings,
      },
      chasingVsBattingFirst: {
        battingFirst: summarizeSplit(batFirstCards),
        chasing: summarizeSplit(chaseCards),
      },
    };
  }

  async getBatterMatches(playerId: number, format?: string, page = 1, limit = 25) {
    await this.ensurePlayer(playerId);
    const where: Prisma.BattingScorecardWhereInput = {
      playerId,
      ...(format ? { match: { format: { equals: format, mode: 'insensitive' } } } : {}),
    };
    const skip = (page - 1) * limit;
    const [total, cards] = await Promise.all([
      this.prisma.battingScorecard.count({ where }),
      this.prisma.battingScorecard.findMany({
        where,
        skip,
        take: limit,
        orderBy: { match: { matchDate: 'desc' } },
        include: {
          match: {
            select: {
              id: true,
              matchDate: true,
              format: true,
              resultType: true,
              competition: { select: { name: true } },
              season: { select: { label: true } },
              venue: { select: { name: true, city: true } },
            },
          },
          innings: {
            select: {
              inningsNumber: true,
              battingTeam: { select: { name: true } },
              bowlingTeam: { select: { name: true } },
            },
          },
          bowler: { select: { id: true, name: true, fullName: true } },
        },
      }),
    ]);

    return {
      datasetScope: DATASET_SCOPE,
      data: cards.map((c) => ({
        scorecardId: c.id,
        matchId: c.matchId,
        inningsId: c.inningsId,
        inningsNumber: c.innings.inningsNumber,
        matchDate: c.match.matchDate.toISOString().slice(0, 10),
        format: c.match.format,
        competition: c.match.competition?.name ?? null,
        season: c.match.season?.label ?? null,
        venue: c.match.venue?.name ?? null,
        team: c.innings.battingTeam.name,
        opponent: c.innings.bowlingTeam.name,
        runs: c.runs,
        scoreDisplay: formatHighestScore(c.runs, c.isOut),
        ballsFaced: c.ballsFaced,
        fours: c.fours,
        sixes: c.sixes,
        strikeRate: c.strikeRate,
        isOut: c.isOut,
        dismissalKind: c.dismissalKind,
        dismissedBy: c.bowler ? c.bowler.fullName || c.bowler.name : null,
        resultSummary: c.match.resultType ?? null,
      })),
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getBatterInnings(playerId: number, format?: string, page = 1, limit = 25) {
    return this.getBatterMatches(playerId, format, page, limit);
  }

  async getBatterFormatAnalysis(playerId: number) {
    await this.ensurePlayer(playerId);
    const cards = await this.prisma.battingScorecard.findMany({
      where: { playerId },
      include: {
        match: {
          select: {
            id: true,
            format: true,
            competition: { select: { id: true, name: true } },
            season: { select: { label: true } },
          },
        },
        innings: { select: { battingTeam: { select: { id: true, name: true } } } },
      },
    });

    const groupStats = (list: typeof cards) => {
      const matches = new Set(list.map((c) => c.matchId)).size;
      const innings = list.length;
      const runs = list.reduce((s, c) => s + c.runs, 0);
      const ballsFaced = list.reduce((s, c) => s + c.ballsFaced, 0);
      const dismissals = list.filter((c) => c.isOut).length;
      const fours = list.reduce((s, c) => s + c.fours, 0);
      const sixes = list.reduce((s, c) => s + c.sixes, 0);
      const hundreds = list.filter((c) => c.runs >= 100).length;
      const fifties = list.filter((c) => c.runs >= 50 && c.runs < 100).length;
      const best = [...list].sort((a, b) => b.runs - a.runs || Number(a.isOut) - Number(b.isOut))[0];
      return {
        matches,
        innings,
        notOuts: innings - dismissals,
        runs,
        ballsFaced,
        average: computeBattingAverage(runs, dismissals),
        strikeRate: computeBattingStrikeRate(runs, ballsFaced),
        highestScore: best ? formatHighestScore(best.runs, best.isOut) : null,
        hundreds,
        fifties,
        fours,
        sixes,
      };
    };

    const byFormatBucket = new Map<string, typeof cards>();
    const bySeasonMap = new Map<string, typeof cards>();
    const byCompMap = new Map<string, typeof cards>();
    const byTeamMap = new Map<string, typeof cards>();

    for (const c of cards) {
      const fmtKey = classifyFormatBucket(c.match.format, c.match.competition?.name);
      byFormatBucket.set(fmtKey, [...(byFormatBucket.get(fmtKey) ?? []), c]);

      const sKey = c.match.season?.label ?? 'Unspecified';
      bySeasonMap.set(sKey, [...(bySeasonMap.get(sKey) ?? []), c]);

      const cKey = c.match.competition?.name ?? 'Other';
      byCompMap.set(cKey, [...(byCompMap.get(cKey) ?? []), c]);

      const tKey = c.innings.battingTeam.name;
      byTeamMap.set(tKey, [...(byTeamMap.get(tKey) ?? []), c]);
    }

    return {
      datasetScope: DATASET_SCOPE,
      byFormat: Array.from(byFormatBucket.entries())
        .map(([formatBucket, list]) => ({ format: formatBucket, ...groupStats(list) }))
        .sort((a, b) => b.runs - a.runs),
      bySeason: Array.from(bySeasonMap.entries())
        .map(([season, list]) => ({ season, ...groupStats(list) }))
        .sort((a, b) => b.season.localeCompare(a.season)),
      byCompetition: Array.from(byCompMap.entries())
        .map(([competitionName, list]) => ({ competitionName, ...groupStats(list) }))
        .sort((a, b) => b.runs - a.runs)
        .slice(0, 20),
      byTeam: Array.from(byTeamMap.entries())
        .map(([teamName, list]) => ({ teamName, ...groupStats(list) }))
        .sort((a, b) => b.runs - a.runs),
    };
  }

  async getBatterPhaseAnalysis(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: {
        batterId: playerId,
        ...(format ? { match: { format: { equals: format, mode: 'insensitive' } } } : {}),
      },
      select: {
        overNumber: true,
        wideRuns: true,
        runsBatter: true,
        isWicket: true,
        wicketKind: true,
        playerOutId: true,
        batterId: true,
        match: { select: { format: true } },
      },
    });

    const buckets: Record<
      'powerplay' | 'middle' | 'death',
      {
        label: string;
        overRangeLabel: string;
        isConfiguredRange: boolean;
        runs: number;
        ballsFaced: number;
        fours: number;
        sixes: number;
        dotBalls: number;
        singlesAndDoubles: number;
        wicketsLost: number;
      }
    > = {
      powerplay: {
        label: format === 'ODI' ? 'Powerplay (Overs 1-10)' : format === 'Test' ? 'Early Overs (Configured 1-20)' : 'Powerplay',
        overRangeLabel: format === 'ODI' ? '1-10' : format === 'Test' ? '1-20 (configured)' : '1-6 (T20) / 1-10 (ODI)',
        isConfiguredRange: format?.toUpperCase() === 'TEST',
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        dotBalls: 0,
        singlesAndDoubles: 0,
        wicketsLost: 0,
      },
      middle: {
        label: format === 'ODI' ? 'Middle Overs (Overs 11-40)' : format === 'Test' ? 'Middle Overs (Configured 21-60)' : 'Middle Overs',
        overRangeLabel: format === 'ODI' ? '11-40' : format === 'Test' ? '21-60 (configured)' : '7-15 (T20) / 11-40 (ODI)',
        isConfiguredRange: format?.toUpperCase() === 'TEST',
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        dotBalls: 0,
        singlesAndDoubles: 0,
        wicketsLost: 0,
      },
      death: {
        label: format === 'ODI' ? 'Death Overs (Overs 41+)' : format === 'Test' ? 'Late Overs (Configured 61+)' : 'Death Overs',
        overRangeLabel: format === 'ODI' ? '41+' : format === 'Test' ? '61+ (configured)' : '16+ (T20) / 41+ (ODI)',
        isConfiguredRange: format?.toUpperCase() === 'TEST',
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        dotBalls: 0,
        singlesAndDoubles: 0,
        wicketsLost: 0,
      },
    };

    for (const d of deliveries) {
      const def = classifyPhase(d.match.format, d.overNumber);
      const b = buckets[def.bucket];
      if (format) {
        b.label = def.label;
        b.overRangeLabel = def.overRangeLabel;
        b.isConfiguredRange = def.isConfiguredRange;
      }
      b.runs += d.runsBatter;
      if (d.wideRuns === 0) {
        b.ballsFaced += 1;
        if (d.runsBatter === 0) b.dotBalls += 1;
        if (d.runsBatter === 1 || d.runsBatter === 2) b.singlesAndDoubles += 1;
      }
      if (d.runsBatter === 4) b.fours += 1;
      if (d.runsBatter === 6) b.sixes += 1;
      if (
        d.isWicket &&
        d.playerOutId === d.batterId &&
        !['retired hurt', 'retired not out'].includes((d.wicketKind || '').toLowerCase())
      ) {
        b.wicketsLost += 1;
      }
    }

    const phases = (['powerplay', 'middle', 'death'] as const).map((key) => {
      const b = buckets[key];
      return {
        phase: key,
        label: b.label,
        overRangeLabel: b.overRangeLabel,
        isConfiguredRange: b.isConfiguredRange,
        runs: b.runs,
        ballsFaced: b.ballsFaced,
        strikeRate: computeBattingStrikeRate(b.runs, b.ballsFaced),
        avgRunsPerOver: b.ballsFaced > 0 ? Number(((b.runs / b.ballsFaced) * 6).toFixed(2)) : null,
        boundaries: b.fours + b.sixes,
        fours: b.fours,
        sixes: b.sixes,
        dotBalls: b.dotBalls,
        dotBallPct: computePercentage(b.dotBalls, b.ballsFaced),
        singlesAndDoubles: b.singlesAndDoubles,
        wicketsLost: b.wicketsLost,
      };
    });

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      note:
        format?.toUpperCase() === 'TEST'
          ? 'Test over ranges (1-20, 21-60, 61+) are configured analytical ranges, not official Test sessions.'
          : 'Phases are classified using format-specific over rules (T20: 1-6 / 7-15 / 16+, ODI: 1-10 / 11-40 / 41+).',
      phases,
    };
  }

  async getBatterOpponents(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      Array<{
        opponentId: number;
        opponentName: string;
        matches: bigint;
        innings: bigint;
        dismissals: bigint;
        runs: bigint;
        ballsFaced: bigint;
        fours: bigint;
        sixes: bigint;
        hundreds: bigint;
        fifties: bigint;
        highestScore: number;
        highestIsOut: boolean;
      }>
    >(Prisma.sql`
      SELECT
        opp.id AS "opponentId",
        opp.name AS "opponentName",
        COUNT(DISTINCT bc.match_id) AS "matches",
        COUNT(DISTINCT bc.innings_id) AS "innings",
        COUNT(*) FILTER (WHERE bc.is_out = true) AS "dismissals",
        SUM(bc.runs) AS "runs",
        SUM(bc.balls_faced) AS "ballsFaced",
        SUM(bc.fours) AS "fours",
        SUM(bc.sixes) AS "sixes",
        COUNT(*) FILTER (WHERE bc.runs >= 100) AS "hundreds",
        COUNT(*) FILTER (WHERE bc.runs >= 50 AND bc.runs < 100) AS "fifties",
        (ARRAY_AGG(bc.runs ORDER BY bc.runs DESC, bc.is_out ASC))[1] AS "highestScore",
        (ARRAY_AGG(bc.is_out ORDER BY bc.runs DESC, bc.is_out ASC))[1] AS "highestIsOut"
      FROM batting_scorecards bc
      JOIN matches m ON m.id = bc.match_id
      JOIN match_innings mi ON mi.id = bc.innings_id
      JOIN teams opp ON opp.id = mi.bowling_team_id
      WHERE bc.player_id = ${playerId} ${formatSql}
      GROUP BY opp.id, opp.name
      ORDER BY "runs" DESC
    `);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      opponents: rows.map((r) => {
        const runs = Number(r.runs);
        const balls = Number(r.ballsFaced);
        const dismissals = Number(r.dismissals);
        return {
          opponentId: r.opponentId,
          opponentName: r.opponentName,
          matches: Number(r.matches),
          innings: Number(r.innings),
          runs,
          ballsFaced: balls,
          average: computeBattingAverage(runs, dismissals),
          strikeRate: computeBattingStrikeRate(runs, balls),
          highestScore: formatHighestScore(r.highestScore, r.highestIsOut),
          hundreds: Number(r.hundreds),
          fifties: Number(r.fifties),
          fours: Number(r.fours),
          sixes: Number(r.sixes),
        };
      }),
    };
  }

  async getBatterVenues(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      Array<{
        venueId: number;
        venueName: string;
        city: string | null;
        matches: bigint;
        innings: bigint;
        dismissals: bigint;
        runs: bigint;
        ballsFaced: bigint;
        highestScore: number;
        highestIsOut: boolean;
      }>
    >(Prisma.sql`
      SELECT
        v.id AS "venueId",
        v.name AS "venueName",
        v.city,
        COUNT(DISTINCT bc.match_id) AS "matches",
        COUNT(DISTINCT bc.innings_id) AS "innings",
        COUNT(*) FILTER (WHERE bc.is_out = true) AS "dismissals",
        SUM(bc.runs) AS "runs",
        SUM(bc.balls_faced) AS "ballsFaced",
        (ARRAY_AGG(bc.runs ORDER BY bc.runs DESC, bc.is_out ASC))[1] AS "highestScore",
        (ARRAY_AGG(bc.is_out ORDER BY bc.runs DESC, bc.is_out ASC))[1] AS "highestIsOut"
      FROM batting_scorecards bc
      JOIN matches m ON m.id = bc.match_id
      JOIN venues v ON v.id = m.venue_id
      WHERE bc.player_id = ${playerId} ${formatSql}
      GROUP BY v.id, v.name, v.city
      ORDER BY "runs" DESC
    `);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      venues: rows.map((r) => {
        const runs = Number(r.runs);
        const balls = Number(r.ballsFaced);
        const dismissals = Number(r.dismissals);
        return {
          venueId: r.venueId,
          venueName: r.venueName,
          city: r.city,
          matches: Number(r.matches),
          innings: Number(r.innings),
          runs,
          ballsFaced: balls,
          average: computeBattingAverage(runs, dismissals),
          strikeRate: computeBattingStrikeRate(runs, balls),
          highestScore: formatHighestScore(r.highestScore, r.highestIsOut),
        };
      }),
    };
  }

  async getBatterRecentForm(playerId: number, format?: string, limit = 10) {
    const res = await this.getBatterMatches(playerId, format, 1, limit);
    const items = res.data;
    const runs = items.reduce((s, i) => s + i.runs, 0);
    const balls = items.reduce((s, i) => s + i.ballsFaced, 0);
    const dismissals = items.filter((i) => i.isOut).length;
    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      sampleSize: items.length,
      summary: {
        runs,
        ballsFaced: balls,
        average: computeBattingAverage(runs, dismissals),
        strikeRate: computeBattingStrikeRate(runs, balls),
      },
      recentInnings: items,
    };
  }

  async compareBatters(playerIds: number[], format?: string) {
    const uniqueIds = Array.from(new Set(playerIds.filter((id) => id > 0))).slice(0, 6);
    if (uniqueIds.length < 2) {
      throw new BadRequestException('Provide at least 2 valid playerIds to compare');
    }

    const batters = await Promise.all(
      uniqueIds.map(async (id) => {
        const [player, stats, formats, phases, opponents, venues, recent] = await Promise.all([
          this.ensurePlayer(id),
          this.getBatterStatistics(id, format),
          this.getBatterFormatAnalysis(id),
          this.getBatterPhaseAnalysis(id, format),
          this.getBatterOpponents(id, format),
          this.getBatterVenues(id, format),
          this.getBatterRecentForm(id, format, 5),
        ]);
        return {
          player,
          basic: stats.basic,
          advanced: stats.advanced,
          milestones: stats.milestones,
          byFormat: formats.byFormat,
          phases: phases.phases,
          topOpponents: opponents.opponents.slice(0, 5),
          topVenues: venues.venues.slice(0, 5),
          recentForm: recent.recentInnings,
        };
      }),
    );

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      batters,
    };
  }
}
