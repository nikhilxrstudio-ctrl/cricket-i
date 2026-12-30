import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { formatBallBadge, formatCommentaryLine } from '../live-matches/live-matches.service';
import { QueryMatchesDto } from './dto/query-matches.dto';

@Injectable()
export class MatchesService {
  constructor(private readonly prisma: PrismaService) {}

  async findByStatus(status: 'live' | 'upcoming' | 'past', query: QueryMatchesDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;
    const nowUtc = new Date();
    const today = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate()));

    const where: Prisma.MatchWhereInput = {};
    if (status === 'live') {
      where.isLive = true;
    } else if (status === 'upcoming') {
      where.isLive = false;
      where.winnerId = null;
      where.resultType = null;
      where.NOT = {
        matchStatus: { in: ['Abandoned', 'Cancelled', 'Postponed', 'Finished', 'Completed'] },
      };
      where.OR = [
        { startDatetime: { gt: nowUtc } },
        { startDatetime: null, matchDate: { gt: today } },
      ];
    } else {
      where.isLive = false;
      where.AND = [
        {
          OR: [
            { matchDate: { lte: today } },
            { winnerId: { not: null } },
            { resultType: { not: null } },
          ],
        },
      ];
    }

    if (query.format) where.format = query.format;
    if (query.gender) where.gender = query.gender;
    if (query.competitionId) where.competitionId = query.competitionId;
    if (query.venueId) where.venueId = query.venueId;
    if (query.teamId) {
      where.AND = [...(Array.isArray(where.AND) ? where.AND : []), { OR: [{ team1Id: query.teamId }, { team2Id: query.teamId }] }];
    }
    if (query.startDate || query.endDate) {
      where.matchDate = {};
      if (query.startDate) where.matchDate.gte = new Date(query.startDate);
      if (query.endDate) where.matchDate.lte = new Date(query.endDate);
    }
    if (query.search) {
      const s = query.search.trim();
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        {
          OR: [
            { team1: { name: { contains: s, mode: 'insensitive' } } },
            { team2: { name: { contains: s, mode: 'insensitive' } } },
            { competition: { name: { contains: s, mode: 'insensitive' } } },
            { venue: { name: { contains: s, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.match.count({ where }),
      this.prisma.match.findMany({
        where,
        skip,
        take: limit,
        orderBy: status === 'upcoming' ? { matchDate: 'asc' } : { matchDate: 'desc' },
        include: {
          competition: { select: { id: true, name: true, country: true } },
          season: { select: { id: true, label: true } },
          venue: { select: { id: true, name: true, city: true } },
          team1: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          team2: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          winner: { select: { id: true, name: true } },
          innings: {
            orderBy: { inningsNumber: 'asc' },
            select: {
              inningsNumber: true,
              battingTeamId: true,
              totalRuns: true,
              totalWickets: true,
              oversBowled: true,
            },
          },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getDetails(id: number) {
    const match = await this.findOne(id);
    const completedFilter = {
      id: { not: id },
      matchDate: { lt: match.matchDate },
      lifecycleStatus: { notIn: ['SCHEDULED', 'LIVE', 'INNINGS_BREAK'] },
      OR: [
        { winnerId: { not: null } },
        { resultType: { in: ['tie', 'no result', 'abandoned', 'draw', 'no_result'] } },
      ],
    };
    const [headToHead, team1Recent, team2Recent] = await Promise.all([
      this.prisma.match.findMany({
        where: {
          ...completedFilter,
          AND: [
            {
              OR: [
                { team1Id: match.team1Id, team2Id: match.team2Id },
                { team1Id: match.team2Id, team2Id: match.team1Id },
              ],
            },
          ],
        },
        take: 5,
        orderBy: { matchDate: 'desc' },
        select: {
          id: true,
          matchDate: true,
          format: true,
          winnerId: true,
          winner: { select: { name: true } },
          resultType: true,
          winMarginRuns: true,
          winMarginWickets: true,
        },
      }),
      this.prisma.match.findMany({
        where: {
          ...completedFilter,
          AND: [{ OR: [{ team1Id: match.team1Id }, { team2Id: match.team1Id }] }],
        },
        take: 5,
        orderBy: { matchDate: 'desc' },
        select: { id: true, matchDate: true, winnerId: true, resultType: true },
      }),
      this.prisma.match.findMany({
        where: {
          ...completedFilter,
          AND: [{ OR: [{ team1Id: match.team2Id }, { team2Id: match.team2Id }] }],
        },
        take: 5,
        orderBy: { matchDate: 'desc' },
        select: { id: true, matchDate: true, winnerId: true, resultType: true },
      }),
    ]);

    const formLabel = (m: { winnerId: number | null; resultType: string | null }, teamId: number) => {
      if (m.winnerId === teamId) return 'W';
      if (m.winnerId !== null) return 'L';
      const rt = (m.resultType || '').toLowerCase();
      if (rt.includes('tie')) return 'T';
      if (rt.includes('abandon')) return 'AB';
      if (rt.includes('draw')) return 'D';
      if (rt.includes('no result') || rt.includes('no_result')) return 'NR';
      return '—';
    };

    return {
      match,
      headToHead,
      recentForm: {
        team1: team1Recent.map((m) => formLabel(m, match.team1Id)),
        team2: team2Recent.map((m) => formLabel(m, match.team2Id)),
      },
    };
  }

  async getLineups(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, team1Id: true, team2Id: true, lineupStatus: true },
    });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const lineups = await this.prisma.matchLineup.findMany({
      where: { matchId },
      orderBy: { playingXiOrder: 'asc' },
      include: {
        team: { select: { id: true, name: true, logoUrl: true } },
        player: {
          select: {
            id: true,
            name: true,
            fullName: true,
            role: true,
            battingStyle: true,
            bowlingStyle: true,
            imageUrl: true,
          },
        },
      },
    });

    if (lineups.length === 0) {
      return {
        lineupStatus: match.lineupStatus ?? 'NOT_ANNOUNCED',
        message: 'Playing XI not announced yet.',
        team1Lineup: [],
        team2Lineup: [],
      };
    }

    const hasSquadOnly = lineups.some((l) => l.isSquadOnly);
    return {
      lineupStatus: match.lineupStatus ?? (hasSquadOnly ? 'SQUAD_ONLY' : 'ANNOUNCED_XI'),
      team1Lineup: lineups.filter((l) => l.teamId === match.team1Id),
      team2Lineup: lineups.filter((l) => l.teamId === match.team2Id),
    };
  }

  async listCompetitions(search?: string) {
    return this.prisma.competition.findMany({
      where: search ? { name: { contains: search.trim(), mode: 'insensitive' } } : {},
      orderBy: { name: 'asc' },
      take: 100,
      select: { id: true, name: true, format: true, gender: true, country: true },
    });
  }

  async findAll(query: QueryMatchesDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const where: Prisma.MatchWhereInput = {};
    if (query.startDate || query.endDate) {
      where.matchDate = {};
      if (query.startDate) where.matchDate.gte = new Date(query.startDate);
      if (query.endDate) where.matchDate.lte = new Date(query.endDate);
    }
    if (query.format) where.format = query.format;
    if (query.gender) where.gender = query.gender;
    if (query.competitionId) where.competitionId = query.competitionId;
    if (query.venueId) where.venueId = query.venueId;
    if (query.teamId) {
      where.OR = [{ team1Id: query.teamId }, { team2Id: query.teamId }];
    }
    if (query.search) {
      const s = query.search.trim();
      where.AND = [
        {
          OR: [
            { team1: { name: { contains: s, mode: 'insensitive' } } },
            { team2: { name: { contains: s, mode: 'insensitive' } } },
            { competition: { name: { contains: s, mode: 'insensitive' } } },
            { venue: { name: { contains: s, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.match.count({ where }),
      this.prisma.match.findMany({
        where,
        skip,
        take: limit,
        orderBy: { matchDate: 'desc' },
        include: {
          competition: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true, city: true } },
          team1: { select: { id: true, name: true } },
          team2: { select: { id: true, name: true } },
          winner: { select: { id: true, name: true } },
          source: { select: { id: true, code: true, name: true } },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: number) {
    const match = await this.prisma.match.findUnique({
      where: { id },
      include: {
        source: true,
        competition: true,
        season: true,
        venue: true,
        team1: true,
        team2: true,
        tossWinner: true,
        winner: true,
        weather: true,
        lineups: {
          include: { player: true, team: true },
          orderBy: { playingXiOrder: 'asc' },
        },
        innings: {
          orderBy: { inningsNumber: 'asc' },
          include: {
            battingTeam: true,
            bowlingTeam: true,
          },
        },
      },
    });
    if (!match) {
      throw new NotFoundException(`Match ${id} not found`);
    }
    return match;
  }

  async findInnings(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, ballsPerOver: true },
    });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const [inningsList, wicketDeliveries, extrasAgg] = await Promise.all([
      this.prisma.matchInnings.findMany({
        where: { matchId },
        orderBy: { inningsNumber: 'asc' },
        include: {
          battingTeam: { select: { id: true, name: true, logoUrl: true } },
          bowlingTeam: { select: { id: true, name: true, logoUrl: true } },
          battingCards: {
            orderBy: { battingPosition: 'asc' },
            include: {
              player: { select: { id: true, name: true, fullName: true, imageUrl: true } },
              bowler: { select: { id: true, name: true, fullName: true } },
            },
          },
          bowlingCards: {
            orderBy: [{ wickets: 'desc' }, { runsConceded: 'asc' }],
            include: {
              player: { select: { id: true, name: true, fullName: true, imageUrl: true } },
            },
          },
        },
      }),
      this.prisma.matchDelivery.findMany({
        where: { matchId },
        orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
        select: {
          inningsNumber: true,
          overNumber: true,
          deliveryNumber: true,
          legalBallNumber: true,
          isLegalDelivery: true,
          runsTotal: true,
          isWicket: true,
          wicketKind: true,
          playerOut: { select: { id: true, name: true, fullName: true } },
        },
      }),
      this.prisma.matchDelivery.groupBy({
        by: ['inningsNumber'],
        where: { matchId },
        _sum: {
          byeRuns: true,
          legbyeRuns: true,
          wideRuns: true,
          noballRuns: true,
          penaltyRuns: true,
          runsExtras: true,
        },
      }),
    ]);

    const extrasByInnings = new Map(
      extrasAgg.map((e) => [
        e.inningsNumber,
        {
          byes: e._sum.byeRuns ?? 0,
          legByes: e._sum.legbyeRuns ?? 0,
          wides: e._sum.wideRuns ?? 0,
          noBalls: e._sum.noballRuns ?? 0,
          penalty: e._sum.penaltyRuns ?? 0,
          total: e._sum.runsExtras ?? 0,
        },
      ]),
    );

    const fowByInnings = new Map<
      number,
      Array<{ wicketNumber: number; score: number; over: string; batterOut: string; dismissalKind: string | null }>
    >();
    const runningScore = new Map<number, number>();
    const wicketCount = new Map<number, number>();
    const legalCount = new Map<number, number>();

    for (const d of wicketDeliveries) {
      const prevScore = runningScore.get(d.inningsNumber) ?? 0;
      const newScore = prevScore + d.runsTotal;
      runningScore.set(d.inningsNumber, newScore);

      const prevLegal = legalCount.get(d.inningsNumber) ?? 0;
      const newLegal = d.isLegalDelivery ? prevLegal + 1 : prevLegal;
      legalCount.set(d.inningsNumber, newLegal);

      if (d.isWicket) {
        const wn = (wicketCount.get(d.inningsNumber) ?? 0) + 1;
        wicketCount.set(d.inningsNumber, wn);
        const overBall = `${d.overNumber}.${d.legalBallNumber ?? d.deliveryNumber}`;
        const list = fowByInnings.get(d.inningsNumber) ?? [];
        list.push({
          wicketNumber: wn,
          score: newScore,
          over: overBall,
          batterOut: d.playerOut?.fullName ?? d.playerOut?.name ?? 'Unknown',
          dismissalKind: d.wicketKind,
        });
        fowByInnings.set(d.inningsNumber, list);
      }
    }

    return inningsList.map((inn) => ({
      ...inn,
      runRate:
        inn.legalBalls > 0
          ? Number((inn.totalRuns / (inn.legalBalls / match.ballsPerOver)).toFixed(2))
          : 0,
      extrasBreakdown: extrasByInnings.get(inn.inningsNumber) ?? {
        byes: 0,
        legByes: 0,
        wides: 0,
        noBalls: 0,
        penalty: 0,
        total: inn.extrasTotal,
      },
      fallOfWickets: fowByInnings.get(inn.inningsNumber) ?? [],
    }));
  }

  async validateMatchScorecard(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { source: { select: { name: true } } },
    });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const inningsList = await this.prisma.matchInnings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
      include: {
        battingCards: true,
        bowlingCards: true,
      },
    });

    const deliveryAgg = await this.prisma.matchDelivery.groupBy({
      by: ['inningsNumber'],
      where: { matchId },
      _sum: {
        runsTotal: true,
        runsBatter: true,
        runsExtras: true,
      },
    });
    const delMap = new Map(deliveryAgg.map((d) => [d.inningsNumber, d._sum]));

    const checks: Array<{
      matchId: number;
      inningsId: number;
      inningsNumber: number;
      category: string;
      expected: number;
      calculated: number;
      difference: number;
      severity: 'INFO' | 'ERROR';
      source: string;
    }> = [];

    for (const inn of inningsList) {
      const dSum = delMap.get(inn.inningsNumber);
      const delTotalRuns = dSum?.runsTotal ?? 0;
      const delBatterRuns = dSum?.runsBatter ?? 0;
      const delExtras = dSum?.runsExtras ?? 0;
      const batCardRuns = inn.battingCards.reduce((s, c) => s + c.runs, 0);
      const bowlLegalBalls = inn.bowlingCards.reduce((s, c) => s + c.legalBalls, 0);

      const pushCheck = (category: string, expected: number, calculated: number) => {
        const diff = expected - calculated;
        if (diff !== 0) {
          checks.push({
            matchId,
            inningsId: inn.id,
            inningsNumber: inn.inningsNumber,
            category,
            expected,
            calculated,
            difference: diff,
            severity: 'ERROR',
            source: match.source.name,
          });
        }
      };

      const hasDeliveries = delTotalRuns > 0 || delBatterRuns > 0 || delExtras > 0;
      const hasBatCards = inn.battingCards.length > 0;
      const hasBowlCards = inn.bowlingCards.length > 0;

      if (hasDeliveries) {
        pushCheck('innings_total_vs_deliveries', inn.totalRuns, delTotalRuns);
        pushCheck('innings_extras_vs_deliveries', inn.extrasTotal, delExtras);
      }
      if (hasDeliveries && hasBatCards) {
        pushCheck('batting_card_runs_vs_deliveries', delBatterRuns, batCardRuns);
      }
      if (hasBowlCards) {
        pushCheck('bowling_legal_balls_vs_innings', inn.legalBalls, bowlLegalBalls);
      }
    }

    const hasAnyDeliveries = Array.from(delMap.values()).some((d) => (d.runsTotal ?? 0) > 0);
    const hasAnyScorecards = inningsList.some((i) => i.battingCards.length > 0 || i.bowlingCards.length > 0);
    const dataState =
      inningsList.length === 0
        ? 'UNAVAILABLE'
        : hasAnyScorecards && hasAnyDeliveries
        ? 'FULL'
        : 'SNAPSHOT_ONLY';

    return {
      matchId,
      source: match.source.name,
      inningsCount: inningsList.length,
      dataState,
      statusMessage:
        dataState === 'SNAPSHOT_ONLY'
          ? 'Live/partial innings totals available; player-level batting/bowling scorecards and ball-by-ball deliveries are not yet supplied by the active provider.'
          : dataState === 'UNAVAILABLE'
          ? 'No innings data available yet.'
          : null,
      passed: checks.length === 0,
      discrepanciesCount: checks.length,
      discrepancies: checks,
    };
  }

  async getMatchOvers(matchId: number, inningsNumber?: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, ballsPerOver: true },
    });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const inningsList = await this.prisma.matchInnings.findMany({
      where: { matchId, ...(inningsNumber !== undefined ? { inningsNumber } : {}) },
      orderBy: { inningsNumber: 'asc' },
      include: {
        battingTeam: { select: { id: true, name: true, logoUrl: true } },
        bowlingTeam: { select: { id: true, name: true, logoUrl: true } },
      },
    });

    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, ...(inningsNumber !== undefined ? { inningsNumber } : {}) },
      orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      include: {
        batter: { select: { id: true, name: true, fullName: true, imageUrl: true } },
        nonStriker: { select: { id: true, name: true, fullName: true } },
        bowler: { select: { id: true, name: true, fullName: true, imageUrl: true } },
        playerOut: { select: { id: true, name: true } },
      },
    });

    const result = inningsList.map((inn) => {
      const innDeliveries = deliveries.filter((d) => d.inningsNumber === inn.inningsNumber);
      const overMap = new Map<
        number,
        {
          runs: number;
          batterRuns: number;
          extras: number;
          wickets: number;
          legalDeliveries: number;
          bowlers: Map<number, { id: number; name: string; imageUrl: string | null }>;
          batters: Map<
            number,
            { batterId: number; batterName: string; runs: number; ballsFaced: number; fours: number; sixes: number }
          >;
          deliveries: Array<Record<string, unknown>>;
        }
      >();

      for (const d of innDeliveries) {
        const ov = overMap.get(d.overNumber) ?? {
          runs: 0,
          batterRuns: 0,
          extras: 0,
          wickets: 0,
          legalDeliveries: 0,
          bowlers: new Map(),
          batters: new Map(),
          deliveries: [] as Array<Record<string, unknown>>,
        };
        ov.runs += d.runsTotal;
        ov.batterRuns += d.runsBatter;
        ov.extras += d.runsExtras;
        if (d.isLegalDelivery) ov.legalDeliveries += 1;
        if (d.isWicket) ov.wickets += 1;

        ov.bowlers.set(d.bowler.id, {
          id: d.bowler.id,
          name: d.bowler.fullName ?? d.bowler.name,
          imageUrl: d.bowler.imageUrl,
        });

        const bStats = ov.batters.get(d.batter.id) ?? {
          batterId: d.batter.id,
          batterName: d.batter.fullName ?? d.batter.name,
          runs: 0,
          ballsFaced: 0,
          fours: 0,
          sixes: 0,
        };
        bStats.runs += d.runsBatter;
        if (d.wideRuns === 0) bStats.ballsFaced += 1;
        if (d.runsBatter === 4) bStats.fours += 1;
        if (d.runsBatter === 6) bStats.sixes += 1;
        ov.batters.set(d.batter.id, bStats);

        ov.deliveries.push({
          ...d,
          displayOverNumber: d.overNumber + 1,
          badge: formatBallBadge(d),
          formattedCommentary: formatCommentaryLine({
            ...d,
            overNumber: d.overNumber + 1,
          }),
        });
        overMap.set(d.overNumber, ov);
      }

      let cumulativeRuns = 0;
      const overs = Array.from(overMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([overNumber, ov]) => {
          cumulativeRuns += ov.runs;
          const runRate =
            ov.legalDeliveries > 0
              ? Number((ov.runs / (ov.legalDeliveries / match.ballsPerOver)).toFixed(2))
              : 0;
          return {
            overNumber,
            displayOverNumber: overNumber + 1,
            runs: ov.runs,
            cumulativeRuns,
            batterRuns: ov.batterRuns,
            extras: ov.extras,
            wickets: ov.wickets,
            legalDeliveries: ov.legalDeliveries,
            runRate,
            bowlers: Array.from(ov.bowlers.values()),
            batterContributions: Array.from(ov.batters.values()).map((b) => ({
              ...b,
              strikeRate: b.ballsFaced > 0 ? Number(((b.runs / b.ballsFaced) * 100).toFixed(2)) : 0,
            })),
            deliveries: ov.deliveries,
          };
        });

      return { innings: inn, overs };
    });

    return result;
  }

  async findDeliveries(
    matchId: number,
    inningsNumber?: number,
    overNumber?: number,
    page = 1,
    limit = 100,
    batterId?: number,
    bowlerId?: number,
  ) {
    const match = await this.prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const where: Prisma.MatchDeliveryWhereInput = { matchId };
    if (inningsNumber !== undefined) where.inningsNumber = inningsNumber;
    if (overNumber !== undefined) where.overNumber = overNumber;
    if (batterId !== undefined) where.batterId = batterId;
    if (bowlerId !== undefined) where.bowlerId = bowlerId;

    const skip = (page - 1) * limit;
    const [total, items] = await this.prisma.$transaction([
      this.prisma.matchDelivery.count({ where }),
      this.prisma.matchDelivery.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
        include: {
          batter: { select: { id: true, name: true, fullName: true, imageUrl: true } },
          nonStriker: { select: { id: true, name: true, fullName: true } },
          bowler: { select: { id: true, name: true, fullName: true, imageUrl: true } },
          playerOut: { select: { id: true, name: true } },
        },
      }),
    ]);

    return {
      data: items.map((d) => ({
        ...d,
        displayOverNumber: d.overNumber + 1,
        badge: formatBallBadge(d),
        formattedCommentary: formatCommentaryLine({
          ...d,
          overNumber: d.overNumber + 1,
        }),
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getDataCompleteness(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { source: { select: { code: true, name: true } } },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const [inningsCount, battingCount, bowlingCount, deliveriesCount] = await Promise.all([
      this.prisma.matchInnings.count({ where: { matchId } }),
      this.prisma.battingScorecard.count({ where: { matchId } }),
      this.prisma.bowlingScorecard.count({ where: { matchId } }),
      this.prisma.matchDelivery.count({ where: { matchId } }),
    ]);

    const missingSections: string[] = [];
    if (!match.winnerId && !match.resultType) missingSections.push('Final match result unavailable');
    if (inningsCount === 0) missingSections.push('Innings summary unavailable');
    if (battingCount === 0) missingSections.push('Batting scorecard unavailable');
    if (bowlingCount === 0) missingSections.push('Bowling scorecard unavailable');
    if (deliveriesCount === 0) missingSections.push('Ball-by-ball data is not yet available from the connected sources');

    return {
      matchId,
      source: match.source,
      lifecycleStatus: match.lifecycleStatus,
      dataCompleteness: match.dataCompleteness ?? (deliveriesCount > 0 ? 'FULL' : battingCount > 0 ? 'SCORECARD_ONLY' : 'METADATA_ONLY'),
      hasMetadata: true,
      hasFinalResult: Boolean(match.winnerId || match.resultType),
      inningsCount,
      battingScorecardsCount: battingCount,
      bowlingScorecardsCount: bowlingCount,
      deliveriesCount,
      missingSections,
    };
  }
}
