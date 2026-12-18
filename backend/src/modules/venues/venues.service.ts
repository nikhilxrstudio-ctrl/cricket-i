import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface VenueFilterParams {
  format?: string;
  competitionId?: number;
  seasonId?: number;
  teamId?: number;
  dateFrom?: string;
  dateTo?: string;
}

const NON_BOWLER_DISMISSALS = new Set([
  'run out',
  'retired hurt',
  'retired out',
  'obstructing the field',
]);

@Injectable()
export class VenuesService {
  constructor(private readonly prisma: PrismaService) {}

  private parseDate(val?: string): Date | undefined {
    if (!val) return undefined;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }

  private buildMatchWhere(venueId: number, filters: VenueFilterParams): Prisma.MatchWhereInput {
    const where: Prisma.MatchWhereInput = { venueId };
    if (filters.format && filters.format !== 'all') {
      where.format = { equals: filters.format, mode: 'insensitive' };
    }
    if (filters.competitionId) {
      where.competitionId = filters.competitionId;
    }
    if (filters.seasonId) {
      where.seasonId = filters.seasonId;
    }
    if (filters.teamId) {
      where.OR = [{ team1Id: filters.teamId }, { team2Id: filters.teamId }];
    }
    const from = this.parseDate(filters.dateFrom);
    const to = this.parseDate(filters.dateTo);
    if (from || to) {
      where.matchDate = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }
    return where;
  }

