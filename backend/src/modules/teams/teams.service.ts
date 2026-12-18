import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface TeamFilterQuery {
  format?: string;
  seasonId?: number;
  competitionId?: number;
  opponentId?: number;
  startDate?: string;
  endDate?: string;
}

const NON_BOWLER_WICKETS = ['run out', 'retired hurt', 'retired out', 'obstructing the field'];

@Injectable()
export class TeamsService {
  constructor(private readonly prisma: PrismaService) {}

  private buildMatchWhere(teamId: number, filters: TeamFilterQuery = {}): Prisma.MatchWhereInput {
    const where: Prisma.MatchWhereInput = {
      deliveries: { some: {} },
      OR: [{ team1Id: teamId }, { team2Id: teamId }],
    };

    if (filters.opponentId) {
      where.OR = [
        { team1Id: teamId, team2Id: filters.opponentId },
        { team1Id: filters.opponentId, team2Id: teamId },
      ];
    }
    if (filters.format) {
      where.format = { equals: filters.format, mode: 'insensitive' };
    }
    if (filters.seasonId) {
      where.seasonId = filters.seasonId;
    }
    if (filters.competitionId) {
      where.competitionId = filters.competitionId;
    }
    if (filters.startDate || filters.endDate) {
      where.matchDate = {
        ...(filters.startDate ? { gte: new Date(filters.startDate) } : {}),
        ...(filters.endDate ? { lte: new Date(filters.endDate) } : {}),
      };
    }
    return where;
  }

