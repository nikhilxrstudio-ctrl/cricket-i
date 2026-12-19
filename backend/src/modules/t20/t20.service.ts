import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { LiveMatchesService } from '../live-matches/live-matches.service';
import { AiProviderService } from '../ai-intelligence/ai-provider.service';
import { PredictionsService } from '../predictions/predictions.service';

export type T20Tab = 'live' | 'upcoming' | 'recent' | 'completed' | 'all';
export type T20Category = 'all' | 't20i' | 'ipl' | 'bbl' | 'psl' | 'cpl' | 'other';

@Injectable()
export class T20Service {
  constructor(
    private readonly prisma: PrismaService,
    private readonly liveMatchesService: LiveMatchesService,
    private readonly aiProvider: AiProviderService,
    private readonly predictionsService: PredictionsService,
  ) {}

  private buildCategoryWhere(category: T20Category): Prisma.MatchWhereInput {
    switch (category) {
      case 'ipl':
        return { competition: { name: { contains: 'Indian Premier League', mode: 'insensitive' } } };
      case 'bbl':
        return { competition: { name: { contains: 'Big Bash', mode: 'insensitive' } } };
      case 'psl':
        return { competition: { name: { contains: 'Pakistan Super League', mode: 'insensitive' } } };
      case 'cpl':
        return { competition: { name: { contains: 'Caribbean Premier League', mode: 'insensitive' } } };
      case 't20i':
        return {
          OR: [
            { competition: { name: { contains: 'T20 World Cup', mode: 'insensitive' } } },
            { competition: { name: { contains: 'T20I', mode: 'insensitive' } } },
            { competition: { name: { contains: 'tour of', mode: 'insensitive' } } },
          ],
        };
      case 'other':
        return {
          NOT: {
            OR: [
              { competition: { name: { contains: 'Indian Premier League', mode: 'insensitive' } } },
              { competition: { name: { contains: 'Big Bash', mode: 'insensitive' } } },
              { competition: { name: { contains: 'Pakistan Super League', mode: 'insensitive' } } },
              { competition: { name: { contains: 'Caribbean Premier League', mode: 'insensitive' } } },
              { competition: { name: { contains: 'T20 World Cup', mode: 'insensitive' } } },
              { competition: { name: { contains: 'T20I', mode: 'insensitive' } } },
              { competition: { name: { contains: 'tour of', mode: 'insensitive' } } },
            ],
          },
        };
      default:
        return {};
    }
  }

  private classifyCategory(competitionName?: string | null): string {
    const n = (competitionName || '').toLowerCase();
    if (n.includes('indian premier league')) return 'IPL';
    if (n.includes('big bash')) return 'BBL';
    if (n.includes('pakistan super league')) return 'PSL';
    if (n.includes('caribbean premier league')) return 'CPL';
    if (n.includes('t20 world cup') || n.includes('t20i') || n.includes('tour of')) return 'T20I';
    return 'Domestic / Franchise T20';
  }

  private buildTabWhere(tab: T20Tab): Prisma.MatchWhereInput {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const thirtyDaysAgo = new Date(today.getTime() - 30 * 86400_000);

    switch (tab) {
      case 'live':
        return { isLive: true };
      case 'upcoming':
        return {
          isLive: false,
          deliveries: { none: {} },
          OR: [{ matchDate: { gte: today } }, { matchStatus: { equals: 'SCHEDULED', mode: 'insensitive' } }],
        };
      case 'recent':
        return {
          isLive: false,
          deliveries: { some: {} },
          matchDate: { gte: thirtyDaysAgo },
        };
      case 'completed':
        return {
          isLive: false,
          deliveries: { some: {} },
        };
      default:
        return {};
    }
  }

  private resolveLegalBalls(legalBalls: number, oversBowled: unknown): number {
    if (legalBalls > 0) return legalBalls;
    const ov = Number(oversBowled ?? 0);
    if (!Number.isFinite(ov) || ov <= 0) return 0;
    const whole = Math.floor(ov);
    const part = Math.round((ov - whole) * 10);
    return whole * 6 + Math.min(part, 5);
  }