  private async ensureVenue(venueId: number) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) {
      throw new NotFoundException(`Venue ${venueId} not found`);
    }
    return venue;
  }

  private resolveLegalBalls(legalBalls: number, oversBowled: unknown): number {
    if (legalBalls > 0) return legalBalls;
    const ov = Number(oversBowled ?? 0);
    if (!Number.isFinite(ov) || ov <= 0) return 0;
    const whole = Math.floor(ov);
    const part = Math.round((ov - whole) * 10);
    return whole * 6 + Math.min(part, 5);
  }

  private isCompletedMatch(m: {
    isLive: boolean;
    matchStatus: string | null;
    resultType: string | null;
    winnerId: number | null;
    innings: Array<unknown>;
  }): boolean {
    if (m.isLive) return false;
    if (m.matchStatus && m.matchStatus.toUpperCase() === 'SCHEDULED') return false;
    return Boolean(m.resultType || m.winnerId || m.innings.length > 0);
  }

  private classifyMatchOutcome(m: {
    isLive: boolean;
    matchStatus: string | null;
    resultType: string | null;
    winnerId: number | null;
    innings: Array<{ inningsNumber: number; battingTeamId: number; totalRuns: number }>;
  }): 'bat_first_win' | 'chasing_win' | 'tie' | 'draw' | 'no_result' | 'incomplete' {
    if (!this.isCompletedMatch(m)) return 'incomplete';
    const rt = (m.resultType || '').toLowerCase();
    if (rt === 'tie') return 'tie';
    if (rt === 'draw') return 'draw';
    if (rt === 'no result' || rt === 'no_result') return 'no_result';
    if (!m.winnerId) {
      return m.innings.length > 0 ? 'no_result' : 'incomplete';
    }
    const inn1 = m.innings.find((i) => i.inningsNumber === 1);
    const inn2 = m.innings.find((i) => i.inningsNumber === 2);
    if (inn1 && inn2) {
      // Standard limited-overs: team batting 1st vs team batting 2nd
      if (m.winnerId === inn1.battingTeamId && inn1.battingTeamId !== inn2.battingTeamId) {
        return 'bat_first_win';
      }
      if (m.winnerId === inn2.battingTeamId && inn1.battingTeamId !== inn2.battingTeamId) {
        return 'chasing_win';
      }
    }
    if (inn1 && m.winnerId === inn1.battingTeamId) return 'bat_first_win';
    return 'chasing_win';
  }

  private getPhaseForFormat(format: string, overNumber: number): 'powerplay' | 'middle' | 'death' {
    const f = (format || 'T20').toLowerCase();
    if (f === 'odi') {
      if (overNumber <= 10) return 'powerplay';
      if (overNumber <= 40) return 'middle';
      return 'death';
    }
    if (f === 'test') {
      if (overNumber <= 15) return 'powerplay';
      if (overNumber <= 60) return 'middle';
      return 'death';
    }
    // T20 / Other
    if (overNumber <= 6) return 'powerplay';
    if (overNumber <= 15) return 'middle';
    return 'death';
  }

  private getPhaseDefinitions(format?: string) {
    const f = (format || 'T20').toLowerCase();
    if (f === 'odi') {
      return { format: 'ODI', powerplay: 'Overs 1–10', middle: 'Overs 11–40', death: 'Overs 41–50' };
    }
    if (f === 'test') {
      return { format: 'Test', powerplay: 'Overs 1–15 (New Ball)', middle: 'Overs 16–60', death: 'Overs 61+ (Old Ball)' };
    }
    return { format: 'T20', powerplay: 'Overs 1–6', middle: 'Overs 7–15', death: 'Overs 16–20' };
  }

  private getDistributionBuckets(format?: string): Array<{ label: string; min: number; max: number }> {
    const f = (format || 'T20').toLowerCase();
    if (f === 'odi') {
      return [
        { label: 'Under 150', min: 0, max: 149 },
        { label: '150–219', min: 150, max: 219 },
        { label: '220–279', min: 220, max: 279 },
        { label: '280–329', min: 280, max: 329 },
        { label: '330+', min: 330, max: 9999 },
      ];
    }
    if (f === 'test') {
      return [
        { label: 'Under 150', min: 0, max: 149 },
        { label: '150–249', min: 150, max: 249 },
        { label: '250–349', min: 250, max: 349 },
        { label: '350–449', min: 350, max: 449 },
        { label: '450+', min: 450, max: 9999 },
      ];
    }
    return [
      { label: 'Under 100', min: 0, max: 99 },
      { label: '100–139', min: 100, max: 139 },
      { label: '140–169', min: 140, max: 169 },
      { label: '170–199', min: 170, max: 199 },
      { label: '200+', min: 200, max: 9999 },
    ];
  }

  private avg(arr: number[]): number | null {
    if (arr.length === 0) return null;
    return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2));
  }

  async findAll(params: {
    search?: string;
    format?: string;
    country?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const search = params.search?.trim();
    const format = params.format && params.format !== 'all' ? params.format : undefined;
    const country = params.country?.trim();

    const where: Prisma.VenueWhereInput = {
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { city: { contains: search, mode: 'insensitive' } },
              { country: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(country ? { country: { equals: country, mode: 'insensitive' } } : {}),
      ...(format ? { matches: { some: { format: { equals: format, mode: 'insensitive' } } } } : {}),
    };

    const venues = await this.prisma.venue.findMany({
      where,
      include: {
        matches: {
          where: format ? { format: { equals: format, mode: 'insensitive' } } : undefined,
          select: {
            id: true,
            format: true,
            innings: { select: { totalRuns: true } },
          },
        },
      },
    });

    const enriched = venues.map((v) => {
      const formats = Array.from(new Set(v.matches.map((m) => m.format))).sort();
      const scores = v.matches.flatMap((m) => m.innings.map((i) => i.totalRuns));
      return {
        id: v.id,
        name: v.name,
        city: v.city,
        country: v.country,
        latitude: v.latitude,
        longitude: v.longitude,
        coordinateSource: v.coordinateSource,
        capacity: v.capacity,
        floodlight: v.floodlight,
        _count: { matches: v.matches.length },
        totalMatches: v.matches.length,
        availableFormats: formats,
        avgScore: this.avg(scores),
        highestScore: scores.length > 0 ? Math.max(...scores) : null,
      };
    });

    const sort = params.sort || 'matches';
    enriched.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'avgScore') return (b.avgScore ?? -1) - (a.avgScore ?? -1);
      if (sort === 'highestScore') return (b.highestScore ?? -1) - (a.highestScore ?? -1);
      return b.totalMatches - a.totalMatches || a.name.localeCompare(b.name);
    });

    const total = enriched.length;
    const start = (page - 1) * limit;
    return {
      data: enriched.slice(start, start + limit),
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async findOne(venueId: number) {
    const venue = await this.ensureVenue(venueId);
    const matches = await this.prisma.match.findMany({
      where: { venueId },
      select: {
        id: true,
        format: true,
        isLive: true,
        matchStatus: true,
        resultType: true,
        winnerId: true,
        matchDate: true,
        innings: { select: { inningsNumber: true } },
      },
      orderBy: { matchDate: 'desc' },
    });

    const completedMatches = matches.filter((m) => this.isCompletedMatch(m)).length;
    const formats = Array.from(new Set(matches.map((m) => m.format))).sort();
    const dates = matches.map((m) => m.matchDate.toISOString().slice(0, 10));

    return {
      venue,
      totalMatches: matches.length,
      completedMatches,
      incompleteMatches: matches.length - completedMatches,
      availableFormats: formats,
      dateRange: dates.length > 0 ? { earliest: dates[dates.length - 1], latest: dates[0] } : null,
      dataSourceAttribution: 'Cricsheet (ODC-BY 1.0) historical match records',
    };
  }

  async getStatistics(venueId: number, filters: VenueFilterParams = {}) {
    const venue = await this.ensureVenue(venueId);
    const matches = await this.prisma.match.findMany({
      where: this.buildMatchWhere(venueId, filters),
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: {
            inningsNumber: true,
            battingTeamId: true,
            totalRuns: true,
            totalWickets: true,
            legalBalls: true,
            oversBowled: true,
          },
        },
      },
    });

    const computeBucket = (subset: typeof matches) => {
      const completed = subset.filter((m) => this.isCompletedMatch(m));
      const allInnings = completed.flatMap((m) => m.innings);
      const firstInnings = completed.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 1));
      const secondInnings = completed.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 2));

      let battingFirstWins = 0;
      let chasingWins = 0;
      let ties = 0;
      let draws = 0;
      let noResults = 0;
      const successfulChases: number[] = [];
      const defendedFirstInnings: number[] = [];

      for (const m of completed) {
        const outcome = this.classifyMatchOutcome(m);
        if (outcome === 'bat_first_win') {
          battingFirstWins++;
          const inn1 = m.innings.find((i) => i.inningsNumber === 1);
          if (inn1) defendedFirstInnings.push(inn1.totalRuns);
        } else if (outcome === 'chasing_win') {
          chasingWins++;
          const inn2 = m.innings.find((i) => i.inningsNumber === 2);
          if (inn2) successfulChases.push(inn2.totalRuns);
        } else if (outcome === 'tie') {
          ties++;
        } else if (outcome === 'draw') {
          draws++;
        } else if (outcome === 'no_result') {
          noResults++;
        }
      }

      const decided = battingFirstWins + chasingWins;
      const totalRunsScored = allInnings.reduce((s, i) => s + i.totalRuns, 0);
      const totalWicketsTaken = allInnings.reduce((s, i) => s + i.totalWickets, 0);
      const totalBalls = allInnings.reduce((s, i) => s + this.resolveLegalBalls(i.legalBalls, i.oversBowled), 0);

      const completedInningsScores = allInnings.map((i) => i.totalRuns);
      const firstInnScores = firstInnings.map((i) => i.totalRuns);
      const secondInnScores = secondInnings.map((i) => i.totalRuns);

      return {
        totalMatches: subset.length,
        completedMatches: completed.length,
        incompleteMatches: subset.length - completed.length,
        totalInnings: allInnings.length,
        avgFirstInningsScore: this.avg(firstInnScores),
        avgSecondInningsScore: this.avg(secondInnScores),
        highestTeamTotal: completedInningsScores.length > 0 ? Math.max(...completedInningsScores) : null,
        lowestTeamTotal: completedInningsScores.length > 0 ? Math.min(...completedInningsScores) : null,
        avgRunsPerInnings: this.avg(completedInningsScores),
        avgWicketsPerInnings: this.avg(allInnings.map((i) => i.totalWickets)),
        avgRunRate: totalBalls > 0 ? Number(((totalRunsScored * 6) / totalBalls).toFixed(2)) : null,
        totalRunsScored,
        totalWicketsTaken,
        battingFirstWins,
        chasingWins,
        ties,
        draws,
        noResults,
        battingFirstWinPct: decided > 0 ? Number(((battingFirstWins / decided) * 100).toFixed(1)) : null,
        chasingWinPct: decided > 0 ? Number(((chasingWins / decided) * 100).toFixed(1)) : null,
        avgFirstInningsWinningScore: this.avg(defendedFirstInnings),
        avgSuccessfulChase: this.avg(successfulChases),
        highestSuccessfulChase: successfulChases.length > 0 ? Math.max(...successfulChases) : null,
        lowestDefendedTotal: defendedFirstInnings.length > 0 ? Math.min(...defendedFirstInnings) : null,
      };
    };

    const byFormatMap = new Map<string, typeof matches>();
    for (const m of matches) {
      const list = byFormatMap.get(m.format) || [];
      list.push(m);
      byFormatMap.set(m.format, list);
    }

    const formatBreakdown = Array.from(byFormatMap.entries()).map(([fmt, list]) => ({
      format: fmt,
      ...computeBucket(list),
    }));

    const overall = computeBucket(matches);

    return {
      venue,
      appliedFormat: filters.format || 'all',
      ...overall,
      // Backward compatibility keys for existing callers
      avgInningsScore: overall.avgRunsPerInnings,
      highestInningsScore: overall.highestTeamTotal,
      lowestInningsScore: overall.lowestTeamTotal,
      formatBreakdown,
      methodologyNote:
        formatBreakdown.length > 1 && (!filters.format || filters.format === 'all')
          ? 'Multiple formats exist at this venue; inspect formatBreakdown so T20, ODI, and Test averages are not conflated.'
          : 'Statistics computed directly from imported PostgreSQL match and innings records.',
    };
  }

  async getBattingAnalytics(venueId: number, filters: VenueFilterParams = {}) {
    const venue = await this.ensureVenue(venueId);
    const matches = await this.prisma.match.findMany({
      where: this.buildMatchWhere(venueId, filters),
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: {
            inningsNumber: true,
            battingTeamId: true,
            totalRuns: true,
            totalWickets: true,
            legalBalls: true,
            oversBowled: true,
          },
        },
      },
    });

    const completed = matches.filter((m) => this.isCompletedMatch(m));
    const matchFormatById = new Map(completed.map((m) => [m.id, m.format]));
    const completedIds = completed.map((m) => m.id);

    const deliveries =
      completedIds.length > 0
        ? await this.prisma.matchDelivery.findMany({
            where: { matchId: { in: completedIds } },
            select: {
              matchId: true,
              inningsNumber: true,
              overNumber: true,
              runsBatter: true,
              runsTotal: true,
              wideRuns: true,
              noballRuns: true,
              isWicket: true,
            },
          })
        : [];

    const allInnings = completed.flatMap((m) => m.innings);
    const firstInnings = completed.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 1));
    const secondInnings = completed.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 2));

    const successfulChases: number[] = [];
    for (const m of completed) {
      if (this.classifyMatchOutcome(m) === 'chasing_win') {
        const inn2 = m.innings.find((i) => i.inningsNumber === 2);
        if (inn2) successfulChases.push(inn2.totalRuns);
      }
    }

    const totalRuns = allInnings.reduce((s, i) => s + i.totalRuns, 0);
    const totalBalls = allInnings.reduce((s, i) => s + this.resolveLegalBalls(i.legalBalls, i.oversBowled), 0);
    const fours = deliveries.filter((d) => d.runsBatter === 4).length;
    const sixes = deliveries.filter((d) => d.runsBatter === 6).length;
    const legalDeliveries = deliveries.filter((d) => d.wideRuns === 0 && d.noballRuns === 0);
    const dotBalls = legalDeliveries.filter((d) => d.runsTotal === 0).length;

    const effectiveFormat =
      filters.format && filters.format !== 'all'
        ? filters.format
        : completed[0]?.format || 'T20';

    const phaseAcc = {
      powerplay: { runs: 0, wickets: 0, legalBalls: 0, boundaries: 0 },
      middle: { runs: 0, wickets: 0, legalBalls: 0, boundaries: 0 },
      death: { runs: 0, wickets: 0, legalBalls: 0, boundaries: 0 },
    };

    for (const d of deliveries) {
      const fmt = matchFormatById.get(d.matchId) || effectiveFormat;
      const phase = this.getPhaseForFormat(fmt, d.overNumber);
      phaseAcc[phase].runs += d.runsTotal;
      if (d.isWicket) phaseAcc[phase].wickets += 1;
      if (d.wideRuns === 0 && d.noballRuns === 0) phaseAcc[phase].legalBalls += 1;
      if (d.runsBatter === 4 || d.runsBatter === 6) phaseAcc[phase].boundaries += 1;
    }

    const formatPhase = (p: { runs: number; wickets: number; legalBalls: number; boundaries: number }) => ({
      runs: p.runs,
      wickets: p.wickets,
      legalBalls: p.legalBalls,
      runRate: p.legalBalls > 0 ? Number(((p.runs * 6) / p.legalBalls).toFixed(2)) : null,
      avgRunsPerMatch: completed.length > 0 ? Number((p.runs / completed.length).toFixed(2)) : null,
      boundaryPct: p.legalBalls > 0 ? Number(((p.boundaries / p.legalBalls) * 100).toFixed(1)) : null,
    });

    const buckets = this.getDistributionBuckets(effectiveFormat);
    const scoringDistribution = buckets.map((b) => ({
      range: b.label,
      inningsCount: allInnings.filter((i) => i.totalRuns >= b.min && i.totalRuns <= b.max).length,
    }));

    const avgFirst = this.avg(firstInnings.map((i) => i.totalRuns));
    const avgSecond = this.avg(secondInnings.map((i) => i.totalRuns));
    const avgRR = totalBalls > 0 ? Number(((totalRuns * 6) / totalBalls).toFixed(2)) : null;

    let tendencyLabel = 'Insufficient Sample';
    let tendencyExplanation = `Only ${completed.length} completed matches in the selected filter; at least 5 completed matches in a single format are required for a historical scoring tendency label.`;
    if (completed.length >= 5 && filters.format && filters.format !== 'all' && avgRR !== null) {
      if (effectiveFormat.toLowerCase() === 't20') {
        if (avgRR >= 8.2) tendencyLabel = 'Historically High-Scoring (T20)';
        else if (avgRR <= 6.8) tendencyLabel = 'Historically Bowler-Assisting / Lower-Scoring (T20)';
        else tendencyLabel = 'Historically Balanced (T20)';
      } else if (effectiveFormat.toLowerCase() === 'odi') {
        if (avgRR >= 5.6) tendencyLabel = 'Historically High-Scoring (ODI)';
        else if (avgRR <= 4.7) tendencyLabel = 'Historically Lower-Scoring (ODI)';
        else tendencyLabel = 'Historically Balanced (ODI)';
      } else {
        tendencyLabel = 'Historical Statistical Profile';
      }
      tendencyExplanation = `Derived from ${completed.length} completed ${effectiveFormat} matches (${allInnings.length} innings) with an overall run rate of ${avgRR} RPO. This is a historical statistical tendency, not an official pitch inspection report.`;
    }

    return {
      venue,
      matchesSampled: completed.length,
      inningsSampled: allInnings.length,
      deliveriesSampled: deliveries.length,
      avgFirstInningsScore: avgFirst,
      avgSecondInningsScore: avgSecond,
      highestFirstInningsTotal: firstInnings.length > 0 ? Math.max(...firstInnings.map((i) => i.totalRuns)) : null,
      highestSuccessfulChase: successfulChases.length > 0 ? Math.max(...successfulChases) : null,
      lowestCompletedTotal: allInnings.length > 0 ? Math.min(...allInnings.map((i) => i.totalRuns)) : null,
      avgRunRate: avgRR,
      runsPerOver: avgRR,
      foursTotal: deliveries.length > 0 ? fours : null,
      sixesTotal: deliveries.length > 0 ? sixes : null,
      foursPerInnings: deliveries.length > 0 && allInnings.length > 0 ? Number((fours / allInnings.length).toFixed(2)) : null,
      sixesPerInnings: deliveries.length > 0 && allInnings.length > 0 ? Number((sixes / allInnings.length).toFixed(2)) : null,
      dotBallPct: legalDeliveries.length > 0 ? Number(((dotBalls / legalDeliveries.length) * 100).toFixed(1)) : null,
      avgWicketsLost: this.avg(allInnings.map((i) => i.totalWickets)),
      phaseDefinitions: this.getPhaseDefinitions(effectiveFormat),
      phases: {
        powerplay: formatPhase(phaseAcc.powerplay),
        middle: formatPhase(phaseAcc.middle),
        death: formatPhase(phaseAcc.death),
      },
      scoringDistribution,
      historicalTendency: {
        title: 'Historical Scoring & Bowling Tendencies',
        classification: tendencyLabel,
        explanation: tendencyExplanation,
        isVerifiedPitchReport: false,
      },
    };
  }

  async getBowlingAnalytics(venueId: number, filters: VenueFilterParams = {}) {
    const venue = await this.ensureVenue(venueId);
    const matches = await this.prisma.match.findMany({
      where: this.buildMatchWhere(venueId, filters),
      include: {
        innings: {
          select: { totalRuns: true, totalWickets: true, legalBalls: true, oversBowled: true },
        },
      },
    });
    const completed = matches.filter((m) => this.isCompletedMatch(m));
    const matchFormatById = new Map(completed.map((m) => [m.id, m.format]));
    const completedIds = completed.map((m) => m.id);

    const deliveries =
      completedIds.length > 0
        ? await this.prisma.matchDelivery.findMany({
            where: { matchId: { in: completedIds } },
            select: {
              matchId: true,
              overNumber: true,
              runsTotal: true,
              runsBatter: true,
              runsExtras: true,
              wideRuns: true,
              noballRuns: true,
              isWicket: true,
              wicketKind: true,
            },
          })
        : [];

    const allInnings = completed.flatMap((m) => m.innings);
    const totalRunsConceded =
      deliveries.length > 0
        ? deliveries.reduce((s, d) => s + d.runsTotal, 0)
        : allInnings.reduce((s, i) => s + i.totalRuns, 0);
    const legalDeliveries = deliveries.filter((d) => d.wideRuns === 0 && d.noballRuns === 0);
    const totalLegalBalls =
      legalDeliveries.length > 0
        ? legalDeliveries.length
        : allInnings.reduce((s, i) => s + this.resolveLegalBalls(i.legalBalls, i.oversBowled), 0);

    const totalWickets =
      deliveries.length > 0
        ? deliveries.filter((d) => d.isWicket).length
        : allInnings.reduce((s, i) => s + i.totalWickets, 0);

    const bowlerWickets = deliveries.filter(
      (d) => d.isWicket && !NON_BOWLER_DISMISSALS.has((d.wicketKind || '').toLowerCase()),
    ).length;

    const dotBalls = legalDeliveries.filter((d) => d.runsTotal === 0).length;
    const boundaries = deliveries.filter((d) => d.runsBatter === 4 || d.runsBatter === 6).length;
    const extrasConceded = deliveries.reduce((s, d) => s + d.runsExtras, 0);

    const effectiveFormat =
      filters.format && filters.format !== 'all' ? filters.format : completed[0]?.format || 'T20';

    const phaseAcc = {
      powerplay: { runs: 0, wickets: 0, bowlerWickets: 0, legalBalls: 0, dots: 0, boundaries: 0 },
      middle: { runs: 0, wickets: 0, bowlerWickets: 0, legalBalls: 0, dots: 0, boundaries: 0 },
      death: { runs: 0, wickets: 0, bowlerWickets: 0, legalBalls: 0, dots: 0, boundaries: 0 },
    };

    const dismissalCounts = new Map<string, number>();

    for (const d of deliveries) {
      const fmt = matchFormatById.get(d.matchId) || effectiveFormat;
      const phase = this.getPhaseForFormat(fmt, d.overNumber);
      phaseAcc[phase].runs += d.runsTotal;
      if (d.wideRuns === 0 && d.noballRuns === 0) {
        phaseAcc[phase].legalBalls += 1;
        if (d.runsTotal === 0) phaseAcc[phase].dots += 1;
      }
      if (d.runsBatter === 4 || d.runsBatter === 6) phaseAcc[phase].boundaries += 1;
      if (d.isWicket) {
        phaseAcc[phase].wickets += 1;
        const kind = (d.wicketKind || 'unknown').toLowerCase();
        dismissalCounts.set(kind, (dismissalCounts.get(kind) || 0) + 1);
        if (!NON_BOWLER_DISMISSALS.has(kind)) {
          phaseAcc[phase].bowlerWickets += 1;
        }
      }
    }

    const formatPhase = (p: typeof phaseAcc.powerplay) => ({
      runsConceded: p.runs,
      wickets: p.wickets,
      bowlerWickets: p.bowlerWickets,
      legalBalls: p.legalBalls,
      economy: p.legalBalls > 0 ? Number(((p.runs * 6) / p.legalBalls).toFixed(2)) : null,
      dotBallPct: p.legalBalls > 0 ? Number(((p.dots / p.legalBalls) * 100).toFixed(1)) : null,
      boundaryFrequencyPct: p.legalBalls > 0 ? Number(((p.boundaries / p.legalBalls) * 100).toFixed(1)) : null,
    });

    const dismissalDistribution = Array.from(dismissalCounts.entries())
      .map(([kind, count]) => ({
        kind,
        count,
        creditedToBowler: !NON_BOWLER_DISMISSALS.has(kind),
      }))
      .sort((a, b) => b.count - a.count);

    return {
      venue,
      matchesSampled: completed.length,
      inningsSampled: allInnings.length,
      deliveriesSampled: deliveries.length,
      avgWicketsPerInnings: this.avg(allInnings.map((i) => i.totalWickets)),
      avgEconomy: totalLegalBalls > 0 ? Number(((totalRunsConceded * 6) / totalLegalBalls).toFixed(2)) : null,
      avgStrikeRate: bowlerWickets > 0 && totalLegalBalls > 0 ? Number((totalLegalBalls / bowlerWickets).toFixed(1)) : null,
      totalWickets,
      bowlerWickets: deliveries.length > 0 ? bowlerWickets : null,
      dotBallPct: legalDeliveries.length > 0 ? Number(((dotBalls / legalDeliveries.length) * 100).toFixed(1)) : null,
      runsConceded: totalRunsConceded,
      extrasConceded: deliveries.length > 0 ? extrasConceded : null,
      boundaryFrequencyPct: legalDeliveries.length > 0 ? Number(((boundaries / legalDeliveries.length) * 100).toFixed(1)) : null,
      phaseDefinitions: this.getPhaseDefinitions(effectiveFormat),
      phases: {
        powerplay: formatPhase(phaseAcc.powerplay),
        middle: formatPhase(phaseAcc.middle),
        death: formatPhase(phaseAcc.death),
      },
      dismissalDistribution,
    };
  }

  async getVenueMatches(venueId: number, filters: VenueFilterParams = {}, page = 1, limit = 20) {
    await this.ensureVenue(venueId);
    const p = Math.max(1, page);
    const l = Math.min(100, Math.max(1, limit));
    const where = this.buildMatchWhere(venueId, filters);

    const [total, items] = await this.prisma.$transaction([
      this.prisma.match.count({ where }),
      this.prisma.match.findMany({
        where,
        skip: (p - 1) * l,
        take: l,
        orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
        include: {
          competition: { select: { id: true, name: true } },
          season: { select: { id: true, label: true } },
          team1: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          team2: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          winner: { select: { id: true, name: true } },
          innings: {
            orderBy: { inningsNumber: 'asc' },
            select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true, oversBowled: true },
          },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page: p, limit: l, totalPages: Math.max(1, Math.ceil(total / l)) },
    };
  }

  async getVenueInnings(venueId: number, filters: VenueFilterParams = {}, page = 1, limit = 30) {
    await this.ensureVenue(venueId);
    const p = Math.max(1, page);
    const l = Math.min(100, Math.max(1, limit));
    const matchWhere = this.buildMatchWhere(venueId, filters);

    const [total, items] = await this.prisma.$transaction([
      this.prisma.matchInnings.count({ where: { match: matchWhere } }),
      this.prisma.matchInnings.findMany({
        where: { match: matchWhere },
        skip: (p - 1) * l,
        take: l,
        orderBy: [{ match: { matchDate: 'desc' } }, { inningsNumber: 'asc' }],
        include: {
          battingTeam: { select: { id: true, name: true, shortName: true } },
          bowlingTeam: { select: { id: true, name: true, shortName: true } },
          match: {
            select: {
              id: true,
              format: true,
              matchDate: true,
              competition: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    return {
      data: items.map((inn) => {
        const balls = this.resolveLegalBalls(inn.legalBalls, inn.oversBowled);
        return {
          ...inn,
          runRate: balls > 0 ? Number(((inn.totalRuns * 6) / balls).toFixed(2)) : null,
        };
      }),
      meta: { total, page: p, limit: l, totalPages: Math.max(1, Math.ceil(total / l)) },
    };
  }

  async getTeamPerformance(venueId: number, filters: VenueFilterParams = {}) {
    const venue = await this.ensureVenue(venueId);
    const matches = await this.prisma.match.findMany({
      where: this.buildMatchWhere(venueId, filters),
      orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
      include: {
        team1: { select: { id: true, name: true, shortName: true, logoUrl: true } },
        team2: { select: { id: true, name: true, shortName: true, logoUrl: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: { inningsNumber: true, battingTeamId: true, totalRuns: true },
        },
      },
    });

    type Acc = {
      team: { id: number; name: string; shortName: string | null; logoUrl: string | null };
      matchesPlayed: number;
      wins: number;
      losses: number;
      ties: number;
      draws: number;
      noResults: number;
      battingFirstWins: number;
      chasingWins: number;
      scores: number[];
      recentResults: string[];
    };

    const map = new Map<number, Acc>();
    const getAcc = (t: { id: number; name: string; shortName: string | null; logoUrl: string | null }) => {
      let a = map.get(t.id);
      if (!a) {
        a = {
          team: t,
          matchesPlayed: 0,
          wins: 0,
          losses: 0,
          ties: 0,
          draws: 0,
          noResults: 0,
          battingFirstWins: 0,
          chasingWins: 0,
          scores: [],
          recentResults: [],
        };
        map.set(t.id, a);
      }
      return a;
    };

    for (const m of matches) {
      if (!this.isCompletedMatch(m)) continue;
      const a1 = getAcc(m.team1);
      const a2 = getAcc(m.team2);
      a1.matchesPlayed++;
      a2.matchesPlayed++;

      for (const inn of m.innings) {
        if (inn.battingTeamId === m.team1Id) a1.scores.push(inn.totalRuns);
        else if (inn.battingTeamId === m.team2Id) a2.scores.push(inn.totalRuns);
      }

      const outcome = this.classifyMatchOutcome(m);
      if (outcome === 'tie') {
        a1.ties++;
        a2.ties++;
        a1.recentResults.push('T');
        a2.recentResults.push('T');
      } else if (outcome === 'draw') {
        a1.draws++;
        a2.draws++;
        a1.recentResults.push('D');
        a2.recentResults.push('D');
      } else if (outcome === 'no_result' || !m.winnerId) {
        a1.noResults++;
        a2.noResults++;
        a1.recentResults.push('NR');
        a2.recentResults.push('NR');
      } else if (m.winnerId === m.team1Id) {
        a1.wins++;
        a2.losses++;
        a1.recentResults.push('W');
        a2.recentResults.push('L');
        if (outcome === 'bat_first_win') a1.battingFirstWins++;
        else if (outcome === 'chasing_win') a1.chasingWins++;
      } else if (m.winnerId === m.team2Id) {
        a2.wins++;
        a1.losses++;
        a2.recentResults.push('W');
        a1.recentResults.push('L');
        if (outcome === 'bat_first_win') a2.battingFirstWins++;
        else if (outcome === 'chasing_win') a2.chasingWins++;
      }
    }

    const teams = Array.from(map.values())
      .map((a) => {
        const decided = a.wins + a.losses;
        return {
          team: a.team,
          matchesPlayed: a.matchesPlayed,
          wins: a.wins,
          losses: a.losses,
          ties: a.ties,
          draws: a.draws,
          noResults: a.noResults,
          winPct: decided > 0 ? Number(((a.wins / decided) * 100).toFixed(1)) : null,
          avgScore: this.avg(a.scores),
          highestScore: a.scores.length > 0 ? Math.max(...a.scores) : null,
          battingFirstWins: a.battingFirstWins,
          chasingWins: a.chasingWins,
          recentForm: a.recentResults.slice(0, 5),
        };
      })
      .sort((a, b) => b.wins - a.wins || b.matchesPlayed - a.matchesPlayed);

    return { venue, teams };
  }

  async getVenueHeadToHead(venueId: number, team1Id: number, team2Id: number, filters: VenueFilterParams = {}) {
    if (!team1Id || !team2Id) {
      throw new BadRequestException('team1Id and team2Id are required');
    }
    const venue = await this.ensureVenue(venueId);
    const [team1, team2] = await Promise.all([
      this.prisma.team.findUnique({ where: { id: team1Id }, select: { id: true, name: true, shortName: true, logoUrl: true } }),
      this.prisma.team.findUnique({ where: { id: team2Id }, select: { id: true, name: true, shortName: true, logoUrl: true } }),
    ]);
    if (!team1 || !team2) throw new NotFoundException('Team not found');

    const baseWhere = this.buildMatchWhere(venueId, { ...filters, teamId: undefined });
    const matches = await this.prisma.match.findMany({
      where: {
        ...baseWhere,
        OR: [
          { team1Id, team2Id },
          { team1Id: team2Id, team2Id: team1Id },
        ],
      },
      orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
      include: {
        innings: { orderBy: { inningsNumber: 'asc' }, select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true } },
        winner: { select: { id: true, name: true } },
      },
    });

    const completed = matches.filter((m) => this.isCompletedMatch(m));
    let team1Wins = 0;
    let team2Wins = 0;
    let ties = 0;
    let noResults = 0;
    const t1Scores: number[] = [];
    const t2Scores: number[] = [];

    for (const m of completed) {
      for (const inn of m.innings) {
        if (inn.battingTeamId === team1Id) t1Scores.push(inn.totalRuns);
        if (inn.battingTeamId === team2Id) t2Scores.push(inn.totalRuns);
      }
      const outcome = this.classifyMatchOutcome(m);
      if (outcome === 'tie') ties++;
      else if (outcome === 'no_result' || outcome === 'draw' || !m.winnerId) noResults++;
      else if (m.winnerId === team1Id) team1Wins++;
      else if (m.winnerId === team2Id) team2Wins++;
    }

    return {
      venue,
      team1,
      team2,
      totalMatches: completed.length,
      team1Wins,
      team2Wins,
      ties,
      noResults,
      team1AvgScore: this.avg(t1Scores),
      team2AvgScore: this.avg(t2Scores),
      recentMatches: completed.slice(0, 10),
    };
  }

  async getTrends(venueId: number, filters: VenueFilterParams = {}) {
    const venue = await this.ensureVenue(venueId);
    const matches = await this.prisma.match.findMany({
      where: this.buildMatchWhere(venueId, filters),
      orderBy: [{ matchDate: 'asc' }, { id: 'asc' }],
      include: {
        competition: { select: { id: true, name: true } },
        season: { select: { id: true, label: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true, legalBalls: true, oversBowled: true },
        },
      },
    });

    const completed = matches.filter((m) => this.isCompletedMatch(m));

    const groupStats = (keyFn: (m: (typeof completed)[number]) => string) => {
      const map = new Map<string, typeof completed>();
      for (const m of completed) {
        const key = keyFn(m);
        const list = map.get(key) || [];
        list.push(m);
        map.set(key, list);
      }
      return Array.from(map.entries()).map(([label, list]) => {
        const inn1 = list.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 1));
        const inn2 = list.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 2));
        const allInn = list.flatMap((m) => m.innings);
        const totalRuns = allInn.reduce((s, i) => s + i.totalRuns, 0);
        const totalBalls = allInn.reduce((s, i) => s + this.resolveLegalBalls(i.legalBalls, i.oversBowled), 0);
        let batFirstWins = 0;
        let chasingWins = 0;
        for (const m of list) {
          const o = this.classifyMatchOutcome(m);
          if (o === 'bat_first_win') batFirstWins++;
          else if (o === 'chasing_win') chasingWins++;
        }
        return {
          label,
          matches: list.length,
          avgFirstInnings: this.avg(inn1.map((i) => i.totalRuns)),
          avgSecondInnings: this.avg(inn2.map((i) => i.totalRuns)),
          avgWickets: this.avg(allInn.map((i) => i.totalWickets)),
          avgRunRate: totalBalls > 0 ? Number(((totalRuns * 6) / totalBalls).toFixed(2)) : null,
          battingFirstWins: batFirstWins,
          chasingWins,
        };
      });
    };

    const byYear = groupStats((m) => String(m.matchDate.getUTCFullYear())).sort((a, b) => a.label.localeCompare(b.label));
    const bySeason = groupStats((m) => m.season?.label || String(m.matchDate.getUTCFullYear()));
    const byCompetition = groupStats((m) => m.competition?.name || 'Other / Bilateral').sort((a, b) => b.matches - a.matches);
    const byFormat = groupStats((m) => m.format);

    return {
      venue,
      totalCompletedMatches: completed.length,
      byYear,
      bySeason,
      byCompetition,
      byFormat,
    };
  }

  async getRankings(params: {
    format?: string;
    metric?: string;
    minMatches?: number;
    limit?: number;
  }) {
    const format = params.format && params.format !== 'all' ? params.format : 'T20';
    const metric = params.metric || 'avgScore';
    const minMatches = Math.max(1, params.minMatches ?? 5);
    const limit = Math.min(50, Math.max(1, params.limit ?? 15));

    const venues = await this.prisma.venue.findMany({
      include: {
        matches: {
          where: { format: { equals: format, mode: 'insensitive' } },
          include: {
            innings: {
              orderBy: { inningsNumber: 'asc' },
              select: { inningsNumber: true, battingTeamId: true, totalRuns: true, totalWickets: true, legalBalls: true, oversBowled: true },
            },
          },
        },
      },
    });

    const rows = venues
      .map((v) => {
        const completed = v.matches.filter((m) => this.isCompletedMatch(m));
        if (completed.length < minMatches) return null;

        const allInn = completed.flatMap((m) => m.innings);
        const inn1 = completed.flatMap((m) => m.innings.filter((i) => i.inningsNumber === 1));
        const totalRuns = allInn.reduce((s, i) => s + i.totalRuns, 0);
        const totalBalls = allInn.reduce((s, i) => s + this.resolveLegalBalls(i.legalBalls, i.oversBowled), 0);
        let batFirstWins = 0;
        let chasingWins = 0;
        const chases: number[] = [];

        for (const m of completed) {
          const o = this.classifyMatchOutcome(m);
          if (o === 'bat_first_win') batFirstWins++;
          else if (o === 'chasing_win') {
            chasingWins++;
            const i2 = m.innings.find((i) => i.inningsNumber === 2);
            if (i2) chases.push(i2.totalRuns);
          }
        }
        const decided = batFirstWins + chasingWins;

        return {
          venueId: v.id,
          name: v.name,
          city: v.city,
          country: v.country,
          format,
          matchesPlayed: completed.length,
          avgScore: this.avg(allInn.map((i) => i.totalRuns)),
          avgFirstInnings: this.avg(inn1.map((i) => i.totalRuns)),
          avgRunRate: totalBalls > 0 ? Number(((totalRuns * 6) / totalBalls).toFixed(2)) : null,
          highestChase: chases.length > 0 ? Math.max(...chases) : null,
          batFirstWinPct: decided > 0 ? Number(((batFirstWins / decided) * 100).toFixed(1)) : null,
          chaseWinPct: decided > 0 ? Number(((chasingWins / decided) * 100).toFixed(1)) : null,
          avgWickets: this.avg(allInn.map((i) => i.totalWickets)),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    rows.sort((a, b) => {
      switch (metric) {
        case 'matches':
          return b.matchesPlayed - a.matchesPlayed;
        case 'avgFirstInnings':
          return (b.avgFirstInnings ?? -1) - (a.avgFirstInnings ?? -1);
        case 'runRate':
          return (b.avgRunRate ?? -1) - (a.avgRunRate ?? -1);
        case 'highestChase':
          return (b.highestChase ?? -1) - (a.highestChase ?? -1);
        case 'batFirstWinPct':
          return (b.batFirstWinPct ?? -1) - (a.batFirstWinPct ?? -1);
        case 'chaseWinPct':
          return (b.chaseWinPct ?? -1) - (a.chaseWinPct ?? -1);
        case 'avgWickets':
          return (b.avgWickets ?? -1) - (a.avgWickets ?? -1);
        default:
          return (b.avgScore ?? -1) - (a.avgScore ?? -1);
      }
    });

    return {
      format,
      metric,
      minMatches,
      totalQualifiedVenues: rows.length,
      rankings: rows.slice(0, limit),
      disclaimer:
        'Rankings are computed strictly from imported Cricsheet PostgreSQL records within the selected format and qualification threshold — not official worldwide ICC rankings.',
    };
  }

  async getWeather(venueId: number) {
    const venue = await this.ensureVenue(venueId);

    const records = await this.prisma.matchWeather.findMany({
      where: { venueId },
      orderBy: { weatherDate: 'desc' },
      include: {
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
    });

    return {
      venue,
      disclaimer: 'External historical weather reanalysis (Open-Meteo), not official match observations.',
      records,
    };
  }
}
