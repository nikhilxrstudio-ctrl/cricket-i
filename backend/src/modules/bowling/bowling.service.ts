import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  classifyPhase,
  computeAverage,
  computeEconomy,
  computePercentage,
  computeStdDev,
  computeStrikeRate,
  formatBowlingFigures,
  formatOversNumber,
  formatOversString,
  isCreditedBowlerWicket,
  NON_BOWLER_WICKET_SQL_LIST,
} from './bowling.utils';
import { QueryBowlingDto } from './dto/query-bowling.dto';

const DATASET_SCOPE = 'Imported Cricsheet historical dataset (completed matches in PostgreSQL)';

@Injectable()
export class BowlingService {
  constructor(private readonly prisma: PrismaService) {}

  private buildMatchWhereSql(query: QueryBowlingDto): Prisma.Sql {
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
      clauses.push(Prisma.sql`mi.bowling_team_id = ${query.teamId}`);
    }
    if (query.opponentId) {
      clauses.push(Prisma.sql`mi.batting_team_id = ${query.opponentId}`);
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
    const minEconBalls = format?.toUpperCase() === 'TEST' ? 120 : 60;

    const [summaryRows, topWickets, bestEconomy, bestFigures, powerplayBest, middleBest, deathBest] =
      await Promise.all([
        this.prisma.$queryRaw<
          Array<{
            totalBowlers: bigint;
            totalInnings: bigint;
            totalMatches: bigint;
            legalBalls: bigint;
            oversEquivalent: number;
            runsConceded: bigint;
            wickets: bigint;
            maidens: bigint;
          }>
        >(Prisma.sql`
          SELECT
            COUNT(DISTINCT bs.player_id) AS "totalBowlers",
            COUNT(DISTINCT bs.innings_id) AS "totalInnings",
            COUNT(DISTINCT bs.match_id) AS "totalMatches",
            COALESCE(SUM(bs.legal_balls), 0) AS "legalBalls",
            COALESCE(SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)), 0) AS "oversEquivalent",
            COALESCE(SUM(bs.runs_conceded), 0) AS "runsConceded",
            COALESCE(SUM(bs.wickets), 0) AS "wickets",
            COALESCE(SUM(bs.maidens), 0) AS "maidens"
          FROM bowling_scorecards bs
          JOIN matches m ON m.id = bs.match_id
          WHERE 1=1 ${formatSql}
        `),
        this.getRankingsList({ format, metric: 'wickets', minLegalBalls: 12, limit: 10 }),
        this.getRankingsList({ format, metric: 'economy', minLegalBalls: minEconBalls, limit: 10 }),
        this.prisma.$queryRaw<
          Array<{
            playerId: number;
            playerName: string;
            imageUrl: string | null;
            matchId: number;
            matchDate: Date;
            format: string;
            opponentName: string;
            overs: number;
            maidens: number;
            runsConceded: number;
            wickets: number;
            economy: number;
          }>
        >(Prisma.sql`
          SELECT
            p.id AS "playerId",
            COALESCE(p.full_name, p.name) AS "playerName",
            p.image_url AS "imageUrl",
            m.id AS "matchId",
            m.match_date AS "matchDate",
            m.format,
            opp.name AS "opponentName",
            bs.overs,
            bs.maidens,
            bs.runs_conceded AS "runsConceded",
            bs.wickets,
            bs.economy
          FROM bowling_scorecards bs
          JOIN players p ON p.id = bs.player_id
          JOIN matches m ON m.id = bs.match_id
          JOIN match_innings mi ON mi.id = bs.innings_id
          JOIN teams opp ON opp.id = mi.batting_team_id
          WHERE bs.wickets > 0 ${formatSql}
          ORDER BY bs.wickets DESC, bs.runs_conceded ASC, bs.overs ASC
          LIMIT 10
        `),
        this.getPhaseLeaderboard('powerplay', format, 30, 5),
        this.getPhaseLeaderboard('middle', format, 30, 5),
        this.getPhaseLeaderboard('death', format, 24, 5),
      ]);

    const s = summaryRows[0];
    const legalBalls = Number(s?.legalBalls || 0);
    const runsConceded = Number(s?.runsConceded || 0);
    const oversEquiv = Number(s?.oversEquivalent || 0);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      summary: {
        totalBowlers: Number(s?.totalBowlers || 0),
        totalInnings: Number(s?.totalInnings || 0),
        totalMatches: Number(s?.totalMatches || 0),
        legalBalls,
        totalOvers: Number(oversEquiv.toFixed(1)),
        oversDisplay: formatOversString(legalBalls, 6),
        runsConceded,
        totalWickets: Number(s?.wickets || 0),
        totalMaidens: Number(s?.maidens || 0),
        averageEconomy: oversEquiv > 0 ? Number((runsConceded / oversEquiv).toFixed(2)) : null,
      },
      topWicketTakers: topWickets.items,
      bestEconomy: bestEconomy.items,
      bestEconomyQualification: bestEconomy.qualification,
      bestBowlingFigures: bestFigures.map((b) => ({
        ...b,
        matchDate: b.matchDate.toISOString().slice(0, 10),
        figures: formatBowlingFigures(b.overs, b.maidens, b.runsConceded, b.wickets),
      })),
      bestPhasePerformers: {
        powerplay: powerplayBest,
        middle: middleBest,
        death: deathBest,
      },
    };
  }

  async getLeaderboard(query: QueryBowlingDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const offset = (page - 1) * limit;
    const minBalls = query.minBalls ?? 0;
    const minInnings = query.minInnings ?? 0;

    // When phase filter is active, aggregate directly from match_deliveries
    if (query.phase) {
      return this.getPhaseFilteredLeaderboard(query, page, limit, offset);
    }

    const whereSql = this.buildMatchWhereSql(query);
    const sortColumnMap: Record<string, string> = {
      wickets: '"wickets"',
      economy: '"economy"',
      average: '"average"',
      strikeRate: '"strikeRate"',
      maidens: '"maidens"',
      overs: '"legalBalls"',
      dotBallPct: '"dotBallPct"',
      runsConceded: '"runsConceded"',
      innings: '"innings"',
    };
    const sortCol = sortColumnMap[query.sortBy || 'wickets'] || '"wickets"';
    const defaultDir = ['economy', 'average', 'strikeRate'].includes(query.sortBy || '') ? 'ASC' : 'DESC';
    const sortDir = (query.sortOrder?.toUpperCase() as 'ASC' | 'DESC') || defaultDir;
    const nullsClause = sortDir === 'ASC' ? 'NULLS LAST' : 'NULLS LAST';

    const rows = await this.prisma.$queryRaw<
      Array<{
        playerId: number;
        playerName: string;
        imageUrl: string | null;
        country: string | null;
        bowlingStyle: string | null;
        matches: bigint;
        innings: bigint;
        legalBalls: bigint;
        oversEquivalent: number;
        maidens: bigint;
        runsConceded: bigint;
        wickets: bigint;
        wides: bigint;
        noballs: bigint;
        dotBalls: bigint;
        fourWickets: bigint;
        fiveWickets: bigint;
        bestWickets: number;
        bestRuns: number;
        economy: number | null;
        average: number | null;
        strikeRate: number | null;
        dotBallPct: number | null;
        totalCount: bigint;
      }>
    >(Prisma.sql`
      WITH agg AS (
        SELECT
          p.id AS "playerId",
          COALESCE(p.full_name, p.name) AS "playerName",
          p.image_url AS "imageUrl",
          p.country,
          p.bowling_style AS "bowlingStyle",
          COUNT(DISTINCT bs.match_id) AS "matches",
          COUNT(DISTINCT bs.innings_id) AS "innings",
          SUM(bs.legal_balls) AS "legalBalls",
          SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)) AS "oversEquivalent",
          SUM(bs.maidens) AS "maidens",
          SUM(bs.runs_conceded) AS "runsConceded",
          SUM(bs.wickets) AS "wickets",
          SUM(bs.wides) AS "wides",
          SUM(bs.noballs) AS "noballs",
          SUM(bs.dot_balls) AS "dotBalls",
          COUNT(*) FILTER (WHERE bs.wickets = 4) AS "fourWickets",
          COUNT(*) FILTER (WHERE bs.wickets >= 5) AS "fiveWickets",
          (ARRAY_AGG(bs.wickets ORDER BY bs.wickets DESC, bs.runs_conceded ASC))[1] AS "bestWickets",
          (ARRAY_AGG(bs.runs_conceded ORDER BY bs.wickets DESC, bs.runs_conceded ASC))[1] AS "bestRuns"
        FROM bowling_scorecards bs
        JOIN players p ON p.id = bs.player_id
        JOIN matches m ON m.id = bs.match_id
        JOIN match_innings mi ON mi.id = bs.innings_id
        WHERE 1=1 ${whereSql}
        GROUP BY p.id, p.name, p.full_name, p.image_url, p.country, p.bowling_style
        HAVING SUM(bs.legal_balls) >= ${minBalls} AND COUNT(DISTINCT bs.innings_id) >= ${minInnings}
      ),
      scored AS (
        SELECT
          *,
          CASE WHEN "oversEquivalent" > 0 THEN ROUND(("runsConceded"::numeric / "oversEquivalent"::numeric), 2)::float ELSE NULL END AS "economy",
          CASE WHEN "wickets" > 0 THEN ROUND(("runsConceded"::numeric / "wickets"::numeric), 2)::float ELSE NULL END AS "average",
          CASE WHEN "wickets" > 0 THEN ROUND(("legalBalls"::numeric / "wickets"::numeric), 2)::float ELSE NULL END AS "strikeRate",
          CASE WHEN "legalBalls" > 0 THEN ROUND((("dotBalls"::numeric * 100.0) / "legalBalls"::numeric), 2)::float ELSE NULL END AS "dotBallPct"
        FROM agg
      )
      SELECT *, COUNT(*) OVER() AS "totalCount"
      FROM scored
      ORDER BY ${Prisma.raw(`${sortCol} ${sortDir} ${nullsClause}`)}, "wickets" DESC, "legalBalls" DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
    const data = rows.map((r) => {
      const legalBalls = Number(r.legalBalls);
      return {
        playerId: r.playerId,
        playerName: r.playerName,
        imageUrl: r.imageUrl,
        country: r.country,
        bowlingStyle: r.bowlingStyle,
        matches: Number(r.matches),
        innings: Number(r.innings),
        legalBalls,
        overs: formatOversString(legalBalls, 6),
        oversEquivalent: Number(Number(r.oversEquivalent).toFixed(2)),
        maidens: Number(r.maidens),
        runsConceded: Number(r.runsConceded),
        wickets: Number(r.wickets),
        wides: Number(r.wides),
        noballs: Number(r.noballs),
        dotBalls: Number(r.dotBalls),
        fourWicketHauls: Number(r.fourWickets),
        fiveWicketHauls: Number(r.fiveWickets),
        bestBowling: `${r.bestWickets}/${r.bestRuns}`,
        economy: r.economy,
        average: r.average,
        strikeRate: r.strikeRate,
        dotBallPct: r.dotBallPct,
      };
    });

    return {
      datasetScope: DATASET_SCOPE,
      data,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  private async getPhaseFilteredLeaderboard(query: QueryBowlingDto, page: number, limit: number, offset: number) {
    const whereSql = this.buildMatchWhereSql(query);
    const phaseSql = this.buildPhaseSql(query.phase);
    const minBalls = query.minBalls ?? 12;
    const minInnings = query.minInnings ?? 0;

    const rows = await this.prisma.$queryRaw<
      Array<{
        playerId: number;
        playerName: string;
        imageUrl: string | null;
        country: string | null;
        bowlingStyle: string | null;
        matches: bigint;
        innings: bigint;
        legalBalls: bigint;
        oversEquivalent: number;
        runsConceded: bigint;
        wickets: bigint;
        wides: bigint;
        noballs: bigint;
        dotBalls: bigint;
        totalCount: bigint;
      }>
    >(Prisma.sql`
      WITH agg AS (
        SELECT
          p.id AS "playerId",
          COALESCE(p.full_name, p.name) AS "playerName",
          p.image_url AS "imageUrl",
          p.country,
          p.bowling_style AS "bowlingStyle",
          COUNT(DISTINCT d.match_id) AS "matches",
          COUNT(DISTINCT d.innings_id) AS "innings",
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) AS "legalBalls",
          SUM(CASE WHEN d.is_legal_delivery THEN 1.0 / NULLIF(m.balls_per_over, 0) ELSE 0 END) AS "oversEquivalent",
          SUM(d.runs_batter + d.wide_runs + d.noball_runs) AS "runsConceded",
          SUM(CASE WHEN d.is_wicket AND d.player_out_id IS NOT NULL AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN (${Prisma.join(NON_BOWLER_WICKET_SQL_LIST)}) THEN 1 ELSE 0 END) AS "wickets",
          SUM(CASE WHEN d.wide_runs > 0 THEN 1 ELSE 0 END) AS "wides",
          SUM(CASE WHEN d.noball_runs > 0 THEN 1 ELSE 0 END) AS "noballs",
          SUM(CASE WHEN d.is_legal_delivery AND d.runs_total = 0 THEN 1 ELSE 0 END) AS "dotBalls"
        FROM match_deliveries d
        JOIN players p ON p.id = d.bowler_id
        JOIN matches m ON m.id = d.match_id
        JOIN match_innings mi ON mi.id = d.innings_id
        WHERE 1=1 ${whereSql} ${phaseSql}
        GROUP BY p.id, p.name, p.full_name, p.image_url, p.country, p.bowling_style
        HAVING SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) >= ${minBalls}
          AND COUNT(DISTINCT d.innings_id) >= ${minInnings}
      )
      SELECT *, COUNT(*) OVER() AS "totalCount"
      FROM agg
      ORDER BY "wickets" DESC, ("runsConceded"::float / NULLIF("oversEquivalent", 0)) ASC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
    const data = rows.map((r) => {
      const legalBalls = Number(r.legalBalls);
      const runsConceded = Number(r.runsConceded);
      const wickets = Number(r.wickets);
      const dotBalls = Number(r.dotBalls);
      const oversEquiv = Number(r.oversEquivalent);
      return {
        playerId: r.playerId,
        playerName: r.playerName,
        imageUrl: r.imageUrl,
        country: r.country,
        bowlingStyle: r.bowlingStyle,
        matches: Number(r.matches),
        innings: Number(r.innings),
        legalBalls,
        overs: formatOversString(legalBalls, 6),
        oversEquivalent: Number(oversEquiv.toFixed(2)),
        maidens: 0,
        runsConceded,
        wickets,
        wides: Number(r.wides),
        noballs: Number(r.noballs),
        dotBalls,
        fourWicketHauls: 0,
        fiveWicketHauls: 0,
        bestBowling: null,
        economy: oversEquiv > 0 ? Number((runsConceded / oversEquiv).toFixed(2)) : null,
        average: computeAverage(runsConceded, wickets),
        strikeRate: computeStrikeRate(legalBalls, wickets),
        dotBallPct: computePercentage(dotBalls, legalBalls),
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
    minLegalBalls?: number;
    minInnings?: number;
    limit?: number;
  }) {
    const metric = opts.metric || 'wickets';
    const minLegalBalls = opts.minLegalBalls ?? (metric === 'wickets' ? 12 : 60);
    const minInnings = opts.minInnings ?? (metric === 'wickets' ? 1 : 3);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 15));
    const res = await this.getLeaderboard({
      format: opts.format,
      minBalls: minLegalBalls,
      minInnings,
      sortBy: metric,
      sortOrder: ['economy', 'average', 'strikeRate'].includes(metric) ? 'asc' : 'desc',
      page: 1,
      limit,
    });
    return {
      metric,
      format: opts.format || 'ALL',
      qualification: { minLegalBalls, minInnings },
      items: res.data,
    };
  }

  private async getPhaseLeaderboard(phase: 'powerplay' | 'middle' | 'death', format?: string, minBalls = 30, limit = 10) {
    const res = await this.getLeaderboard({
      format,
      phase,
      minBalls,
      minInnings: 2,
      page: 1,
      limit,
    });
    return {
      phase,
      qualification: { minLegalBalls: minBalls, minInnings: 2 },
      items: [...res.data].sort((a, b) => (a.economy ?? 999) - (b.economy ?? 999) || b.wickets - a.wickets),
    };
  }

  async getAllRankings(format?: string, minLegalBalls?: number, limit = 10) {
    const baseMinBalls = minLegalBalls ?? (format?.toUpperCase() === 'TEST' ? 120 : 60);
    const phaseMinBalls = format?.toUpperCase() === 'TEST' ? 60 : 30;
    const [
      mostWickets,
      bestEconomy,
      bestAverage,
      bestStrikeRate,
      mostMaidens,
      mostFiveWickets,
      bestPowerplay,
      bestMiddle,
      bestDeath,
    ] = await Promise.all([
      this.getRankingsList({ format, metric: 'wickets', minLegalBalls: 12, minInnings: 1, limit }),
      this.getRankingsList({ format, metric: 'economy', minLegalBalls: baseMinBalls, minInnings: 3, limit }),
      this.getRankingsList({ format, metric: 'average', minLegalBalls: baseMinBalls, minInnings: 3, limit }),
      this.getRankingsList({ format, metric: 'strikeRate', minLegalBalls: baseMinBalls, minInnings: 3, limit }),
      this.getRankingsList({ format, metric: 'maidens', minLegalBalls: 24, minInnings: 1, limit }),
      this.getLeaderboard({ format, minBalls: 24, minInnings: 1, sortBy: 'wickets', sortOrder: 'desc', page: 1, limit: 50 }),
      this.getPhaseLeaderboard('powerplay', format, phaseMinBalls, limit),
      this.getPhaseLeaderboard('middle', format, phaseMinBalls, limit),
      this.getPhaseLeaderboard('death', format, Math.max(18, phaseMinBalls - 6), limit),
    ]);

    const fiveWicketLeaders = [...mostFiveWickets.data]
      .filter((d) => d.fiveWicketHauls > 0)
      .sort((a, b) => b.fiveWicketHauls - a.fiveWicketHauls || b.fourWicketHauls - a.fourWicketHauls || b.wickets - a.wickets)
      .slice(0, limit);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      categories: {
        mostWickets,
        bestEconomy,
        bestAverage,
        bestStrikeRate,
        mostMaidens,
        mostFiveWickets: {
          metric: 'fiveWicketHauls',
          format: format || 'ALL',
          qualification: { minLegalBalls: 24, minInnings: 1 },
          items: fiveWicketLeaders,
        },
        bestPowerplay,
        bestMiddle,
        bestDeath,
      },
    };
  }

  async getBowlerProfile(playerId: number, format?: string) {
    const player = await this.ensurePlayer(playerId);
    const [stats, formatsData, recentMatches] = await Promise.all([
      this.getBowlerStatistics(playerId, format),
      this.getBowlerFormatsAndSeasons(playerId),
      this.getBowlerMatches(playerId, format, 1, 10),
    ]);

    return {
      datasetScope: DATASET_SCOPE,
      player,
      imageAvailable: Boolean(player.imageUrl),
      careerSummary: stats.basic,
      advancedSummary: stats.advanced,
      byFormat: formatsData.byFormat,
      bySeason: formatsData.bySeason,
      byCompetition: formatsData.byCompetition,
      recentMatches: recentMatches.data,
    };
  }

  async getBowlerStatistics(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const formatWhere = format ? { match: { format: { equals: format, mode: 'insensitive' as const } } } : {};

    const [cards, deliveries] = await Promise.all([
      this.prisma.bowlingScorecard.findMany({
        where: { playerId, ...formatWhere },
        include: {
          match: { select: { id: true, matchDate: true, format: true, ballsPerOver: true } },
        },
        orderBy: { match: { matchDate: 'desc' } },
      }),
      this.prisma.matchDelivery.findMany({
        where: { bowlerId: playerId, ...formatWhere },
        select: {
          matchId: true,
          inningsId: true,
          overNumber: true,
          deliveryNumber: true,
          isLegalDelivery: true,
          runsBatter: true,
          runsExtras: true,
          runsTotal: true,
          wideRuns: true,
          noballRuns: true,
          byeRuns: true,
          legbyeRuns: true,
          isWicket: true,
          wicketKind: true,
          playerOutId: true,
          match: { select: { ballsPerOver: true, format: true } },
        },
        orderBy: [{ matchId: 'asc' }, { inningsId: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      }),
    ]);

    const matchesSet = new Set(cards.map((c) => c.matchId));
    const inningsCount = cards.length;
    const legalBalls = cards.reduce((s, c) => s + c.legalBalls, 0);
    const runsConceded = cards.reduce((s, c) => s + c.runsConceded, 0);
    const wickets = cards.reduce((s, c) => s + c.wickets, 0);
    const maidens = cards.reduce((s, c) => s + c.maidens, 0);
    const wides = cards.reduce((s, c) => s + c.wides, 0);
    const noballs = cards.reduce((s, c) => s + c.noballs, 0);
    const dotBalls = cards.reduce((s, c) => s + c.dotBalls, 0);
    const fourWicketHauls = cards.filter((c) => c.wickets >= 4).length;
    const fiveWicketHauls = cards.filter((c) => c.wickets >= 5).length;

    const oversEquiv = cards.reduce((s, c) => s + c.legalBalls / (c.match.ballsPerOver || 6), 0);
    const primaryBpo = cards.length > 0 && cards.every((c) => c.match.ballsPerOver === cards[0].match.ballsPerOver)
      ? cards[0].match.ballsPerOver
      : 6;
    const oversDisplay = formatOversString(legalBalls, primaryBpo);

    let bestBowling: string | null = null;
    let bestFiguresFull: string | null = null;
    if (cards.length > 0) {
      const sorted = [...cards].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
      bestBowling = `${sorted[0].wickets}/${sorted[0].runsConceded}`;
      bestFiguresFull = formatBowlingFigures(sorted[0].overs, sorted[0].maidens, sorted[0].runsConceded, sorted[0].wickets);
    }

    // Advanced delivery-level breakdowns
    let singles = 0;
    let twos = 0;
    let threes = 0;
    let foursConceded = 0;
    let sixesConceded = 0;
    let bowlerExtras = 0;
    let wideDeliveries = 0;
    let noballDeliveries = 0;

    // Over-level aggregation & consecutive wickets
    const overMap = new Map<string, { runs: number; wickets: number; legalBalls: number; bpo: number }>();
    let consecutiveWicketEvents = 0;
    let prevWasBowlerWicket = false;
    let prevInningsId = -1;

    for (const d of deliveries) {
      if (d.wideRuns === 0 && d.noballRuns === 0) {
        if (d.runsBatter === 1) singles += 1;
        else if (d.runsBatter === 2) twos += 1;
        else if (d.runsBatter === 3) threes += 1;
      }
      if (d.runsBatter === 4) foursConceded += 1;
      if (d.runsBatter === 6) sixesConceded += 1;
      bowlerExtras += d.wideRuns + d.noballRuns;
      if (d.wideRuns > 0) wideDeliveries += 1;
      if (d.noballRuns > 0) noballDeliveries += 1;

      const credWicket = isCreditedBowlerWicket(d.isWicket, d.wicketKind, d.playerOutId);
      if (d.inningsId !== prevInningsId) {
        prevWasBowlerWicket = false;
        prevInningsId = d.inningsId;
      }
      if (credWicket) {
        if (prevWasBowlerWicket) consecutiveWicketEvents += 1;
        prevWasBowlerWicket = true;
      } else if (d.isLegalDelivery) {
        prevWasBowlerWicket = false;
      }

      const ovKey = `${d.inningsId}:${d.overNumber}`;
      const ov = overMap.get(ovKey) ?? { runs: 0, wickets: 0, legalBalls: 0, bpo: d.match.ballsPerOver || 6 };
      ov.runs += d.runsBatter + d.wideRuns + d.noballRuns;
      if (credWicket) ov.wickets += 1;
      if (d.isLegalDelivery) ov.legalBalls += 1;
      overMap.set(ovKey, ov);
    }

    const overList = Array.from(overMap.values());
    const completeOvers = overList.filter((o) => o.legalBalls >= o.bpo);
    const mostExpensiveOver = overList.length > 0 ? Math.max(...overList.map((o) => o.runs)) : null;
    const mostEconomicalOver = completeOvers.length > 0 ? Math.min(...completeOvers.map((o) => o.runs)) : null;
    const oversWithWickets = overList.filter((o) => o.wickets > 0).length;

    const boundaryRunsConceded = foursConceded * 4 + sixesConceded * 6;
    const boundaryCount = foursConceded + sixesConceded;
    const economyValues = cards.filter((c) => c.legalBalls > 0).map((c) => c.economy);
    const economyStdDev = computeStdDev(economyValues);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      basic: {
        matches: matchesSet.size,
        innings: inningsCount,
        overs: formatOversNumber(legalBalls, primaryBpo),
        oversDisplay,
        oversEquivalent: Number(oversEquiv.toFixed(2)),
        legalBalls,
        runsConceded,
        wickets,
        average: computeAverage(runsConceded, wickets),
        economy: oversEquiv > 0 ? Number((runsConceded / oversEquiv).toFixed(2)) : null,
        strikeRate: computeStrikeRate(legalBalls, wickets),
        maidens,
        bestBowling,
        bestFigures: bestFiguresFull,
        fourWicketHauls,
        fiveWicketHauls,
        dotBalls,
        dotBallPct: computePercentage(dotBalls, legalBalls),
        boundaryRunsConceded,
        wides: wideDeliveries,
        noballs: noballDeliveries,
        extrasConceded: bowlerExtras,
      },
      advanced: {
        dotBallPct: computePercentage(dotBalls, legalBalls),
        boundaryPctConceded: computePercentage(boundaryCount, legalBalls),
        singlesConceded: singles,
        twosAndThreesConceded: twos + threes,
        foursConceded,
        sixesConceded,
        runsConcededPerOver: oversEquiv > 0 ? Number((runsConceded / oversEquiv).toFixed(2)) : null,
        wicketsPerInnings: inningsCount > 0 ? Number((wickets / inningsCount).toFixed(2)) : null,
        wicketsPerMatch: matchesSet.size > 0 ? Number((wickets / matchesSet.size).toFixed(2)) : null,
        mostExpensiveOver,
        mostEconomicalOver,
        oversWithWickets,
        totalOversBowledCount: overList.length,
        consecutiveWicketEvents,
        extrasPerInnings: inningsCount > 0 ? Number((bowlerExtras / inningsCount).toFixed(2)) : null,
        economyConsistencyStdDev: economyStdDev,
      },
    };
  }

  async getBowlerMatches(playerId: number, format?: string, page = 1, limit = 25) {
    await this.ensurePlayer(playerId);
    const where: Prisma.BowlingScorecardWhereInput = {
      playerId,
      ...(format ? { match: { format: { equals: format, mode: 'insensitive' } } } : {}),
    };
    const skip = (page - 1) * limit;
    const [total, cards] = await Promise.all([
      this.prisma.bowlingScorecard.count({ where }),
      this.prisma.bowlingScorecard.findMany({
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
              ballsPerOver: true,
              competition: { select: { id: true, name: true } },
              season: { select: { id: true, label: true } },
              venue: { select: { id: true, name: true, city: true } },
            },
          },
          innings: {
            select: {
              id: true,
              inningsNumber: true,
              battingTeam: { select: { id: true, name: true } },
              bowlingTeam: { select: { id: true, name: true } },
            },
          },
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
        team: c.innings.bowlingTeam.name,
        opponent: c.innings.battingTeam.name,
        overs: c.overs,
        legalBalls: c.legalBalls,
        maidens: c.maidens,
        runsConceded: c.runsConceded,
        wickets: c.wickets,
        economy: c.economy,
        wides: c.wides,
        noballs: c.noballs,
        dotBalls: c.dotBalls,
        figures: formatBowlingFigures(c.overs, c.maidens, c.runsConceded, c.wickets),
      })),
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getBowlerInnings(playerId: number, format?: string, page = 1, limit = 25) {
    return this.getBowlerMatches(playerId, format, page, limit);
  }

  async getBowlerOvers(playerId: number, matchId?: number, inningsNumber?: number, limit = 50) {
    await this.ensurePlayer(playerId);
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: {
        bowlerId: playerId,
        ...(matchId ? { matchId } : {}),
        ...(inningsNumber !== undefined ? { inningsNumber } : {}),
      },
      include: {
        match: {
          select: {
            id: true,
            matchDate: true,
            format: true,
            ballsPerOver: true,
          },
        },
        innings: {
          select: {
            battingTeam: { select: { name: true } },
          },
        },
        batter: { select: { id: true, name: true } },
      },
      orderBy: [{ match: { matchDate: 'desc' } }, { inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      take: 2500,
    });

    const overGroups = new Map<
      string,
      {
        matchId: number;
        matchDate: string;
        format: string;
        opponent: string;
        inningsNumber: number;
        overNumber: number;
        ballsPerOver: number;
        legalBalls: number;
        runsConceded: number;
        wickets: number;
        wides: number;
        noballs: number;
        dotBalls: number;
        fours: number;
        sixes: number;
        deliveries: Array<{
          deliveryNumber: number;
          batter: string;
          runsBatter: number;
          runsExtras: number;
          wideRuns: number;
          noballRuns: number;
          isLegal: boolean;
          isWicket: boolean;
          wicketKind: string | null;
        }>;
      }
    >();

    for (const d of deliveries) {
      const key = `${d.matchId}:${d.inningsNumber}:${d.overNumber}`;
      const grp = overGroups.get(key) ?? {
        matchId: d.matchId,
        matchDate: d.match.matchDate.toISOString().slice(0, 10),
        format: d.match.format,
        opponent: d.innings.battingTeam.name,
        inningsNumber: d.inningsNumber,
        overNumber: d.overNumber + 1,
        ballsPerOver: d.match.ballsPerOver || 6,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noballs: 0,
        dotBalls: 0,
        fours: 0,
        sixes: 0,
        deliveries: [],
      };
      const bowlerRuns = d.runsBatter + d.wideRuns + d.noballRuns;
      const credWicket = isCreditedBowlerWicket(d.isWicket, d.wicketKind, d.playerOutId);
      grp.runsConceded += bowlerRuns;
      if (d.isLegalDelivery) {
        grp.legalBalls += 1;
        if (d.runsTotal === 0) grp.dotBalls += 1;
      }
      if (credWicket) grp.wickets += 1;
      if (d.wideRuns > 0) grp.wides += 1;
      if (d.noballRuns > 0) grp.noballs += 1;
      if (d.runsBatter === 4) grp.fours += 1;
      if (d.runsBatter === 6) grp.sixes += 1;
      grp.deliveries.push({
        deliveryNumber: d.deliveryNumber,
        batter: d.batter.name,
        runsBatter: d.runsBatter,
        runsExtras: d.runsExtras,
        wideRuns: d.wideRuns,
        noballRuns: d.noballRuns,
        isLegal: d.isLegalDelivery,
        isWicket: credWicket,
        wicketKind: d.wicketKind,
      });
      overGroups.set(key, grp);
    }

    const overs = Array.from(overGroups.values()).slice(0, limit);
    return {
      datasetScope: DATASET_SCOPE,
      totalOversReturned: overs.length,
      overs: overs.map((o) => ({
        ...o,
        isMaiden: o.runsConceded === 0 && o.legalBalls >= o.ballsPerOver,
      })),
    };
  }

  async getBowlerPhaseAnalysis(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: {
        bowlerId: playerId,
        ...(format ? { match: { format: { equals: format, mode: 'insensitive' } } } : {}),
      },
      select: {
        overNumber: true,
        isLegalDelivery: true,
        runsBatter: true,
        runsTotal: true,
        wideRuns: true,
        noballRuns: true,
        isWicket: true,
        wicketKind: true,
        playerOutId: true,
        match: { select: { format: true, ballsPerOver: true } },
      },
    });

    const buckets: Record<
      'powerplay' | 'middle' | 'death',
      {
        label: string;
        overRangeLabel: string;
        isConfiguredRange: boolean;
        legalBalls: number;
        oversEquiv: number;
        runsConceded: number;
        wickets: number;
        dotBalls: number;
        fours: number;
        sixes: number;
        extras: number;
      }
    > = {
      powerplay: {
        label: format === 'ODI' ? 'Powerplay (Overs 1-10)' : format === 'Test' ? 'Early Overs (Configured 1-20)' : 'Powerplay',
        overRangeLabel: format === 'ODI' ? '1-10' : format === 'Test' ? '1-20 (configured)' : '1-6 (T20) / 1-10 (ODI)',
        isConfiguredRange: format?.toUpperCase() === 'TEST',
        legalBalls: 0,
        oversEquiv: 0,
        runsConceded: 0,
        wickets: 0,
        dotBalls: 0,
        fours: 0,
        sixes: 0,
        extras: 0,
      },
      middle: {
        label: format === 'ODI' ? 'Middle Overs (Overs 11-40)' : format === 'Test' ? 'Middle Overs (Configured 21-60)' : 'Middle Overs',
        overRangeLabel: format === 'ODI' ? '11-40' : format === 'Test' ? '21-60 (configured)' : '7-15 (T20) / 11-40 (ODI)',
        isConfiguredRange: format?.toUpperCase() === 'TEST',
        legalBalls: 0,
        oversEquiv: 0,
        runsConceded: 0,
        wickets: 0,
        dotBalls: 0,
        fours: 0,
        sixes: 0,
        extras: 0,
      },
      death: {
        label: format === 'ODI' ? 'Death Overs (Overs 41+)' : format === 'Test' ? 'Late Overs (Configured 61+)' : 'Death Overs',
        overRangeLabel: format === 'ODI' ? '41+' : format === 'Test' ? '61+ (configured)' : '16+ (T20) / 41+ (ODI)',
        isConfiguredRange: format?.toUpperCase() === 'TEST',
        legalBalls: 0,
        oversEquiv: 0,
        runsConceded: 0,
        wickets: 0,
        dotBalls: 0,
        fours: 0,
        sixes: 0,
        extras: 0,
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
      b.runsConceded += d.runsBatter + d.wideRuns + d.noballRuns;
      b.extras += d.wideRuns + d.noballRuns;
      if (d.isLegalDelivery) {
        b.legalBalls += 1;
        b.oversEquiv += 1 / (d.match.ballsPerOver || 6);
        if (d.runsTotal === 0) b.dotBalls += 1;
      }
      if (d.runsBatter === 4) b.fours += 1;
      if (d.runsBatter === 6) b.sixes += 1;
      if (isCreditedBowlerWicket(d.isWicket, d.wicketKind, d.playerOutId)) b.wickets += 1;
    }

    const phases = (['powerplay', 'middle', 'death'] as const).map((key) => {
      const b = buckets[key];
      return {
        phase: key,
        label: b.label,
        overRangeLabel: b.overRangeLabel,
        isConfiguredRange: b.isConfiguredRange,
        legalBalls: b.legalBalls,
        overs: formatOversString(b.legalBalls, 6),
        oversEquivalent: Number(b.oversEquiv.toFixed(2)),
        runsConceded: b.runsConceded,
        wickets: b.wickets,
        economy: b.oversEquiv > 0 ? Number((b.runsConceded / b.oversEquiv).toFixed(2)) : null,
        average: computeAverage(b.runsConceded, b.wickets),
        strikeRate: computeStrikeRate(b.legalBalls, b.wickets),
        dotBallPct: computePercentage(b.dotBalls, b.legalBalls),
        boundariesConceded: b.fours + b.sixes,
        foursConceded: b.fours,
        sixesConceded: b.sixes,
        extrasConceded: b.extras,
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

  async getBowlerOpponents(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      Array<{
        opponentId: number;
        opponentName: string;
        matches: bigint;
        innings: bigint;
        legalBalls: bigint;
        oversEquivalent: number;
        maidens: bigint;
        runsConceded: bigint;
        wickets: bigint;
        bestWickets: number;
        bestRuns: number;
      }>
    >(Prisma.sql`
      SELECT
        opp.id AS "opponentId",
        opp.name AS "opponentName",
        COUNT(DISTINCT bs.match_id) AS "matches",
        COUNT(DISTINCT bs.innings_id) AS "innings",
        SUM(bs.legal_balls) AS "legalBalls",
        SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)) AS "oversEquivalent",
        SUM(bs.maidens) AS "maidens",
        SUM(bs.runs_conceded) AS "runsConceded",
        SUM(bs.wickets) AS "wickets",
        (ARRAY_AGG(bs.wickets ORDER BY bs.wickets DESC, bs.runs_conceded ASC))[1] AS "bestWickets",
        (ARRAY_AGG(bs.runs_conceded ORDER BY bs.wickets DESC, bs.runs_conceded ASC))[1] AS "bestRuns"
      FROM bowling_scorecards bs
      JOIN matches m ON m.id = bs.match_id
      JOIN match_innings mi ON mi.id = bs.innings_id
      JOIN teams opp ON opp.id = mi.batting_team_id
      WHERE bs.player_id = ${playerId} ${formatSql}
      GROUP BY opp.id, opp.name
      ORDER BY "wickets" DESC, "runsConceded" ASC
    `);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      opponents: rows.map((r) => {
        const legalBalls = Number(r.legalBalls);
        const runs = Number(r.runsConceded);
        const wkts = Number(r.wickets);
        const oversEquiv = Number(r.oversEquivalent);
        return {
          opponentId: r.opponentId,
          opponentName: r.opponentName,
          matches: Number(r.matches),
          innings: Number(r.innings),
          legalBalls,
          overs: formatOversString(legalBalls, 6),
          maidens: Number(r.maidens),
          runsConceded: runs,
          wickets: wkts,
          economy: oversEquiv > 0 ? Number((runs / oversEquiv).toFixed(2)) : null,
          average: computeAverage(runs, wkts),
          strikeRate: computeStrikeRate(legalBalls, wkts),
          bestBowling: `${r.bestWickets}/${r.bestRuns}`,
        };
      }),
    };
  }

  async getBowlerVenues(playerId: number, format?: string) {
    await this.ensurePlayer(playerId);
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      Array<{
        venueId: number;
        venueName: string;
        city: string | null;
        country: string | null;
        matches: bigint;
        innings: bigint;
        legalBalls: bigint;
        oversEquivalent: number;
        runsConceded: bigint;
        wickets: bigint;
      }>
    >(Prisma.sql`
      SELECT
        v.id AS "venueId",
        v.name AS "venueName",
        v.city,
        v.country,
        COUNT(DISTINCT bs.match_id) AS "matches",
        COUNT(DISTINCT bs.innings_id) AS "innings",
        SUM(bs.legal_balls) AS "legalBalls",
        SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)) AS "oversEquivalent",
        SUM(bs.runs_conceded) AS "runsConceded",
        SUM(bs.wickets) AS "wickets"
      FROM bowling_scorecards bs
      JOIN matches m ON m.id = bs.match_id
      JOIN venues v ON v.id = m.venue_id
      WHERE bs.player_id = ${playerId} ${formatSql}
      GROUP BY v.id, v.name, v.city, v.country
      ORDER BY "wickets" DESC, "innings" DESC
    `);

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      venues: rows.map((r) => {
        const legalBalls = Number(r.legalBalls);
        const runs = Number(r.runsConceded);
        const wkts = Number(r.wickets);
        const inn = Number(r.innings);
        const oversEquiv = Number(r.oversEquivalent);
        return {
          venueId: r.venueId,
          venueName: r.venueName,
          city: r.city,
          country: r.country,
          matches: Number(r.matches),
          innings: inn,
          legalBalls,
          overs: formatOversString(legalBalls, 6),
          runsConceded: runs,
          wickets: wkts,
          economy: oversEquiv > 0 ? Number((runs / oversEquiv).toFixed(2)) : null,
          average: computeAverage(runs, wkts),
          strikeRate: computeStrikeRate(legalBalls, wkts),
          wicketsPerInnings: inn > 0 ? Number((wkts / inn).toFixed(2)) : null,
        };
      }),
    };
  }

  async getBowlerFormatsAndSeasons(playerId: number) {
    await this.ensurePlayer(playerId);
    const [formatRows, seasonRows, compRows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          format: string;
          matches: bigint;
          innings: bigint;
          legalBalls: bigint;
          oversEquivalent: number;
          maidens: bigint;
          runsConceded: bigint;
          wickets: bigint;
          bestWickets: number;
          bestRuns: number;
        }>
      >(Prisma.sql`
        SELECT
          m.format,
          COUNT(DISTINCT bs.match_id) AS "matches",
          COUNT(DISTINCT bs.innings_id) AS "innings",
          SUM(bs.legal_balls) AS "legalBalls",
          SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)) AS "oversEquivalent",
          SUM(bs.maidens) AS "maidens",
          SUM(bs.runs_conceded) AS "runsConceded",
          SUM(bs.wickets) AS "wickets",
          (ARRAY_AGG(bs.wickets ORDER BY bs.wickets DESC, bs.runs_conceded ASC))[1] AS "bestWickets",
          (ARRAY_AGG(bs.runs_conceded ORDER BY bs.wickets DESC, bs.runs_conceded ASC))[1] AS "bestRuns"
        FROM bowling_scorecards bs
        JOIN matches m ON m.id = bs.match_id
        WHERE bs.player_id = ${playerId}
        GROUP BY m.format
        ORDER BY "wickets" DESC
      `),
      this.prisma.$queryRaw<
        Array<{
          seasonLabel: string;
          matches: bigint;
          innings: bigint;
          legalBalls: bigint;
          oversEquivalent: number;
          runsConceded: bigint;
          wickets: bigint;
        }>
      >(Prisma.sql`
        SELECT
          COALESCE(s.label, 'Unspecified') AS "seasonLabel",
          COUNT(DISTINCT bs.match_id) AS "matches",
          COUNT(DISTINCT bs.innings_id) AS "innings",
          SUM(bs.legal_balls) AS "legalBalls",
          SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)) AS "oversEquivalent",
          SUM(bs.runs_conceded) AS "runsConceded",
          SUM(bs.wickets) AS "wickets"
        FROM bowling_scorecards bs
        JOIN matches m ON m.id = bs.match_id
        LEFT JOIN seasons s ON s.id = m.season_id
        WHERE bs.player_id = ${playerId}
        GROUP BY COALESCE(s.label, 'Unspecified')
        ORDER BY "seasonLabel" DESC
      `),
      this.prisma.$queryRaw<
        Array<{
          competitionId: number | null;
          competitionName: string;
          matches: bigint;
          innings: bigint;
          legalBalls: bigint;
          oversEquivalent: number;
          runsConceded: bigint;
          wickets: bigint;
        }>
      >(Prisma.sql`
        SELECT
          c.id AS "competitionId",
          COALESCE(c.name, 'Other') AS "competitionName",
          COUNT(DISTINCT bs.match_id) AS "matches",
          COUNT(DISTINCT bs.innings_id) AS "innings",
          SUM(bs.legal_balls) AS "legalBalls",
          SUM(bs.legal_balls::float / NULLIF(m.balls_per_over, 0)) AS "oversEquivalent",
          SUM(bs.runs_conceded) AS "runsConceded",
          SUM(bs.wickets) AS "wickets"
        FROM bowling_scorecards bs
        JOIN matches m ON m.id = bs.match_id
        LEFT JOIN competitions c ON c.id = m.competition_id
        WHERE bs.player_id = ${playerId}
        GROUP BY c.id, COALESCE(c.name, 'Other')
        ORDER BY "wickets" DESC
        LIMIT 20
      `),
    ]);

    const mapRow = (r: {
      matches: bigint;
      innings: bigint;
      legalBalls: bigint;
      oversEquivalent: number;
      runsConceded: bigint;
      wickets: bigint;
    }) => {
      const lb = Number(r.legalBalls);
      const runs = Number(r.runsConceded);
      const wkts = Number(r.wickets);
      const oe = Number(r.oversEquivalent);
      return {
        matches: Number(r.matches),
        innings: Number(r.innings),
        legalBalls: lb,
        overs: formatOversString(lb, 6),
        runsConceded: runs,
        wickets: wkts,
        economy: oe > 0 ? Number((runs / oe).toFixed(2)) : null,
        average: computeAverage(runs, wkts),
        strikeRate: computeStrikeRate(lb, wkts),
      };
    };

    return {
      datasetScope: DATASET_SCOPE,
      byFormat: formatRows.map((r) => ({
        format: r.format,
        maidens: Number(r.maidens),
        bestBowling: `${r.bestWickets}/${r.bestRuns}`,
        ...mapRow(r),
      })),
      bySeason: seasonRows.map((r) => ({
        season: r.seasonLabel,
        ...mapRow(r),
      })),
      byCompetition: compRows.map((r) => ({
        competitionId: r.competitionId,
        competitionName: r.competitionName,
        ...mapRow(r),
      })),
    };
  }

  async getBowlerMatchups(playerId: number, format?: string, batterId?: number, limit = 25) {
    await this.ensurePlayer(playerId);
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const batterSql = batterId ? Prisma.sql`AND d.batter_id = ${batterId}` : Prisma.empty;

    const rows = await this.prisma.$queryRaw<
      Array<{
        batterId: number;
        batterName: string;
        batterImageUrl: string | null;
        ballsFaced: bigint;
        runsScored: bigint;
        runsConceded: bigint;
        dismissals: bigint;
        dotBalls: bigint;
        fours: bigint;
        sixes: bigint;
      }>
    >(Prisma.sql`
      SELECT
        b.id AS "batterId",
        COALESCE(b.full_name, b.name) AS "batterName",
        b.image_url AS "batterImageUrl",
        SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END) AS "ballsFaced",
        SUM(d.runs_batter) AS "runsScored",
        SUM(d.runs_batter + d.wide_runs + d.noball_runs) AS "runsConceded",
        SUM(CASE WHEN d.is_wicket AND d.player_out_id = d.batter_id AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN (${Prisma.join(NON_BOWLER_WICKET_SQL_LIST)}) THEN 1 ELSE 0 END) AS "dismissals",
        SUM(CASE WHEN d.wide_runs = 0 AND d.runs_total = 0 THEN 1 ELSE 0 END) AS "dotBalls",
        SUM(CASE WHEN d.runs_batter = 4 THEN 1 ELSE 0 END) AS "fours",
        SUM(CASE WHEN d.runs_batter = 6 THEN 1 ELSE 0 END) AS "sixes"
      FROM match_deliveries d
      JOIN matches m ON m.id = d.match_id
      JOIN players b ON b.id = d.batter_id
      WHERE d.bowler_id = ${playerId} ${formatSql} ${batterSql}
      GROUP BY b.id, b.name, b.full_name, b.image_url
      ORDER BY "dismissals" DESC, "ballsFaced" DESC
      LIMIT ${limit}
    `);

    return {
      datasetScope: DATASET_SCOPE,
      bowlerId: playerId,
      format: format || 'ALL',
      matchups: rows.map((r) => {
        const balls = Number(r.ballsFaced);
        const runs = Number(r.runsScored);
        const dots = Number(r.dotBalls);
        return {
          batterId: r.batterId,
          batterName: r.batterName,
          batterImageUrl: r.batterImageUrl,
          deliveriesFaced: balls,
          runsConceded: Number(r.runsConceded),
          batterRuns: runs,
          dismissals: Number(r.dismissals),
          strikeRate: balls > 0 ? Number(((runs / balls) * 100).toFixed(2)) : null,
          dotBalls: dots,
          dotBallPct: computePercentage(dots, balls),
          fours: Number(r.fours),
          sixes: Number(r.sixes),
        };
      }),
    };
  }

  async compareBowlers(playerIds: number[], format?: string) {
    const uniqueIds = Array.from(new Set(playerIds.filter((id) => id > 0))).slice(0, 6);
    if (uniqueIds.length < 2) {
      throw new BadRequestException('Provide at least 2 valid playerIds to compare');
    }

    const comparisons = await Promise.all(
      uniqueIds.map(async (id) => {
        const [player, stats, phases, opponents, formats, recent] = await Promise.all([
          this.ensurePlayer(id),
          this.getBowlerStatistics(id, format),
          this.getBowlerPhaseAnalysis(id, format),
          this.getBowlerOpponents(id, format),
          this.getBowlerFormatsAndSeasons(id),
          this.getBowlerMatches(id, format, 1, 5),
        ]);
        return {
          player,
          basic: stats.basic,
          advanced: stats.advanced,
          phases: phases.phases,
          topOpponents: opponents.opponents.slice(0, 5),
          byFormat: formats.byFormat,
          recentForm: recent.data,
        };
      }),
    );

    return {
      datasetScope: DATASET_SCOPE,
      format: format || 'ALL',
      bowlers: comparisons,
    };
  }
}
