import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { QueryDeliveriesDto } from './dto/query-ball-by-ball.dto';

function buildOverBallNotation(
  overNumber: number,
  legalBallInOver: number,
  isLegal: boolean,
  wideRuns: number,
  noballRuns: number,
): string {
  const base = `${overNumber}.${legalBallInOver}`;
  if (isLegal) return base;
  if (wideRuns > 0) return `${base}w`;
  if (noballRuns > 0) return `${base}nb`;
  return `${base}*`;
}

function formatExtrasLabel(d: {
  wideRuns: number;
  noballRuns: number;
  byeRuns: number;
  legbyeRuns: number;
  penaltyRuns: number;
}): string | null {
  const parts: string[] = [];
  if (d.wideRuns > 0) parts.push(`${d.wideRuns}w`);
  if (d.noballRuns > 0) parts.push(`${d.noballRuns}nb`);
  if (d.byeRuns > 0) parts.push(`${d.byeRuns}b`);
  if (d.legbyeRuns > 0) parts.push(`${d.legbyeRuns}lb`);
  if (d.penaltyRuns > 0) parts.push(`${d.penaltyRuns}pen`);
  return parts.length > 0 ? parts.join(', ') : null;
}

@Injectable()
export class BallByBallService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureInnings(matchId: number, inningsId: number) {
    const innings = await this.prisma.matchInnings.findFirst({
      where: { id: inningsId, matchId },
      include: {
        match: {
          select: {
            id: true,
            format: true,
            matchDate: true,
            ballsPerOver: true,
            resultType: true,
            competition: { select: { name: true } },
            venue: { select: { name: true, city: true } },
          },
        },
        battingTeam: { select: { id: true, name: true } },
        bowlingTeam: { select: { id: true, name: true } },
      },
    });
    if (!innings) {
      throw new NotFoundException(`Innings ${inningsId} for match ${matchId} not found`);
    }
    return innings;
  }

  async getDeliveries(matchId: number, inningsId: number, query: QueryDeliveriesDto) {
    const innings = await this.ensureInnings(matchId, inningsId);
    const page = query.page ?? 1;
    const limit = query.limit ?? 60;
    const offset = (page - 1) * limit;

    const filters: Prisma.Sql[] = [];
    if (query.batterId) filters.push(Prisma.sql`"batterId" = ${query.batterId}`);
    if (query.nonStrikerId) filters.push(Prisma.sql`"nonStrikerId" = ${query.nonStrikerId}`);
    if (query.bowlerId) filters.push(Prisma.sql`"bowlerId" = ${query.bowlerId}`);
    if (query.overNumber !== undefined) filters.push(Prisma.sql`"overNumber" = ${query.overNumber - 1}`);
    if (query.minOver !== undefined) filters.push(Prisma.sql`"overNumber" >= ${query.minOver - 1}`);
    if (query.maxOver !== undefined) filters.push(Prisma.sql`"overNumber" <= ${query.maxOver - 1}`);
    if (query.wicketsOnly === 'true') filters.push(Prisma.sql`"isWicket" = true`);
    if (query.boundariesOnly === 'true') filters.push(Prisma.sql`"runsBatter" IN (4, 6)`);
    if (query.extrasOnly === 'true') filters.push(Prisma.sql`"runsExtras" > 0`);
    if (query.minRuns !== undefined) filters.push(Prisma.sql`"runsTotal" >= ${query.minRuns}`);
    if (query.maxRuns !== undefined) filters.push(Prisma.sql`"runsTotal" <= ${query.maxRuns}`);

    const filterSql = filters.length > 0 ? Prisma.sql`AND ${Prisma.join(filters, ' AND ')}` : Prisma.empty;

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: bigint;
        overNumber: number;
        deliveryNumber: number;
        legalBallNumber: number | null;
        isLegalDelivery: boolean;
        batterId: number;
        batterName: string;
        nonStrikerId: number | null;
        nonStrikerName: string | null;
        bowlerId: number;
        bowlerName: string;
        runsBatter: number;
        runsExtras: number;
        runsTotal: number;
        wideRuns: number;
        noballRuns: number;
        byeRuns: number;
        legbyeRuns: number;
        penaltyRuns: number;
        isWicket: boolean;
        wicketKind: string | null;
        playerOutId: number | null;
        playerOutName: string | null;
        fielderName: string | null;
        commentary: string | null;
        cumulativeRuns: bigint;
        cumulativeWickets: bigint;
        cumulativeLegalBalls: bigint;
        legalBallInOver: bigint;
        sequenceNumber: bigint;
        totalCount: bigint;
      }>
    >(Prisma.sql`
      WITH ordered AS (
        SELECT
          d.id,
          d.over_number AS "overNumber",
          d.delivery_number AS "deliveryNumber",
          d.legal_ball_number AS "legalBallNumber",
          d.is_legal_delivery AS "isLegalDelivery",
          d.batter_id AS "batterId",
          COALESCE(bat.full_name, bat.name) AS "batterName",
          d.non_striker_id AS "nonStrikerId",
          COALESCE(ns.full_name, ns.name) AS "nonStrikerName",
          d.bowler_id AS "bowlerId",
          COALESCE(bw.full_name, bw.name) AS "bowlerName",
          d.runs_batter AS "runsBatter",
          d.runs_extras AS "runsExtras",
          d.runs_total AS "runsTotal",
          d.wide_runs AS "wideRuns",
          d.noball_runs AS "noballRuns",
          d.bye_runs AS "byeRuns",
          d.legbye_runs AS "legbyeRuns",
          d.penalty_runs AS "penaltyRuns",
          d.is_wicket AS "isWicket",
          d.wicket_kind AS "wicketKind",
          d.player_out_id AS "playerOutId",
          COALESCE(po.full_name, po.name) AS "playerOutName",
          d.fielder_name AS "fielderName",
          d.commentary,
          SUM(d.runs_total) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "cumulativeRuns",
          SUM(CASE WHEN d.is_wicket THEN 1 ELSE 0 END) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "cumulativeWickets",
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "cumulativeLegalBalls",
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) OVER (PARTITION BY d.over_number ORDER BY d.delivery_number ASC, d.id ASC) AS "legalBallInOver",
          ROW_NUMBER() OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "sequenceNumber"
        FROM match_deliveries d
        JOIN players bat ON bat.id = d.batter_id
        LEFT JOIN players ns ON ns.id = d.non_striker_id
        JOIN players bw ON bw.id = d.bowler_id
        LEFT JOIN players po ON po.id = d.player_out_id
        WHERE d.match_id = ${matchId} AND d.innings_id = ${inningsId}
      ),
      filtered AS (
        SELECT * FROM ordered
        WHERE 1=1 ${filterSql}
      )
      SELECT *, COUNT(*) OVER() AS "totalCount"
      FROM filtered
      ORDER BY "overNumber" ASC, "deliveryNumber" ASC, id ASC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
    const data = rows.map((r) => {
      const legalInOver = Number(r.legalBallInOver);
      const cumRuns = Number(r.cumulativeRuns);
      const cumWkts = Number(r.cumulativeWickets);
      return {
        id: r.id.toString(),
        sequenceNumber: Number(r.sequenceNumber),
        overNumber: r.overNumber,
        displayOverNumber: r.overNumber + 1,
        deliveryNumber: r.deliveryNumber,
        legalBallNumber: r.legalBallNumber,
        isLegalDelivery: r.isLegalDelivery,
        overBallNotation: buildOverBallNotation(r.overNumber, legalInOver, r.isLegalDelivery, r.wideRuns, r.noballRuns),
        batter: { id: r.batterId, name: r.batterName },
        nonStriker: r.nonStrikerId ? { id: r.nonStrikerId, name: r.nonStrikerName } : null,
        bowler: { id: r.bowlerId, name: r.bowlerName },
        runsBatter: r.runsBatter,
        runsExtras: r.runsExtras,
        runsTotal: r.runsTotal,
        extrasBreakdown: {
          wides: r.wideRuns,
          noballs: r.noballRuns,
          byes: r.byeRuns,
          legbyes: r.legbyeRuns,
          penalty: r.penaltyRuns,
          label: formatExtrasLabel(r),
        },
        isBoundary: r.runsBatter === 4 || r.runsBatter === 6,
        isWicket: r.isWicket,
        wicket: r.isWicket
          ? {
              kind: r.wicketKind,
              playerOutId: r.playerOutId,
              playerOutName: r.playerOutName,
              fielderName: r.fielderName,
            }
          : null,
        cumulativeRuns: cumRuns,
        cumulativeWickets: cumWkts,
        cumulativeLegalBalls: Number(r.cumulativeLegalBalls),
        scoreText: `${cumRuns}/${cumWkts}`,
        commentary: r.commentary,
      };
    });

    return {
      matchId,
      inningsId,
      inningsNumber: innings.inningsNumber,
      battingTeam: innings.battingTeam.name,
      bowlingTeam: innings.bowlingTeam.name,
      ballsPerOver: innings.match.ballsPerOver,
      data,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getSingleDelivery(matchId: number, inningsId: number, deliveryIdStr: string) {
    const innings = await this.ensureInnings(matchId, inningsId);
    let deliveryId: bigint;
    try {
      deliveryId = BigInt(deliveryIdStr);
    } catch {
      throw new BadRequestException('Invalid deliveryId');
    }

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: bigint;
        overNumber: number;
        deliveryNumber: number;
        legalBallNumber: number | null;
        isLegalDelivery: boolean;
        batterId: number;
        batterName: string;
        nonStrikerId: number | null;
        nonStrikerName: string | null;
        bowlerId: number;
        bowlerName: string;
        runsBatter: number;
        runsExtras: number;
        runsTotal: number;
        wideRuns: number;
        noballRuns: number;
        byeRuns: number;
        legbyeRuns: number;
        penaltyRuns: number;
        isWicket: boolean;
        wicketKind: string | null;
        playerOutId: number | null;
        playerOutName: string | null;
        fielderName: string | null;
        commentary: string | null;
        cumulativeRuns: bigint;
        cumulativeWickets: bigint;
        cumulativeLegalBalls: bigint;
        legalBallInOver: bigint;
        sequenceNumber: bigint;
        prevId: bigint | null;
        nextId: bigint | null;
      }>
    >(Prisma.sql`
      WITH ordered AS (
        SELECT
          d.id,
          d.over_number AS "overNumber",
          d.delivery_number AS "deliveryNumber",
          d.legal_ball_number AS "legalBallNumber",
          d.is_legal_delivery AS "isLegalDelivery",
          d.batter_id AS "batterId",
          COALESCE(bat.full_name, bat.name) AS "batterName",
          d.non_striker_id AS "nonStrikerId",
          COALESCE(ns.full_name, ns.name) AS "nonStrikerName",
          d.bowler_id AS "bowlerId",
          COALESCE(bw.full_name, bw.name) AS "bowlerName",
          d.runs_batter AS "runsBatter",
          d.runs_extras AS "runsExtras",
          d.runs_total AS "runsTotal",
          d.wide_runs AS "wideRuns",
          d.noball_runs AS "noballRuns",
          d.bye_runs AS "byeRuns",
          d.legbye_runs AS "legbyeRuns",
          d.penalty_runs AS "penaltyRuns",
          d.is_wicket AS "isWicket",
          d.wicket_kind AS "wicketKind",
          d.player_out_id AS "playerOutId",
          COALESCE(po.full_name, po.name) AS "playerOutName",
          d.fielder_name AS "fielderName",
          d.commentary,
          SUM(d.runs_total) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "cumulativeRuns",
          SUM(CASE WHEN d.is_wicket THEN 1 ELSE 0 END) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "cumulativeWickets",
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "cumulativeLegalBalls",
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) OVER (PARTITION BY d.over_number ORDER BY d.delivery_number ASC, d.id ASC) AS "legalBallInOver",
          ROW_NUMBER() OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "sequenceNumber",
          LAG(d.id) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "prevId",
          LEAD(d.id) OVER (ORDER BY d.over_number ASC, d.delivery_number ASC, d.id ASC) AS "nextId"
        FROM match_deliveries d
        JOIN players bat ON bat.id = d.batter_id
        LEFT JOIN players ns ON ns.id = d.non_striker_id
        JOIN players bw ON bw.id = d.bowler_id
        LEFT JOIN players po ON po.id = d.player_out_id
        WHERE d.match_id = ${matchId} AND d.innings_id = ${inningsId}
      )
      SELECT * FROM ordered WHERE id = ${deliveryId}
    `);

    if (rows.length === 0) {
      throw new NotFoundException(`Delivery ${deliveryIdStr} not found in innings ${inningsId}`);
    }
    const r = rows[0];
    return {
      matchId,
      inningsId,
      inningsNumber: innings.inningsNumber,
      battingTeam: innings.battingTeam.name,
      bowlingTeam: innings.bowlingTeam.name,
      format: innings.match.format,
      id: r.id.toString(),
      sequenceNumber: Number(r.sequenceNumber),
      previousDeliveryId: r.prevId ? r.prevId.toString() : null,
      nextDeliveryId: r.nextId ? r.nextId.toString() : null,
      overNumber: r.overNumber,
      displayOverNumber: r.overNumber + 1,
      deliveryNumber: r.deliveryNumber,
      legalBallNumber: r.legalBallNumber,
      isLegalDelivery: r.isLegalDelivery,
      overBallNotation: buildOverBallNotation(
        r.overNumber,
        Number(r.legalBallInOver),
        r.isLegalDelivery,
        r.wideRuns,
        r.noballRuns,
      ),
      batter: { id: r.batterId, name: r.batterName },
      nonStriker: r.nonStrikerId ? { id: r.nonStrikerId, name: r.nonStrikerName } : null,
      bowler: { id: r.bowlerId, name: r.bowlerName },
      runsBatter: r.runsBatter,
      runsExtras: r.runsExtras,
      runsTotal: r.runsTotal,
      extrasBreakdown: {
        wides: r.wideRuns,
        noballs: r.noballRuns,
        byes: r.byeRuns,
        legbyes: r.legbyeRuns,
        penalty: r.penaltyRuns,
        label: formatExtrasLabel(r),
      },
      isWicket: r.isWicket,
      wicket: r.isWicket
        ? {
            kind: r.wicketKind,
            playerOutId: r.playerOutId,
            playerOutName: r.playerOutName,
            fielderName: r.fielderName ?? 'Not available in source',
          }
        : null,
      cumulativeRuns: Number(r.cumulativeRuns),
      cumulativeWickets: Number(r.cumulativeWickets),
      cumulativeLegalBalls: Number(r.cumulativeLegalBalls),
      scoreText: `${Number(r.cumulativeRuns)}/${Number(r.cumulativeWickets)}`,
      commentary: r.commentary ?? 'Not available in source',
    };
  }

  async getOverDeliveries(matchId: number, inningsId: number, displayOverNumber: number) {
    const res = await this.getDeliveries(matchId, inningsId, {
      overNumber: displayOverNumber,
      page: 1,
      limit: 100,
    });
    const runs = res.data.reduce((s, d) => s + d.runsTotal, 0);
    const wickets = res.data.filter((d) => d.isWicket).length;
    const extras = res.data.reduce((s, d) => s + d.runsExtras, 0);
    const legalBalls = res.data.filter((d) => d.isLegalDelivery).length;
    return {
      ...res,
      overSummary: {
        displayOverNumber,
        runs,
        wickets,
        extras,
        legalBalls,
      },
    };
  }

  async getInningsSummary(matchId: number, inningsId: number) {
    const innings = await this.ensureInnings(matchId, inningsId);
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, inningsId },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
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
        penaltyRuns: true,
        isWicket: true,
        wicketKind: true,
        playerOut: { select: { name: true } },
        bowler: { select: { name: true } },
      },
    });

    let fours = 0;
    let sixes = 0;
    let wides = 0;
    let noballs = 0;
    let byes = 0;
    let legbyes = 0;
    let penalty = 0;
    let cumRuns = 0;
    let cumWickets = 0;
    const wicketTimeline: Array<{
      deliveryId: string;
      over: number;
      score: string;
      batterOut: string;
      kind: string | null;
      bowler: string;
    }> = [];
    const overMap = new Map<number, { over: number; runs: number; wickets: number; cumulativeRuns: number }>();

    for (const d of deliveries) {
      cumRuns += d.runsTotal;
      if (d.isWicket) cumWickets += 1;
      if (d.runsBatter === 4) fours += 1;
      if (d.runsBatter === 6) sixes += 1;
      wides += d.wideRuns;
      noballs += d.noballRuns;
      byes += d.byeRuns;
      legbyes += d.legbyeRuns;
      penalty += d.penaltyRuns;

      if (d.isWicket) {
        wicketTimeline.push({
          deliveryId: d.id.toString(),
          over: d.overNumber + 1,
          score: `${cumRuns}/${cumWickets}`,
          batterOut: d.playerOut?.name ?? 'Unknown',
          kind: d.wicketKind,
          bowler: d.bowler.name,
        });
      }

      const ov = overMap.get(d.overNumber) ?? { over: d.overNumber + 1, runs: 0, wickets: 0, cumulativeRuns: 0 };
      ov.runs += d.runsTotal;
      if (d.isWicket) ov.wickets += 1;
      ov.cumulativeRuns = cumRuns;
      overMap.set(d.overNumber, ov);
    }

    const bpo = innings.match.ballsPerOver || 6;
    const oversEquiv = innings.legalBalls / bpo;
    return {
      matchId,
      inningsId,
      inningsNumber: innings.inningsNumber,
      battingTeam: innings.battingTeam.name,
      bowlingTeam: innings.bowlingTeam.name,
      totalRuns: innings.totalRuns,
      totalWickets: innings.totalWickets,
      oversBowled: innings.oversBowled,
      legalBalls: innings.legalBalls,
      runRate: oversEquiv > 0 ? Number((innings.totalRuns / oversEquiv).toFixed(2)) : 0,
      totalBoundaries: fours + sixes,
      fours,
      sixes,
      extras: {
        total: innings.extrasTotal,
        wides,
        noballs,
        byes,
        legbyes,
        penalty,
      },
      penaltyNote:
        penalty > 0
          ? `Includes ${penalty} penalty run(s) recorded on deliveries.`
          : 'No separate penalty runs recorded outside deliveries.',
      wicketTimeline,
      overProgression: Array.from(overMap.values()),
    };
  }

  async getFilterOptions(matchId: number, inningsId: number) {
    await this.ensureInnings(matchId, inningsId);
    const [batters, bowlers, overs] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: number; name: string }>>(Prisma.sql`
        SELECT DISTINCT p.id, COALESCE(p.full_name, p.name) AS name
        FROM match_deliveries d
        JOIN players p ON p.id = d.batter_id
        WHERE d.match_id = ${matchId} AND d.innings_id = ${inningsId}
        ORDER BY name ASC
      `),
      this.prisma.$queryRaw<Array<{ id: number; name: string }>>(Prisma.sql`
        SELECT DISTINCT p.id, COALESCE(p.full_name, p.name) AS name
        FROM match_deliveries d
        JOIN players p ON p.id = d.bowler_id
        WHERE d.match_id = ${matchId} AND d.innings_id = ${inningsId}
        ORDER BY name ASC
      `),
      this.prisma.$queryRaw<Array<{ overNumber: number }>>(Prisma.sql`
        SELECT DISTINCT over_number AS "overNumber"
        FROM match_deliveries
        WHERE match_id = ${matchId} AND innings_id = ${inningsId}
        ORDER BY over_number ASC
      `),
    ]);

    return {
      matchId,
      inningsId,
      batters,
      bowlers,
      overs: overs.map((o) => o.overNumber + 1),
    };
  }
}