  async getSummary() {
    this.liveMatchesService.recordViewerActivity();
    const baseWhere: Prisma.MatchWhereInput = { format: { equals: 'T20', mode: 'insensitive' } };
    const [allCount, liveCount, upcomingCount, recentCount, completedCount, diagnostics] = await Promise.all([
      this.prisma.match.count({ where: baseWhere }),
      this.prisma.match.count({ where: { ...baseWhere, ...this.buildTabWhere('live') } }),
      this.prisma.match.count({ where: { ...baseWhere, ...this.buildTabWhere('upcoming') } }),
      this.prisma.match.count({ where: { ...baseWhere, ...this.buildTabWhere('recent') } }),
      this.prisma.match.count({ where: { ...baseWhere, ...this.buildTabWhere('completed') } }),
      this.liveMatchesService.getDiagnostics(),
    ]);

    return {
      counts: {
        all: allCount,
        live: liveCount,
        upcoming: upcomingCount,
        recent: recentCount,
        completed: completedCount,
      },
      dataSources: {
        crexStatus: {
          permitted: false,
          reason:
            'CREX (crex.com) has no official public API or self-serve partner feed and its Terms of Use prohibit automated scraping/redistribution.',
        },
        historicalSource: 'Cricsheet (ODC-BY 1.0) via PostgreSQL',
        liveProvider: diagnostics,
      },
    };
  }