  private buildSqlFilters(filters: TeamFilterQuery = {}): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    if (filters.format) parts.push(Prisma.sql`AND LOWER(m.format) = LOWER(${filters.format})`);
    if (filters.seasonId) parts.push(Prisma.sql`AND m.season_id = ${filters.seasonId}`);
    if (filters.competitionId) parts.push(Prisma.sql`AND m.competition_id = ${filters.competitionId}`);
    if (filters.opponentId) {
      parts.push(Prisma.sql`AND (m.team1_id = ${filters.opponentId} OR m.team2_id = ${filters.opponentId})`);
    }
    if (filters.startDate) parts.push(Prisma.sql`AND m.match_date >= ${new Date(filters.startDate)}`);
    if (filters.endDate) parts.push(Prisma.sql`AND m.match_date <= ${new Date(filters.endDate)}`);
    if (parts.length === 0) return Prisma.empty;
    return Prisma.join(parts, ' ');
  }

  async findAll(search?: string, page = 1, limit = 25) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;
    const where: Prisma.TeamWhereInput = search?.trim()
      ? {
          OR: [
            { name: { contains: search.trim(), mode: 'insensitive' } },
            { shortName: { contains: search.trim(), mode: 'insensitive' } },
          ],
        }
      : {};

    const [total, teams] = await this.prisma.$transaction([
      this.prisma.team.count({ where }),
      this.prisma.team.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ team1Matches: { _count: 'desc' } }, { name: 'asc' }],
        include: {
          _count: { select: { team1Matches: true, team2Matches: true } },
        },
      }),
    ]);

    return {
      data: teams.map((t) => ({
        ...t,
        totalMatches: t._count.team1Matches + t._count.team2Matches,
      })),
      meta: { total, page: safePage, limit: safeLimit, totalPages: Math.max(1, Math.ceil(total / safeLimit)) },
    };
  }

  async findOne(id: number) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      include: { source: { select: { name: true, licenseName: true } } },
    });
    if (!team) {
      throw new NotFoundException(`Team ${id} not found`);
    }
    return team;
  }

  async getSquad(teamId: number) {
    await this.findOne(teamId);
    const history = await this.prisma.playerTeamHistory.findMany({
      where: { teamId },
      include: {
        player: { select: { id: true, name: true, fullName: true, role: true, battingStyle: true, bowlingStyle: true, imageUrl: true } },
        season: { select: { id: true, label: true } },
      },
      orderBy: { id: 'desc' },
      take: 100,
    });
    return { teamId, squad: history };
  }

  async getFixtures(teamId: number) {
    await this.findOne(teamId);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    const [upcoming, recent] = await Promise.all([
      this.prisma.match.findMany({
        where: {
          OR: [{ team1Id: teamId }, { team2Id: teamId }],
          deliveries: { none: {} },
          OR_matchDate: undefined,
          matchDate: { gte: today },
          winnerId: null,
        } as Prisma.MatchWhereInput,
        orderBy: { matchDate: 'asc' },
        take: 10,
        include: {
          team1: { select: { id: true, name: true, logoUrl: true } },
          team2: { select: { id: true, name: true, logoUrl: true } },
          competition: { select: { name: true } },
          venue: { select: { name: true, city: true } },
        },
      }),
      this.prisma.match.findMany({
        where: {
          OR: [{ team1Id: teamId }, { team2Id: teamId }],
          deliveries: { some: {} },
        },
        orderBy: { matchDate: 'desc' },
        take: 10,
        include: {
          team1: { select: { id: true, name: true, logoUrl: true } },
          team2: { select: { id: true, name: true, logoUrl: true } },
          winner: { select: { id: true, name: true } },
          competition: { select: { name: true } },
          venue: { select: { name: true, city: true } },
        },
      }),
    ]);

    return { upcoming, recent };
  }

  async getStatistics(teamId: number, filters: TeamFilterQuery = {}) {
    const team = await this.findOne(teamId);
    const where = this.buildMatchWhere(teamId, filters);

    const matches = await this.prisma.match.findMany({
      where,
      orderBy: { matchDate: 'desc' },
      include: {
        competition: { select: { id: true, name: true } },
        season: { select: { id: true, label: true } },
        team1: { select: { id: true, name: true } },
        team2: { select: { id: true, name: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: {
            id: true,
            inningsNumber: true,
            battingTeamId: true,
            bowlingTeamId: true,
            totalRuns: true,
            totalWickets: true,
            legalBalls: true,
            oversBowled: true,
            extrasTotal: true,
          },
        },
      },
    });

    let wins = 0;
    let losses = 0;
    let ties = 0;
    let noResults = 0;
    let draws = 0;
    let battingFirstWins = 0;
    let chasingWins = 0;
    let totalRunsScored = 0;
    let totalRunsConceded = 0;
    let totalWicketsTaken = 0;
    let totalWicketsLost = 0;
    let battingInningsCount = 0;
    let bowlingInningsCount = 0;
    let highestTeamTotal: number | null = null;
    let lowestTeamTotal: number | null = null;
    let highestSuccessfulChase: number | null = null;
    let largestMarginRuns: number | null = null;
    let largestMarginWickets: number | null = null;

    const byFormatMap = new Map<string, { format: string; matches: number; wins: number; losses: number; ties: number; noResults: number; draws: number }>();
    const bySeasonMap = new Map<string, { season: string; matches: number; wins: number; runsScored: number; wicketsTaken: number }>();
    const byCompMap = new Map<string, { competition: string; matches: number; wins: number }>();
    const byOppMap = new Map<number, { opponentId: number; opponentName: string; matches: number; wins: number; losses: number }>();

    for (const m of matches) {
      const rt = (m.resultType || '').toLowerCase();
      const isWin = m.winnerId === teamId;
      const isTie = rt === 'tie';
      const isNoResult = rt === 'no result' || (!m.winnerId && rt !== 'tie' && rt !== 'draw');
      const isDraw = rt === 'draw';
      const isLoss = !isWin && !isTie && !isNoResult && !isDraw && m.winnerId !== null;

      if (isWin) wins += 1;
      else if (isLoss) losses += 1;
      else if (isTie) ties += 1;
      else if (isDraw) draws += 1;
      else noResults += 1;

      const inn1 = m.innings.find((i) => i.inningsNumber === 1);
      const inn2 = m.innings.find((i) => i.inningsNumber === 2);
      if (isWin) {
        if (inn1?.battingTeamId === teamId) battingFirstWins += 1;
        if (inn2?.battingTeamId === teamId && (m.format === 'T20' || m.format === 'ODI')) {
          chasingWins += 1;
          if (highestSuccessfulChase === null || inn2.totalRuns > highestSuccessfulChase) {
            highestSuccessfulChase = inn2.totalRuns;
          }
        }
        if (m.winMarginRuns && (largestMarginRuns === null || m.winMarginRuns > largestMarginRuns)) {
          largestMarginRuns = m.winMarginRuns;
        }
        if (m.winMarginWickets && (largestMarginWickets === null || m.winMarginWickets > largestMarginWickets)) {
          largestMarginWickets = m.winMarginWickets;
        }
      }

      let matchRunsScored = 0;
      let matchWicketsTaken = 0;
      for (const inn of m.innings) {
        if (inn.battingTeamId === teamId) {
          battingInningsCount += 1;
          totalRunsScored += inn.totalRuns;
          totalWicketsLost += inn.totalWickets;
          matchRunsScored += inn.totalRuns;
          if (highestTeamTotal === null || inn.totalRuns > highestTeamTotal) highestTeamTotal = inn.totalRuns;
          if (inn.legalBalls >= 12 || inn.totalWickets === 10) {
            if (lowestTeamTotal === null || inn.totalRuns < lowestTeamTotal) lowestTeamTotal = inn.totalRuns;
          }
        }
        if (inn.bowlingTeamId === teamId) {
          bowlingInningsCount += 1;
          totalRunsConceded += inn.totalRuns;
          totalWicketsTaken += inn.totalWickets;
          matchWicketsTaken += inn.totalWickets;
        }
      }

      // Format bucket
      const fmt = m.format;
      const fEntry = byFormatMap.get(fmt) || { format: fmt, matches: 0, wins: 0, losses: 0, ties: 0, noResults: 0, draws: 0 };
      fEntry.matches += 1;
      if (isWin) fEntry.wins += 1;
      else if (isLoss) fEntry.losses += 1;
      else if (isTie) fEntry.ties += 1;
      else if (isDraw) fEntry.draws += 1;
      else fEntry.noResults += 1;
      byFormatMap.set(fmt, fEntry);

      // Season bucket
      const sLabel = m.season?.label || m.matchDate.toISOString().slice(0, 4);
      const sEntry = bySeasonMap.get(sLabel) || { season: sLabel, matches: 0, wins: 0, runsScored: 0, wicketsTaken: 0 };
      sEntry.matches += 1;
      if (isWin) sEntry.wins += 1;
      sEntry.runsScored += matchRunsScored;
      sEntry.wicketsTaken += matchWicketsTaken;
      bySeasonMap.set(sLabel, sEntry);

      // Competition bucket
      const cName = m.competition?.name || 'International / Bilateral';
      const cEntry = byCompMap.get(cName) || { competition: cName, matches: 0, wins: 0 };
      cEntry.matches += 1;
      if (isWin) cEntry.wins += 1;
      byCompMap.set(cName, cEntry);

      // Opponent bucket
      const opp = m.team1Id === teamId ? m.team2 : m.team1;
      const oEntry = byOppMap.get(opp.id) || { opponentId: opp.id, opponentName: opp.name, matches: 0, wins: 0, losses: 0 };
      oEntry.matches += 1;
      if (isWin) oEntry.wins += 1;
      else if (isLoss) oEntry.losses += 1;
      byOppMap.set(opp.id, oEntry);
    }

    const matchesPlayed = matches.length;
    const decidedMatches = wins + losses;
    const recent10 = matches.slice(0, 10).map((m) => ({
      matchId: m.id,
      date: m.matchDate.toISOString().slice(0, 10),
      format: m.format,
      opponent: m.team1Id === teamId ? m.team2.name : m.team1.name,
      outcome:
        m.winnerId === teamId
          ? 'W'
          : (m.resultType || '').toLowerCase() === 'tie'
          ? 'T'
          : (m.resultType || '').toLowerCase() === 'draw'
          ? 'D'
          : m.winnerId
          ? 'L'
          : 'NR',
    }));

    const [batting, bowling] = await Promise.all([
      this.getBattingAnalytics(teamId, filters),
      this.getBowlingAnalytics(teamId, filters),
    ]);

    const dates = matches.map((m) => m.matchDate.toISOString().slice(0, 10));

    return {
      team,
      datasetScope: {
        source: 'Cricsheet Imported PostgreSQL Dataset (ODC-BY 1.0)',
        dateRange: {
          from: dates.length ? dates[dates.length - 1] : null,
          to: dates.length ? dates[0] : null,
        },
        note: 'Statistics reflect only matches imported into this PostgreSQL database, not complete worldwide team history.',
      },
      matchesPlayed,
      decidedMatches,
      wins,
      losses,
      ties,
      draws,
      noResults,
      winPercentage: decidedMatches > 0 ? Number(((wins / decidedMatches) * 100).toFixed(2)) : null,
      lossPercentage: decidedMatches > 0 ? Number(((losses / decidedMatches) * 100).toFixed(2)) : null,
      overallWinPercentage: matchesPlayed > 0 ? Number(((wins / matchesPlayed) * 100).toFixed(2)) : null,
      totalRunsScored,
      totalRunsConceded,
      totalWicketsTaken,
      totalWicketsLost,
      battingInningsCount,
      bowlingInningsCount,
      avgRunsPerInnings: battingInningsCount > 0 ? Number((totalRunsScored / battingInningsCount).toFixed(2)) : null,
      avgWicketsPerInnings: bowlingInningsCount > 0 ? Number((totalWicketsTaken / bowlingInningsCount).toFixed(2)) : null,
      highestTeamTotal,
      lowestTeamTotal,
      battingFirstWins,
      chasingWins,
      highestSuccessfulChase,
      largestMarginRuns,
      largestMarginWickets,
      recentFormLast5: recent10.slice(0, 5),
      recentFormLast10: recent10,
      byFormat: Array.from(byFormatMap.values()),
      bySeason: Array.from(bySeasonMap.values()).sort((a, b) => a.season.localeCompare(b.season)),
      byCompetition: Array.from(byCompMap.values()).sort((a, b) => b.matches - a.matches).slice(0, 15),
      byOpponent: Array.from(byOppMap.values()).sort((a, b) => b.matches - a.matches).slice(0, 15),
      batting,
      bowling,
    };
  }

  async getBattingAnalytics(teamId: number, filters: TeamFilterQuery = {}) {
    await this.findOne(teamId);
    const extraSql = this.buildSqlFilters(filters);

    const rows = await this.prisma.$queryRaw<
      Array<{
        innings: bigint;
        totalRuns: bigint;
        batterRuns: bigint;
        extras: bigint;
        legalBalls: bigint;
        fours: bigint;
        sixes: bigint;
        dotBalls: bigint;
        wicketsLost: bigint;
        ppRuns: bigint;
        ppWickets: bigint;
        midRuns: bigint;
        midWickets: bigint;
        deathRuns: bigint;
        deathWickets: bigint;
        inn1Runs: bigint;
        inn2Runs: bigint;
      }>
    >(Prisma.sql`
      SELECT
        COUNT(DISTINCT mi.id) AS "innings",
        COALESCE(SUM(d.runs_total), 0) AS "totalRuns",
        COALESCE(SUM(d.runs_batter), 0) AS "batterRuns",
        COALESCE(SUM(d.runs_extras), 0) AS "extras",
        COALESCE(SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END), 0) AS "legalBalls",
        COALESCE(SUM(CASE WHEN d.runs_batter = 4 THEN 1 ELSE 0 END), 0) AS "fours",
        COALESCE(SUM(CASE WHEN d.runs_batter = 6 THEN 1 ELSE 0 END), 0) AS "sixes",
        COALESCE(SUM(CASE WHEN d.runs_total = 0 AND d.is_legal_delivery THEN 1 ELSE 0 END), 0) AS "dotBalls",
        COALESCE(SUM(CASE WHEN d.is_wicket THEN 1 ELSE 0 END), 0) AS "wicketsLost",
        COALESCE(SUM(CASE WHEN d.over_number < 6 THEN d.runs_total ELSE 0 END), 0) AS "ppRuns",
        COALESCE(SUM(CASE WHEN d.over_number < 6 AND d.is_wicket THEN 1 ELSE 0 END), 0) AS "ppWickets",
        COALESCE(SUM(CASE WHEN d.over_number >= 6 AND d.over_number < 15 THEN d.runs_total ELSE 0 END), 0) AS "midRuns",
        COALESCE(SUM(CASE WHEN d.over_number >= 6 AND d.over_number < 15 AND d.is_wicket THEN 1 ELSE 0 END), 0) AS "midWickets",
        COALESCE(SUM(CASE WHEN d.over_number >= 15 THEN d.runs_total ELSE 0 END), 0) AS "deathRuns",
        COALESCE(SUM(CASE WHEN d.over_number >= 15 AND d.is_wicket THEN 1 ELSE 0 END), 0) AS "deathWickets",
        COALESCE(SUM(CASE WHEN mi.innings_number = 1 THEN d.runs_total ELSE 0 END), 0) AS "inn1Runs",
        COALESCE(SUM(CASE WHEN mi.innings_number = 2 THEN d.runs_total ELSE 0 END), 0) AS "inn2Runs"
      FROM match_deliveries d
      JOIN match_innings mi ON mi.id = d.innings_id
      JOIN matches m ON m.id = d.match_id
      WHERE mi.batting_team_id = ${teamId} ${extraSql}
    `);

    const r = rows[0];
    const innings = Number(r?.innings || 0);
    const totalRuns = Number(r?.totalRuns || 0);
    const legalBalls = Number(r?.legalBalls || 0);
    const dotBalls = Number(r?.dotBalls || 0);

    return {
      innings,
      totalRuns,
      batterRuns: Number(r?.batterRuns || 0),
      extras: Number(r?.extras || 0),
      legalBalls,
      runRate: legalBalls > 0 ? Number(((totalRuns * 6) / legalBalls).toFixed(2)) : null,
      fours: Number(r?.fours || 0),
      sixes: Number(r?.sixes || 0),
      dotBallPercentage: legalBalls > 0 ? Number(((dotBalls / legalBalls) * 100).toFixed(2)) : null,
      wicketsLost: Number(r?.wicketsLost || 0),
      phasesNote: 'Overs 1-6 (Powerplay), 7-15 (Middle), 16+ (Death / Late Overs)',
      phases: {
        powerplay: { runs: Number(r?.ppRuns || 0), wicketsLost: Number(r?.ppWickets || 0) },
        middle: { runs: Number(r?.midRuns || 0), wicketsLost: Number(r?.midWickets || 0) },
        death: { runs: Number(r?.deathRuns || 0), wicketsLost: Number(r?.deathWickets || 0) },
      },
      innings1Runs: Number(r?.inn1Runs || 0),
      innings2Runs: Number(r?.inn2Runs || 0),
    };
  }

  async getBowlingAnalytics(teamId: number, filters: TeamFilterQuery = {}) {
    await this.findOne(teamId);
    const extraSql = this.buildSqlFilters(filters);

    const rows = await this.prisma.$queryRaw<
      Array<{
        innings: bigint;
        runsConceded: bigint;
        legalBalls: bigint;
        bowlerWickets: bigint;
        totalWickets: bigint;
        dotBalls: bigint;
        boundariesConceded: bigint;
        ppWickets: bigint;
        midWickets: bigint;
        deathWickets: bigint;
      }>
    >(Prisma.sql`
      SELECT
        COUNT(DISTINCT mi.id) AS "innings",
        COALESCE(SUM(d.runs_batter + d.wide_runs + d.noball_runs), 0) AS "runsConceded",
        COALESCE(SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END), 0) AS "legalBalls",
        COALESCE(SUM(CASE WHEN d.is_wicket AND COALESCE(d.wicket_kind, '') NOT IN ('run out', 'retired hurt', 'retired out', 'obstructing the field') THEN 1 ELSE 0 END), 0) AS "bowlerWickets",
        COALESCE(SUM(CASE WHEN d.is_wicket THEN 1 ELSE 0 END), 0) AS "totalWickets",
        COALESCE(SUM(CASE WHEN d.runs_total = 0 AND d.is_legal_delivery THEN 1 ELSE 0 END), 0) AS "dotBalls",
        COALESCE(SUM(CASE WHEN d.runs_batter IN (4, 6) THEN 1 ELSE 0 END), 0) AS "boundariesConceded",
        COALESCE(SUM(CASE WHEN d.over_number < 6 AND d.is_wicket THEN 1 ELSE 0 END), 0) AS "ppWickets",
        COALESCE(SUM(CASE WHEN d.over_number >= 6 AND d.over_number < 15 AND d.is_wicket THEN 1 ELSE 0 END), 0) AS "midWickets",
        COALESCE(SUM(CASE WHEN d.over_number >= 15 AND d.is_wicket THEN 1 ELSE 0 END), 0) AS "deathWickets"
      FROM match_deliveries d
      JOIN match_innings mi ON mi.id = d.innings_id
      JOIN matches m ON m.id = d.match_id
      WHERE mi.bowling_team_id = ${teamId} ${extraSql}
    `);

    const r = rows[0];
    const innings = Number(r?.innings || 0);
    const runsConceded = Number(r?.runsConceded || 0);
    const legalBalls = Number(r?.legalBalls || 0);
    const bowlerWickets = Number(r?.bowlerWickets || 0);
    const totalWickets = Number(r?.totalWickets || 0);
    const dotBalls = Number(r?.dotBalls || 0);

    return {
      innings,
      runsConceded,
      legalBalls,
      economy: legalBalls > 0 ? Number(((runsConceded * 6) / legalBalls).toFixed(2)) : null,
      bowlerWickets,
      totalWickets,
      wicketsPerInnings: innings > 0 ? Number((totalWickets / innings).toFixed(2)) : null,
      dotBallPercentage: legalBalls > 0 ? Number(((dotBalls / legalBalls) * 100).toFixed(2)) : null,
      boundariesConceded: Number(r?.boundariesConceded || 0),
      phases: {
        powerplayWickets: Number(r?.ppWickets || 0),
        middleWickets: Number(r?.midWickets || 0),
        deathWickets: Number(r?.deathWickets || 0),
      },
    };
  }

  async getTeamMatches(teamId: number, filters: TeamFilterQuery = {}, page = 1, limit = 25) {
    await this.findOne(teamId);
    const where = this.buildMatchWhere(teamId, filters);
    const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, limit));
    const take = Math.min(100, Math.max(1, limit));

    const [total, items] = await this.prisma.$transaction([
      this.prisma.match.count({ where }),
      this.prisma.match.findMany({
        where,
        skip,
        take,
        orderBy: { matchDate: 'desc' },
        include: {
          competition: { select: { name: true } },
          venue: { select: { name: true, city: true } },
          team1: { select: { id: true, name: true } },
          team2: { select: { id: true, name: true } },
          winner: { select: { id: true, name: true } },
          innings: { orderBy: { inningsNumber: 'asc' }, select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true, oversBowled: true } },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit: take, totalPages: Math.max(1, Math.ceil(total / take)) },
    };
  }

  async getTeamInnings(teamId: number, filters: TeamFilterQuery = {}, page = 1, limit = 25) {
    await this.findOne(teamId);
    const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, limit));
    const take = Math.min(100, Math.max(1, limit));
    const where: Prisma.MatchInningsWhereInput = {
      battingTeamId: teamId,
      match: {
        ...(filters.format ? { format: { equals: filters.format, mode: 'insensitive' } } : {}),
        ...(filters.seasonId ? { seasonId: filters.seasonId } : {}),
        ...(filters.competitionId ? { competitionId: filters.competitionId } : {}),
      },
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.matchInnings.count({ where }),
      this.prisma.matchInnings.findMany({
        where,
        skip,
        take,
        orderBy: { match: { matchDate: 'desc' } },
        include: {
          bowlingTeam: { select: { id: true, name: true } },
          match: { select: { id: true, matchDate: true, format: true, competition: { select: { name: true } } } },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit: take, totalPages: Math.max(1, Math.ceil(total / take)) },
    };
  }

  async getHeadToHead(teamAId: number, teamBId: number, filters: TeamFilterQuery = {}) {
    if (!teamBId || teamAId === teamBId) {
      throw new BadRequestException('Two distinct team IDs are required for head-to-head');
    }
    const [teamA, teamB] = await Promise.all([this.findOne(teamAId), this.findOne(teamBId)]);
    const where = this.buildMatchWhere(teamAId, { ...filters, opponentId: teamBId });

    const matches = await this.prisma.match.findMany({
      where,
      orderBy: { matchDate: 'desc' },
      include: {
        competition: { select: { name: true } },
        venue: { select: { name: true, city: true } },
        winner: { select: { id: true, name: true } },
        innings: { orderBy: { inningsNumber: 'asc' }, select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true, oversBowled: true } },
      },
    });

    let teamAWins = 0;
    let teamBWins = 0;
    let ties = 0;
    let draws = 0;
    let noResults = 0;
    let teamATotalRuns = 0;
    let teamBTotalRuns = 0;
    let teamAHighest: number | null = null;
    let teamALowest: number | null = null;
    let teamBHighest: number | null = null;
    let teamBLowest: number | null = null;
    let teamABatFirstWins = 0;
    let teamAChasingWins = 0;
    let teamBBatFirstWins = 0;
    let teamBChasingWins = 0;

    const byFormat = new Map<string, { format: string; matches: number; teamAWins: number; teamBWins: number; ties: number; draws: number; noResults: number }>();

    for (const m of matches) {
      const rt = (m.resultType || '').toLowerCase();
      const isTie = rt === 'tie';
      const isDraw = rt === 'draw';
      const isNR = rt === 'no result' || (!m.winnerId && !isTie && !isDraw);

      if (m.winnerId === teamAId) teamAWins += 1;
      else if (m.winnerId === teamBId) teamBWins += 1;
      else if (isTie) ties += 1;
      else if (isDraw) draws += 1;
      else noResults += 1;

      const fEntry = byFormat.get(m.format) || { format: m.format, matches: 0, teamAWins: 0, teamBWins: 0, ties: 0, draws: 0, noResults: 0 };
      fEntry.matches += 1;
      if (m.winnerId === teamAId) fEntry.teamAWins += 1;
      else if (m.winnerId === teamBId) fEntry.teamBWins += 1;
      else if (isTie) fEntry.ties += 1;
      else if (isDraw) fEntry.draws += 1;
      else fEntry.noResults += 1;
      byFormat.set(m.format, fEntry);

      const inn1 = m.innings.find((i) => i.inningsNumber === 1);
      const inn2 = m.innings.find((i) => i.inningsNumber === 2);
      if (m.winnerId === teamAId) {
        if (inn1?.battingTeamId === teamAId) teamABatFirstWins += 1;
        if (inn2?.battingTeamId === teamAId) teamAChasingWins += 1;
      } else if (m.winnerId === teamBId) {
        if (inn1?.battingTeamId === teamBId) teamBBatFirstWins += 1;
        if (inn2?.battingTeamId === teamBId) teamBChasingWins += 1;
      }

      for (const inn of m.innings) {
        if (inn.battingTeamId === teamAId) {
          teamATotalRuns += inn.totalRuns;
          if (teamAHighest === null || inn.totalRuns > teamAHighest) teamAHighest = inn.totalRuns;
          if (teamALowest === null || inn.totalRuns < teamALowest) teamALowest = inn.totalRuns;
        }
        if (inn.battingTeamId === teamBId) {
          teamBTotalRuns += inn.totalRuns;
          if (teamBHighest === null || inn.totalRuns > teamBHighest) teamBHighest = inn.totalRuns;
          if (teamBLowest === null || inn.totalRuns < teamBLowest) teamBLowest = inn.totalRuns;
        }
      }
    }

    const total = matches.length;
    const decided = teamAWins + teamBWins;

    return {
      teamA,
      teamB,
      matchesPlayed: total,
      teamAWins,
      teamBWins,
      ties,
      draws,
      noResults,
      teamAWinPct: decided > 0 ? Number(((teamAWins / decided) * 100).toFixed(2)) : null,
      teamBWinPct: decided > 0 ? Number(((teamBWins / decided) * 100).toFixed(2)) : null,
      teamATotalRuns,
      teamBTotalRuns,
      teamAHighest,
      teamALowest,
      teamBHighest,
      teamBLowest,
      battingFirstVsChasing: {
        teamABatFirstWins,
        teamAChasingWins,
        teamBBatFirstWins,
        teamBChasingWins,
      },
      byFormat: Array.from(byFormat.values()),
      recentMatches: matches.slice(0, 15).map((m) => ({
        id: m.id,
        date: m.matchDate.toISOString().slice(0, 10),
        format: m.format,
        competition: m.competition?.name || 'Bilateral',
        venue: m.venue?.name || null,
        winner: m.winner?.name || m.resultType || 'No Result',
      })),
    };
  }

  async compareTeams(teamIds: number[], filters: TeamFilterQuery = {}) {
    if (!teamIds || teamIds.length < 2) {
      throw new BadRequestException('At least 2 teamIds are required');
    }
    const profiles = await Promise.all(teamIds.slice(0, 4).map((id) => this.getStatistics(id, filters)));
    const headToHead = teamIds.length === 2 ? await this.getHeadToHead(teamIds[0], teamIds[1], filters) : null;
    return { teams: profiles, headToHead };
  }

  async getRankings(
    category: 'wins' | 'winPct' | 'runs' | 'avgScore' | 'wickets' | 'economy' | 'chasing' = 'wins',
    format?: string,
    minMatches = 5,
    limit = 20,
  ) {
    const safeLimit = Math.min(50, Math.max(1, limit));
    const safeMin = Math.max(1, minMatches);
    const formatSql = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;

    const rows = await this.prisma.$queryRaw<
      Array<{
        teamId: number;
        name: string;
        gender: string;
        matches: bigint;
        wins: bigint;
        losses: bigint;
        runsScored: bigint;
        inningsBatted: bigint;
        wicketsTaken: bigint;
        runsConceded: bigint;
        legalBallsBowled: bigint;
        chasingWins: bigint;
      }>
    >(Prisma.sql`
      WITH team_matches AS (
        SELECT
          t.id AS team_id,
          t.name,
          t.gender,
          m.id AS match_id,
          m.winner_id,
          m.result_type,
          m.format
        FROM teams t
        JOIN matches m ON (m.team1_id = t.id OR m.team2_id = t.id)
        WHERE EXISTS (SELECT 1 FROM match_deliveries d WHERE d.match_id = m.id)
          ${formatSql}
      ),
      team_innings AS (
        SELECT
          mi.batting_team_id AS team_id,
          SUM(mi.total_runs) AS runs_scored,
          COUNT(*) AS innings_batted
        FROM match_innings mi
        JOIN matches m ON m.id = mi.match_id
        WHERE 1=1 ${formatSql}
        GROUP BY mi.batting_team_id
      ),
      team_bowling AS (
        SELECT
          mi.bowling_team_id AS team_id,
          SUM(mi.total_wickets) AS wickets_taken,
          SUM(mi.total_runs) AS runs_conceded,
          SUM(mi.legal_balls) AS legal_balls_bowled
        FROM match_innings mi
        JOIN matches m ON m.id = mi.match_id
        WHERE 1=1 ${formatSql}
        GROUP BY mi.bowling_team_id
      ),
      team_chasing AS (
        SELECT
          mi.batting_team_id AS team_id,
          COUNT(*) AS chasing_wins
        FROM match_innings mi
        JOIN matches m ON m.id = mi.match_id
        WHERE mi.innings_number = 2
          AND LOWER(m.format) IN ('t20', 'odi')
          AND m.winner_id = mi.batting_team_id
          ${formatSql}
        GROUP BY mi.batting_team_id
      )
      SELECT
        tm.team_id AS "teamId",
        tm.name,
        tm.gender,
        COUNT(*) AS "matches",
        SUM(CASE WHEN tm.winner_id = tm.team_id THEN 1 ELSE 0 END) AS "wins",
        SUM(CASE WHEN tm.winner_id IS NOT NULL AND tm.winner_id <> tm.team_id AND COALESCE(LOWER(tm.result_type), '') NOT IN ('tie', 'draw', 'no result') THEN 1 ELSE 0 END) AS "losses",
        COALESCE(MAX(ti.runs_scored), 0) AS "runsScored",
        COALESCE(MAX(ti.innings_batted), 0) AS "inningsBatted",
        COALESCE(MAX(tb.wickets_taken), 0) AS "wicketsTaken",
        COALESCE(MAX(tb.runs_conceded), 0) AS "runsConceded",
        COALESCE(MAX(tb.legal_balls_bowled), 0) AS "legalBallsBowled",
        COALESCE(MAX(tc.chasing_wins), 0) AS "chasingWins"
      FROM team_matches tm
      LEFT JOIN team_innings ti ON ti.team_id = tm.team_id
      LEFT JOIN team_bowling tb ON tb.team_id = tm.team_id
      LEFT JOIN team_chasing tc ON tc.team_id = tm.team_id
      GROUP BY tm.team_id, tm.name, tm.gender
      HAVING COUNT(*) >= ${safeMin}
    `);

    const formatted = rows.map((r) => {
      const matches = Number(r.matches);
      const wins = Number(r.wins);
      const losses = Number(r.losses);
      const decided = wins + losses;
      const runsScored = Number(r.runsScored);
      const inningsBatted = Number(r.inningsBatted);
      const wicketsTaken = Number(r.wicketsTaken);
      const runsConceded = Number(r.runsConceded);
      const legalBalls = Number(r.legalBallsBowled);

      return {
        teamId: r.teamId,
        name: r.name,
        gender: r.gender,
        matches,
        wins,
        losses,
        winPercentage: decided > 0 ? Number(((wins / decided) * 100).toFixed(2)) : 0,
        runsScored,
        avgScore: inningsBatted > 0 ? Number((runsScored / inningsBatted).toFixed(2)) : 0,
        wicketsTaken,
        economy: legalBalls > 0 ? Number(((runsConceded * 6) / legalBalls).toFixed(2)) : 99,
        chasingWins: Number(r.chasingWins),
      };
    });

    formatted.sort((a, b) => {
      if (category === 'winPct') return b.winPercentage - a.winPercentage || b.wins - a.wins;
      if (category === 'runs') return b.runsScored - a.runsScored;
      if (category === 'avgScore') return b.avgScore - a.avgScore;
      if (category === 'wickets') return b.wicketsTaken - a.wicketsTaken;
      if (category === 'economy') return a.economy - b.economy;
      if (category === 'chasing') return b.chasingWins - a.chasingWins;
      return b.wins - a.wins || b.winPercentage - a.winPercentage;
    });

    return {
      category,
      format: format || 'All Formats (Combined — filter by format for strict comparison)',
      minMatches: safeMin,
      disclaimer: 'Rankings reflect only imported Cricsheet PostgreSQL records, not official ICC worldwide rankings.',
      rankings: formatted.slice(0, safeLimit),
    };
  }
}