  async getMatches(params: {
    tab?: T20Tab;
    category?: T20Category;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const tab = params.tab || 'all';
    if (tab === 'live') {
      this.liveMatchesService.recordViewerActivity();
    }
    const category = params.category || 'all';
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(50, Math.max(1, params.limit || 18));
    const skip = (page - 1) * limit;

    const searchClause: Prisma.MatchWhereInput = params.search?.trim()
      ? {
          OR: [
            { team1: { name: { contains: params.search.trim(), mode: 'insensitive' } } },
            { team2: { name: { contains: params.search.trim(), mode: 'insensitive' } } },
            { competition: { name: { contains: params.search.trim(), mode: 'insensitive' } } },
            { venue: { name: { contains: params.search.trim(), mode: 'insensitive' } } },
          ],
        }
      : {};

    const where: Prisma.MatchWhereInput = {
      format: { equals: 'T20', mode: 'insensitive' },
      ...this.buildTabWhere(tab),
      ...this.buildCategoryWhere(category),
      ...searchClause,
    };

    const orderBy: Prisma.MatchOrderByWithRelationInput[] =
      tab === 'upcoming' ? [{ matchDate: 'asc' }, { id: 'asc' }] : [{ isLive: 'desc' }, { matchDate: 'desc' }, { id: 'desc' }];

    const [total, items] = await this.prisma.$transaction([
      this.prisma.match.count({ where }),
      this.prisma.match.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          source: { select: { name: true } },
          competition: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true, city: true, country: true } },
          team1: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          team2: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          winner: { select: { id: true, name: true } },
          liveState: true,
          innings: {
            orderBy: { inningsNumber: 'asc' },
            select: {
              inningsNumber: true,
              battingTeamId: true,
              totalRuns: true,
              totalWickets: true,
              oversBowled: true,
              legalBalls: true,
            },
          },
        },
      }),
    ]);

    const mapped = items.map((m) => {
      const currentInn = m.innings.length > 0 ? m.innings[m.innings.length - 1] : null;
      const target = m.targetRuns ?? (m.innings.length >= 2 ? m.innings[0].totalRuns + 1 : null);
      let requiredRunRate: number | null = null;
      const effBalls = currentInn ? this.resolveLegalBalls(currentInn.legalBalls, currentInn.oversBowled) : 0;
      if (requiredRunRate === null && m.isLive && target && currentInn && currentInn.inningsNumber === 2) {
        const ballsRem = Math.max(0, 120 - effBalls);
        const runsRem = Math.max(0, target - currentInn.totalRuns);
        if (ballsRem > 0) requiredRunRate = Number(((runsRem * 6) / ballsRem).toFixed(2));
      }

      const currentInnRunRate =
        currentInn && effBalls > 0 ? Number(((currentInn.totalRuns * 6) / effBalls).toFixed(2)) : null;

      return {
        id: m.id,
        externalMatchId: m.externalMatchId,
        sourceName: m.source.name,
        category: this.classifyCategory(m.competition?.name),
        competition: m.competition?.name || 'T20 Match',
        format: m.format,
        matchDate: m.matchDate.toISOString().slice(0, 10),
        startDatetime: m.startDatetime,
        isLive: m.isLive,
        matchStatus: m.matchStatus || (m.isLive ? 'LIVE' : m.innings.length > 0 ? 'COMPLETED' : 'SCHEDULED'),
        resultType: m.resultType,
        winMarginRuns: m.winMarginRuns,
        winMarginWickets: m.winMarginWickets,
        team1: m.team1,
        team2: m.team2,
        winner: m.winner,
        venue: m.venue,
        currentInningsNumber: m.currentInningsNumber || currentInn?.inningsNumber || null,
        targetRuns: target,
        currentRunRate: currentInnRunRate,
        requiredRunRate,
        liveNote: m.liveNote,
        innings: m.innings,
      };
    });

    return {
      data: mapped,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async getMatchCenter(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        source: { select: { name: true } },
        competition: { select: { id: true, name: true } },
        season: { select: { label: true } },
        venue: true,
        team1: true,
        team2: true,
        tossWinner: { select: { id: true, name: true } },
        winner: { select: { id: true, name: true } },
        liveState: true,
        innings: {
          orderBy: { inningsNumber: 'asc' },
          include: {
            battingTeam: { select: { id: true, name: true, shortName: true, logoUrl: true } },
            bowlingTeam: { select: { id: true, name: true, shortName: true, logoUrl: true } },
            battingCards: {
              orderBy: { battingPosition: 'asc' },
              include: {
                player: { select: { id: true, name: true, fullName: true, imageUrl: true } },
                bowler: { select: { id: true, name: true, fullName: true } },
              },
            },
            bowlingCards: {
              orderBy: [{ wickets: 'desc' }, { economy: 'asc' }],
              include: {
                player: { select: { id: true, name: true, fullName: true, imageUrl: true } },
              },
            },
          },
        },
      },
    });

    if (!match) {
      throw new NotFoundException(`T20 match ${matchId} not found`);
    }
    if (match.isLive) {
      this.liveMatchesService.recordViewerActivity();
    }

    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId },
      orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      include: {
        batter: { select: { id: true, name: true, fullName: true } },
        bowler: { select: { id: true, name: true, fullName: true } },
        playerOut: { select: { id: true, name: true, fullName: true } },
      },
    });

    // Group deliveries by innings & over with running score
    const oversByInnings: Record<
      number,
      Array<{
        overNumber: number;
        overRuns: number;
        overWickets: number;
        bowlerName: string;
        deliveries: Array<{
          id: string;
          inningsNumber: number;
          overNumber: number;
          deliveryNumber: number;
          ballLabel: string;
          batterName: string;
          bowlerName: string;
          runsBatter: number;
          runsExtras: number;
          runsTotal: number;
          isLegalDelivery: boolean;
          isWicket: boolean;
          wicketKind: string | null;
          playerOutName: string | null;
          wideRuns: number;
          noballRuns: number;
          byeRuns: number;
          legbyeRuns: number;
          eventLabel: string;
          runningScore: string;
          commentary: string;
        }>;
      }>
    > = {};

    const runningTotals: Record<number, { runs: number; wickets: number }> = {};
    const overGroups = new Map<string, typeof oversByInnings[number][number]>();

    for (const d of deliveries) {
      if (!runningTotals[d.inningsNumber]) {
        runningTotals[d.inningsNumber] = { runs: 0, wickets: 0 };
      }
      runningTotals[d.inningsNumber].runs += d.runsTotal;
      if (d.isWicket) runningTotals[d.inningsNumber].wickets += 1;

      const key = `${d.inningsNumber}:${d.overNumber}`;
      if (!overGroups.has(key)) {
        overGroups.set(key, {
          overNumber: d.overNumber,
          overRuns: 0,
          overWickets: 0,
          bowlerName: d.bowler.fullName || d.bowler.name,
          deliveries: [],
        });
      }
      const grp = overGroups.get(key)!;
      grp.overRuns += d.runsTotal;
      if (d.isWicket) grp.overWickets += 1;

      const batterName = d.batter.fullName || d.batter.name;
      const bowlerName = d.bowler.fullName || d.bowler.name;
      const ballNum = d.legalBallNumber ?? d.deliveryNumber;
      const ballLabel = `${d.overNumber}.${ballNum}`;

      let eventLabel = `${d.runsTotal} run${d.runsTotal === 1 ? '' : 's'}`;
      if (d.isWicket) eventLabel = 'WICKET';
      else if (d.wideRuns > 0) eventLabel = d.wideRuns > 1 ? `WIDE +${d.wideRuns - 1}` : 'WIDE';
      else if (d.noballRuns > 0) eventLabel = 'NO BALL';
      else if (d.runsBatter === 6) eventLabel = 'SIX';
      else if (d.runsBatter === 4) eventLabel = 'FOUR';
      else if (d.runsTotal === 0) eventLabel = 'Dot Ball';

      const runningScore = `${runningTotals[d.inningsNumber].runs}/${runningTotals[d.inningsNumber].wickets}`;
      const commentary =
        d.commentary ||
        `${ballLabel} — ${bowlerName} to ${batterName} — ${eventLabel}${d.wicketKind ? ` (${d.wicketKind})` : ''}`;

      grp.deliveries.push({
        id: d.id.toString(),
        inningsNumber: d.inningsNumber,
        overNumber: d.overNumber,
        deliveryNumber: d.deliveryNumber,
        ballLabel,
        batterName,
        bowlerName,
        runsBatter: d.runsBatter,
        runsExtras: d.runsExtras,
        runsTotal: d.runsTotal,
        isLegalDelivery: d.isLegalDelivery,
        isWicket: d.isWicket,
        wicketKind: d.wicketKind,
        playerOutName: d.playerOut ? d.playerOut.fullName || d.playerOut.name : null,
        wideRuns: d.wideRuns,
        noballRuns: d.noballRuns,
        byeRuns: d.byeRuns,
        legbyeRuns: d.legbyeRuns,
        eventLabel,
        runningScore,
        commentary,
      });
    }

    for (const [key, grp] of overGroups.entries()) {
      const innNum = Number(key.split(':')[0]);
      if (!oversByInnings[innNum]) oversByInnings[innNum] = [];
      oversByInnings[innNum].push(grp);
    }

    const latestDelivery =
      deliveries.length > 0
        ? (() => {
            const last = deliveries[deliveries.length - 1];
            const innOvers = oversByInnings[last.inningsNumber] || [];
            const lastOver = innOvers[innOvers.length - 1];
            return lastOver?.deliveries[lastOver.deliveries.length - 1] || null;
          })()
        : null;

    const prediction = await this.predictMatch(matchId);

    return {
      match: {
        id: match.id,
        externalMatchId: match.externalMatchId,
        category: this.classifyCategory(match.competition?.name),
        competition: match.competition?.name || 'T20 Match',
        season: match.season?.label || null,
        format: match.format,
        matchDate: match.matchDate.toISOString().slice(0, 10),
        startDatetime: match.startDatetime,
        isLive: match.isLive,
        matchStatus: match.matchStatus || (match.isLive ? 'LIVE' : deliveries.length > 0 ? 'COMPLETED' : 'SCHEDULED'),
        resultType: match.resultType,
        winMarginRuns: match.winMarginRuns,
        winMarginWickets: match.winMarginWickets,
        tossWinner: match.tossWinner,
        tossDecision: match.tossDecision,
        winner: match.winner,
        targetRuns: match.targetRuns,
        currentInningsNumber: match.currentInningsNumber,
        liveNote: match.liveNote,
        providerUpdatedAt: match.providerUpdatedAt,
        team1: match.team1,
        team2: match.team2,
        venue: match.venue,
        source: match.source,
      },
      liveState: match.liveState,
      innings: match.innings.map((inn) => {
        const effBalls = this.resolveLegalBalls(inn.legalBalls, inn.oversBowled);
        const innDeliveries = deliveries.filter((d) => d.inningsNumber === inn.inningsNumber);
        let fours: number | null = null;
        let sixes: number | null = null;
        if (innDeliveries.length > 0) {
          fours = innDeliveries.filter((d) => d.runsBatter === 4).length;
          sixes = innDeliveries.filter((d) => d.runsBatter === 6).length;
        } else if (inn.battingCards && inn.battingCards.length > 0) {
          fours = inn.battingCards.reduce((sum, c) => sum + (c.fours || 0), 0);
          sixes = inn.battingCards.reduce((sum, c) => sum + (c.sixes || 0), 0);
        }
        return {
          ...inn,
          runRate: effBalls > 0 ? Number(((inn.totalRuns * 6) / effBalls).toFixed(2)) : 0,
          fours,
          sixes,
        };
      }),
      oversByInnings,
      latestDelivery,
      totalDeliveries: deliveries.length,
      prediction,
    };
  }

  /**
   * Statistical + Historical T20 Match Prediction Engine.
   * Supports optional (inningsNumber, overNumber) cutoff for ball-by-ball replay verification.
   */
  async predictMatch(matchId: number, throughInnings?: number, throughOver?: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        team1: { select: { id: true, name: true, shortName: true } },
        team2: { select: { id: true, name: true, shortName: true } },
        venue: { select: { id: true, name: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    // Historical T20 team win-rate priors + H2H + venue par 1st-innings score
    const [t1Played, t1Won, t2Played, t2Won, h2hTotal, h2hT1Won, venueAvg] = await Promise.all([
      this.prisma.match.count({
        where: { format: { equals: 'T20', mode: 'insensitive' }, deliveries: { some: {} }, OR: [{ team1Id: match.team1Id }, { team2Id: match.team1Id }] },
      }),
      this.prisma.match.count({
        where: { format: { equals: 'T20', mode: 'insensitive' }, winnerId: match.team1Id },
      }),
      this.prisma.match.count({
        where: { format: { equals: 'T20', mode: 'insensitive' }, deliveries: { some: {} }, OR: [{ team1Id: match.team2Id }, { team2Id: match.team2Id }] },
      }),
      this.prisma.match.count({
        where: { format: { equals: 'T20', mode: 'insensitive' }, winnerId: match.team2Id },
      }),
      this.prisma.match.count({
        where: {
          format: { equals: 'T20', mode: 'insensitive' },
          deliveries: { some: {} },
          OR: [
            { team1Id: match.team1Id, team2Id: match.team2Id },
            { team1Id: match.team2Id, team2Id: match.team1Id },
          ],
        },
      }),
      this.prisma.match.count({
        where: {
          format: { equals: 'T20', mode: 'insensitive' },
          winnerId: match.team1Id,
          OR: [
            { team1Id: match.team1Id, team2Id: match.team2Id },
            { team1Id: match.team2Id, team2Id: match.team1Id },
          ],
        },
      }),
      match.venueId
        ? this.prisma.matchInnings.aggregate({
            where: { inningsNumber: 1, match: { venueId: match.venueId, format: { equals: 'T20', mode: 'insensitive' } } },
            _avg: { totalRuns: true },
            _count: { id: true },
          })
        : Promise.resolve({ _avg: { totalRuns: null }, _count: { id: 0 } }),
    ]);

    let unifiedPrediction: Awaited<ReturnType<PredictionsService['getMatchPrediction']>> | null = null;
    try {
      unifiedPrediction = await this.predictionsService.getMatchPrediction(matchId);
    } catch {
      unifiedPrediction = null;
    }

    const t1Prior = unifiedPrediction ? unifiedPrediction.teamAWinProbability / 100 : t1Played > 0 ? t1Won / t1Played : 0.5;
    const t2Prior = unifiedPrediction ? unifiedPrediction.teamBWinProbability / 100 : t2Played > 0 ? t2Won / t2Played : 0.5;
    const venueParScore = Math.round(venueAvg._avg.totalRuns || 162);

    // Fetch deliveries up to optional cutoff for state computation
    const allDeliveries = await this.prisma.matchDelivery.findMany({
      where: {
        matchId,
        ...(throughInnings !== undefined ? { inningsNumber: { lte: throughInnings } } : {}),
      },
      orderBy: [{ inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
    });

    const filteredDeliveries =
      throughInnings !== undefined && throughOver !== undefined
        ? allDeliveries.filter(
            (d) => d.inningsNumber < throughInnings || (d.inningsNumber === throughInnings && d.overNumber <= throughOver),
          )
        : allDeliveries;

    const inn1Deliveries = filteredDeliveries.filter((d) => d.inningsNumber === 1);
    const inn2Deliveries = filteredDeliveries.filter((d) => d.inningsNumber === 2);

    const summarizeInn = (delivs: typeof filteredDeliveries) => {
      const runs = delivs.reduce((s, d) => s + d.runsTotal, 0);
      const wickets = delivs.filter((d) => d.isWicket).length;
      const legalBalls = delivs.filter((d) => d.isLegalDelivery).length;
      const crr = legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;
      const last12 = delivs.slice(-12);
      const recentRuns = last12.reduce((s, d) => s + d.runsTotal, 0);
      const recentWickets = last12.filter((d) => d.isWicket).length;
      return { runs, wickets, legalBalls, oversText: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`, crr, recentRuns, recentWickets };
    };

    const inn1State = summarizeInn(inn1Deliveries);
    const inn2State = summarizeInn(inn2Deliveries);

    const inn1Meta = match.innings.find((i) => i.inningsNumber === 1);
    const inn2Meta = match.innings.find((i) => i.inningsNumber === 2);

    // Determine batting-first team ID
    const batFirstTeamId = inn1Meta?.battingTeamId ?? match.team1Id;
    const batSecondTeamId = batFirstTeamId === match.team1Id ? match.team2Id : match.team1Id;
    const batFirstName = batFirstTeamId === match.team1Id ? match.team1.name : match.team2.name;
    const batSecondName = batSecondTeamId === match.team1Id ? match.team1.name : match.team2.name;

    let batFirstWinProb = Number(((t1Prior / (t1Prior + t2Prior || 1)) * 100).toFixed(1));
    if (batFirstTeamId !== match.team1Id) batFirstWinProb = Number((100 - batFirstWinProb).toFixed(1));

    let currentInnings = 0;
    let currentRunRate = 0;
    let requiredRunRate: number | null = null;
    let targetRuns: number | null = null;
    let runsRemaining: number | null = null;
    let ballsRemaining: number | null = null;
    let expectedFirstInningsScore: number | null = venueParScore;
    let chaseOutcomeEstimate: string | null = null;
    let momentumTeam = 'Balanced';
    let triggerEvent = 'pre_match';

    if (inn2Deliveries.length > 0) {
      currentInnings = 2;
      targetRuns = (inn1Meta?.totalRuns ?? inn1State.runs) + 1;
      expectedFirstInningsScore = inn1Meta?.totalRuns ?? inn1State.runs;
      runsRemaining = Math.max(0, targetRuns - inn2State.runs);
      ballsRemaining = Math.max(0, 120 - inn2State.legalBalls);
      currentRunRate = inn2State.crr;
      requiredRunRate = ballsRemaining > 0 ? Number(((runsRemaining * 6) / ballsRemaining).toFixed(2)) : null;

      if (runsRemaining === 0 && throughOver === undefined && !match.isLive) {
        batFirstWinProb = 0;
        chaseOutcomeEstimate = `${batSecondName} won the chase`;
        momentumTeam = batSecondName;
      } else if ((ballsRemaining === 0 || inn2State.wickets >= 10) && runsRemaining > 0 && throughOver === undefined && !match.isLive) {
        batFirstWinProb = 100;
        chaseOutcomeEstimate = `${batFirstName} defended ${targetRuns - 1}`;
        momentumTeam = batFirstName;
      } else {
        const wicketsRem = Math.max(0, 10 - inn2State.wickets);
        const rrr = requiredRunRate ?? 99;
        const crrVsRrr = currentRunRate - rrr;
        const wicketFactor = (wicketsRem - 5) * 4.2;
        const priorAdj = (batFirstTeamId === match.team1Id ? t1Prior - t2Prior : t2Prior - t1Prior) * 12;
        // Positive logit favours batting-first (defending) team
        const defendLogit = -0.35 * crrVsRrr - wicketFactor * 0.12 + priorAdj * 0.05;
        const defendProb = 1 / (1 + Math.exp(-defendLogit));
        batFirstWinProb = Number(Math.min(95, Math.max(5, defendProb * 100)).toFixed(1));

        momentumTeam = crrVsRrr >= 0.6 && wicketsRem >= 4 ? batSecondName : crrVsRrr <= -1.2 || inn2State.recentWickets >= 2 ? batFirstName : 'Balanced';
        chaseOutcomeEstimate =
          crrVsRrr >= 0.5
            ? `${batSecondName} ahead of required rate (${currentRunRate} vs ${rrr})`
            : crrVsRrr <= -1.5
            ? `${batFirstName} in control; RRR climbing to ${rrr}`
            : `Tight finish projected (${runsRemaining} needed off ${ballsRemaining} balls)`;
      }
      const lastBall = inn2Deliveries[inn2Deliveries.length - 1];
      triggerEvent = lastBall.isWicket ? 'wicket' : lastBall.runsBatter >= 4 ? 'boundary' : 'over_progress';
    } else if (inn1Deliveries.length > 0) {
      currentInnings = 1;
      currentRunRate = inn1State.crr;
      const ballsRem = Math.max(0, 120 - inn1State.legalBalls);
      const wicketsRem = Math.max(0, 10 - inn1State.wickets);
      const resourceFactor = 0.55 + 0.45 * (wicketsRem / 10);
      const projectedAdd = (ballsRem / 6) * Math.max(6.0, currentRunRate || 7.5) * resourceFactor;
      expectedFirstInningsScore = Math.round(inn1State.runs + projectedAdd);

      const parDelta = expectedFirstInningsScore - venueParScore;
      const priorAdj = (batFirstTeamId === match.team1Id ? t1Prior - t2Prior : t2Prior - t1Prior) * 15;
      const defendProb = 1 / (1 + Math.exp(-(0.032 * parDelta + priorAdj * 0.04)));
      batFirstWinProb = Number(Math.min(92, Math.max(8, defendProb * 100)).toFixed(1));
      momentumTeam = parDelta >= 10 ? batFirstName : parDelta <= -10 ? batSecondName : 'Balanced';
      const lastBall = inn1Deliveries[inn1Deliveries.length - 1];
      triggerEvent = lastBall.isWicket ? 'wicket' : lastBall.runsBatter >= 4 ? 'boundary' : 'over_progress';
    } else if (match.winnerId && throughOver === undefined) {
      batFirstWinProb = match.winnerId === batFirstTeamId ? 100 : 0;
      momentumTeam = match.winnerId === match.team1Id ? match.team1.name : match.team2.name;
    }

    const isPreMatchUnified =
      inn1Deliveries.length === 0 && inn2Deliveries.length === 0 && throughOver === undefined && !match.winnerId && unifiedPrediction !== null;

    const team1WinProb = isPreMatchUnified
      ? unifiedPrediction!.teamAWinProbability
      : batFirstTeamId === match.team1Id
      ? batFirstWinProb
      : Number((100 - batFirstWinProb).toFixed(1));
    const team2WinProb = isPreMatchUnified
      ? unifiedPrediction!.teamBWinProbability
      : Number((100 - team1WinProb).toFixed(1));

    const minSample = Math.min(t1Played, t2Played);
    const confidence = isPreMatchUnified
      ? unifiedPrediction!.confidenceLevel
      : minSample >= 10 && filteredDeliveries.length >= 24
      ? 'Medium-High'
      : minSample >= 5
      ? 'Medium'
      : 'Limited';

    const baselineAnalysis =
      currentInnings === 2
        ? `${batSecondName} are ${inn2State.runs}/${inn2State.wickets} (${inn2State.oversText} ov) chasing ${targetRuns} (${runsRemaining} needed off ${ballsRemaining} balls, CRR ${currentRunRate}, RRR ${requiredRunRate ?? 'N/A'}). Momentum: ${momentumTeam}. Statistical estimate: ${match.team1.name} ${team1WinProb}% vs ${match.team2.name} ${team2WinProb}%.`
        : currentInnings === 1
        ? `${batFirstName} are ${inn1State.runs}/${inn1State.wickets} (${inn1State.oversText} ov, CRR ${currentRunRate}). Projected 1st-innings score: ${expectedFirstInningsScore} (venue par ${venueParScore}). Statistical estimate: ${match.team1.name} ${team1WinProb}% vs ${match.team2.name} ${team2WinProb}%.`
        : isPreMatchUnified
        ? `Unified AI Prediction #${unifiedPrediction!.predictionId} (${unifiedPrediction!.modelVersion}): ${match.team1.name} ${team1WinProb}% vs ${match.team2.name} ${team2WinProb}% (${unifiedPrediction!.confidenceReason})`
        : `Pre-match T20 historical baseline (${t1Played} vs ${t2Played} T20 matches in dataset, venue par ${venueParScore}): ${match.team1.name} ${team1WinProb}% vs ${match.team2.name} ${team2WinProb}%.`;

    const narration = await this.aiProvider.narrate(
      baselineAnalysis,
      {
        match: `${match.team1.name} vs ${match.team2.name}`,
        currentInnings,
        inn1State,
        inn2State: currentInnings === 2 ? inn2State : null,
        targetRuns,
        runsRemaining,
        ballsRemaining,
        currentRunRate,
        requiredRunRate,
        expectedFirstInningsScore,
        venueParScore,
        momentumTeam,
        probabilities: { [match.team1.name]: team1WinProb, [match.team2.name]: team2WinProb },
        historicalPriors: {
          [match.team1.name]: { matches: t1Played, wins: t1Won },
          [match.team2.name]: { matches: t2Played, wins: t2Won },
          h2hTotal,
          h2hT1Won,
        },
      },
      `Provide a concise 2-3 sentence T20 match situation & momentum analysis for ${match.team1.name} vs ${match.team2.name}.`,
    );

    return {
      matchId,
      predictionId: unifiedPrediction?.predictionId ?? null,
      modelVersion: unifiedPrediction?.modelVersion ?? 't20-live-momentum',
      computedAt: new Date().toISOString(),
      triggerEvent,
      isEstimate: true,
      disclaimer: 'Unified AI Match Prediction & Live T20 Momentum estimate — synced with Match Details Prediction Engine.',
      methodology: unifiedPrediction
        ? `Unified ML model (${unifiedPrediction.modelVersion}) trained on 21,874 matches combined with live CRR/RRR & venue par (${venueParScore}).`
        : 'Logistic win-probability model combining CRR vs RRR, wickets remaining, DLS-style resource projection, venue T20 par score, and historical T20 win-rate priors.',
      confidence,
      providerUsed: unifiedPrediction ? unifiedPrediction.modelVersion : narration.providerUsed,
      team1: { id: match.team1.id, name: match.team1.name, winProbabilityPct: team1WinProb, historicalT20Matches: t1Played, historicalT20Wins: t1Won },
      team2: { id: match.team2.id, name: match.team2.name, winProbabilityPct: team2WinProb, historicalT20Matches: t2Played, historicalT20Wins: t2Won },
      momentumTeam,
      currentInnings,
      currentRunRate,
      requiredRunRate,
      targetRuns,
      runsRemaining,
      ballsRemaining,
      expectedFirstInningsScore,
      venueParScore,
      chaseOutcomeEstimate,
      analysis: narration.text,
    };
  }
}
