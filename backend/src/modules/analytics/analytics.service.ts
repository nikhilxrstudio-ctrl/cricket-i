import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { LiveMatchesService } from '../live-matches/live-matches.service';
import { UpcomingFixturesService } from '../matches/upcoming-fixtures.service';

const NON_BOWLER_DISMISSALS = new Set([
  'run out',
  'retired hurt',
  'retired out',
  'retired not out',
  'obstructing the field',
  'handled the ball',
  'timed out',
]);

@Injectable()
export class AnalyticsService {
  private refreshingOverview = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly liveMatchesService: LiveMatchesService,
    private readonly upcomingFixturesService: UpcomingFixturesService,
  ) {}

  async refreshOverviewHeavySnapshot() {
    if (this.refreshingOverview) return null;
    this.refreshingOverview = true;
    try {
      const [
        totalMatches,
        totalDeliveries,
        topRunScorers,
        topWicketTakers,
        topVenuesByMatches,
        topT20Venues,
        topOdiVenues,
        topPvpRuns,
        topPvpDismissals,
      ] = await Promise.all([
        this.prisma.match.count(),
        this.prisma.matchDelivery.count(),
        this.prisma.battingScorecard.groupBy({
          by: ['playerId'],
          _sum: { runs: true, ballsFaced: true },
          _count: { id: true },
          orderBy: { _sum: { runs: 'desc' } },
          take: 10,
        }),
        this.prisma.bowlingScorecard.groupBy({
          by: ['playerId'],
          _sum: { wickets: true, runsConceded: true, legalBalls: true },
          _count: { id: true },
          orderBy: { _sum: { wickets: 'desc' } },
          take: 10,
        }),
        this.prisma.$queryRaw<Array<{ id: number; name: string; city: string | null; matches: number }>>`
          SELECT v.id, v.name, v.city, COUNT(m.id)::int AS matches
          FROM venues v
          JOIN matches m ON m.venue_id = v.id
          GROUP BY v.id, v.name, v.city
          ORDER BY matches DESC
          LIMIT 5
        `,
        this.prisma.$queryRaw<Array<{ id: number; name: string; city: string | null; matches: number; avg_score: number }>>`
          SELECT v.id, v.name, v.city, COUNT(DISTINCT m.id)::int AS matches, ROUND(AVG(mi.total_runs)::numeric, 1)::float AS avg_score
          FROM venues v
          JOIN matches m ON m.venue_id = v.id AND m.format = 'T20'
          JOIN match_innings mi ON mi.match_id = m.id
          GROUP BY v.id, v.name, v.city
          HAVING COUNT(DISTINCT m.id) >= 5
          ORDER BY avg_score DESC
          LIMIT 5
        `,
        this.prisma.$queryRaw<Array<{ id: number; name: string; city: string | null; matches: number; avg_score: number }>>`
          SELECT v.id, v.name, v.city, COUNT(DISTINCT m.id)::int AS matches, ROUND(AVG(mi.total_runs)::numeric, 1)::float AS avg_score
          FROM venues v
          JOIN matches m ON m.venue_id = v.id AND m.format = 'ODI'
          JOIN match_innings mi ON mi.match_id = m.id
          GROUP BY v.id, v.name, v.city
          HAVING COUNT(DISTINCT m.id) >= 5
          ORDER BY avg_score DESC
          LIMIT 5
        `,
        this.prisma.$queryRaw<Array<{ batter_id: number; batter_name: string; bowler_id: number; bowler_name: string; runs: number; balls: number; dismissals: number }>>`
          SELECT d.batter_id, b.name AS batter_name, d.bowler_id, bw.name AS bowler_name,
                 SUM(d.runs_batter)::int AS runs,
                 COUNT(*) FILTER (WHERE d.wide_runs = 0)::int AS balls,
                 COUNT(*) FILTER (WHERE d.is_wicket AND d.player_out_id = d.batter_id AND LOWER(COALESCE(d.wicket_kind,'')) NOT IN ('run out','retired hurt','retired out','obstructing the field'))::int AS dismissals
          FROM match_deliveries d
          JOIN players b ON b.id = d.batter_id
          JOIN players bw ON bw.id = d.bowler_id
          GROUP BY d.batter_id, b.name, d.bowler_id, bw.name
          ORDER BY runs DESC
          LIMIT 5
        `,
        this.prisma.$queryRaw<Array<{ batter_id: number; batter_name: string; bowler_id: number; bowler_name: string; runs: number; balls: number; dismissals: number }>>`
          SELECT d.batter_id, b.name AS batter_name, d.bowler_id, bw.name AS bowler_name,
                 SUM(d.runs_batter)::int AS runs,
                 COUNT(*) FILTER (WHERE d.wide_runs = 0)::int AS balls,
                 COUNT(*) FILTER (WHERE d.is_wicket AND d.player_out_id = d.batter_id AND LOWER(COALESCE(d.wicket_kind,'')) NOT IN ('run out','retired hurt','retired out','obstructing the field'))::int AS dismissals
          FROM match_deliveries d
          JOIN players b ON b.id = d.batter_id
          JOIN players bw ON bw.id = d.bowler_id
          GROUP BY d.batter_id, b.name, d.bowler_id, bw.name
          ORDER BY dismissals DESC, balls ASC
          LIMIT 5
        `,
      ]);

      const playerIds = Array.from(
        new Set([...topRunScorers.map((r) => r.playerId), ...topWicketTakers.map((w) => w.playerId)]),
      );
      const players = await this.prisma.player.findMany({
        where: { id: { in: playerIds } },
        select: { id: true, name: true, fullName: true, imageUrl: true },
      });
      const playerMap = new Map(players.map((p) => [p.id, p]));

      const payload = {
        topVenuesByMatches,
        highestScoringVenuesByFormat: { T20: topT20Venues, ODI: topOdiVenues },
        pvpHighlights: { topMatchupRuns: topPvpRuns, topMatchupDismissals: topPvpDismissals },
        topRunScorers: topRunScorers.map((r) => ({
          playerId: r.playerId,
          playerName: playerMap.get(r.playerId)?.fullName ?? playerMap.get(r.playerId)?.name ?? 'Unknown',
          imageUrl: playerMap.get(r.playerId)?.imageUrl ?? null,
          innings: r._count.id,
          runs: r._sum.runs ?? 0,
          ballsFaced: r._sum.ballsFaced ?? 0,
        })),
        topWicketTakers: topWicketTakers.map((w) => ({
          playerId: w.playerId,
          playerName: playerMap.get(w.playerId)?.fullName ?? playerMap.get(w.playerId)?.name ?? 'Unknown',
          imageUrl: playerMap.get(w.playerId)?.imageUrl ?? null,
          innings: w._count.id,
          wickets: w._sum.wickets ?? 0,
          runsConceded: w._sum.runsConceded ?? 0,
        })),
      };

      return this.prisma.dashboardSummarySnapshot.upsert({
        where: { summaryKey: 'overview_heavy_aggregates' },
        update: {
          totalMatches,
          totalDeliveries,
          payloadJson: payload as Prisma.InputJsonValue,
          sourceInfo: 'PostgreSQL full-table aggregation',
        },
        create: {
          summaryKey: 'overview_heavy_aggregates',
          totalMatches,
          totalDeliveries,
          payloadJson: payload as Prisma.InputJsonValue,
          sourceInfo: 'PostgreSQL full-table aggregation',
        },
      });
    } finally {
      this.refreshingOverview = false;
    }
  }

  async getDashboardOverview() {
    const reqStarted = Date.now();
    const [
      totalMatches,
      totalTeams,
      totalPlayers,
      totalVenues,
      recentMatches,
      highestInnings,
      highestIndividual,
      matchesByFormat,
      liveRes,
      upcomingRes,
      snapshotRow,
    ] = await Promise.all([
      this.prisma.match.count(),
      this.prisma.team.count(),
      this.prisma.player.count(),
      this.prisma.venue.count(),
      this.prisma.match.findMany({
        take: 10,
        orderBy: { matchDate: 'desc' },
        include: {
          competition: { select: { name: true } },
          team1: { select: { name: true } },
          team2: { select: { name: true } },
          winner: { select: { name: true } },
          venue: { select: { id: true, name: true, city: true } },
        },
      }),
      this.prisma.matchInnings.findMany({
        take: 5,
        orderBy: { totalRuns: 'desc' },
        include: {
          battingTeam: { select: { name: true } },
          bowlingTeam: { select: { name: true } },
          match: { select: { id: true, matchDate: true, format: true } },
        },
      }),
      this.prisma.battingScorecard.findMany({
        take: 5,
        orderBy: { runs: 'desc' },
        include: {
          player: { select: { id: true, name: true } },
          match: { select: { id: true, matchDate: true, format: true } },
        },
      }),
      this.prisma.match.groupBy({
        by: ['format'],
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      this.liveMatchesService.getLiveMatches(),
      this.upcomingFixturesService.getUpcomingFixtures(5, 1),
      this.prisma.dashboardSummarySnapshot.findUnique({
        where: { summaryKey: 'overview_heavy_aggregates' },
      }),
    ]);

    const fastDbMs = Date.now() - reqStarted;
    let activeSnap = snapshotRow;
    let snapshotHit = Boolean(activeSnap);

    if (!activeSnap) {
      activeSnap = await this.refreshOverviewHeavySnapshot();
      snapshotHit = false;
    } else if (activeSnap.totalMatches !== totalMatches) {
      // Trigger non-blocking background reconciliation so overview stays < 1s
      this.refreshOverviewHeavySnapshot().catch(() => null);
    }

    const snapPayload = (activeSnap?.payloadJson ?? {}) as Record<string, any>;
    const totalMs = Date.now() - reqStarted;

    return {
      totals: {
        matches: totalMatches,
        teams: totalTeams,
        players: totalPlayers,
        venues: totalVenues,
        deliveries: activeSnap?.totalDeliveries ?? 0,
      },
      matchesByFormat: matchesByFormat.map((f) => ({ format: f.format, count: f._count.id })),
      liveMatches: liveRes.matches,
      upcomingMatches: upcomingRes.data,
      upcomingTotal: upcomingRes.meta.total,
      featuredMatch: recentMatches[0] ?? null,
      dataFreshness: {
        liveLastUpdated: liveRes.matches[0]?.lastSuccessfulSyncAt ?? null,
        fixturesLastUpdated: upcomingRes.data[0]?.providerUpdatedAt ?? null,
        summaryUpdatedAt: activeSnap?.updatedAt?.toISOString() ?? null,
      },
      providerStatus: {
        liveConfigured: liveRes.providerStatus.configured,
        upcomingConfigured: true,
        activeLiveProvider: liveRes.providerStatus.displayName,
      },
      recentMatches,
      topVenuesByMatches: snapPayload.topVenuesByMatches ?? [],
      highestScoringVenuesByFormat: snapPayload.highestScoringVenuesByFormat ?? { T20: [], ODI: [] },
      pvpHighlights: snapPayload.pvpHighlights ?? { topMatchupRuns: [], topMatchupDismissals: [] },
      highestTeamScores: highestInnings,
      highestIndividualScores: highestIndividual,
      topRunScorers: snapPayload.topRunScorers ?? [],
      topWicketTakers: snapPayload.topWicketTakers ?? [],
      _timing: {
        totalMs,
        fastDbMs,
        snapshotHit,
        snapshotUpdatedAt: activeSnap?.updatedAt?.toISOString() ?? null,
      },
    };
  }

  async getPlayerVsPlayer(
    batterId: number,
    bowlerId: number,
    format?: string,
    competitionId?: number,
    startDate?: string,
    endDate?: string,
    teamId?: number,
    inningsNumber?: number,
    seasonId?: number,
    venueId?: number,
  ) {
    if (!batterId || !bowlerId) {
      throw new BadRequestException('Both batterId and bowlerId are required');
    }

    const [batter, bowler] = await this.prisma.$transaction([
      this.prisma.player.findUnique({ where: { id: batterId } }),
      this.prisma.player.findUnique({ where: { id: bowlerId } }),
    ]);
    if (!batter) throw new NotFoundException(`Batter ${batterId} not found`);
    if (!bowler) throw new NotFoundException(`Bowler ${bowlerId} not found`);

    const matchWhere: Prisma.MatchWhereInput = {};
    if (format && format !== 'all') matchWhere.format = { equals: format, mode: 'insensitive' };
    if (competitionId) matchWhere.competitionId = competitionId;
    if (seasonId) matchWhere.seasonId = seasonId;
    if (venueId) matchWhere.venueId = venueId;
    if (teamId) {
      matchWhere.OR = [{ team1Id: teamId }, { team2Id: teamId }];
    }
    if (startDate || endDate) {
      matchWhere.matchDate = {};
      if (startDate) matchWhere.matchDate.gte = new Date(startDate);
      if (endDate) matchWhere.matchDate.lte = new Date(endDate);
    }

    const [deliveries, sharedMatchRows] = await Promise.all([
      this.prisma.matchDelivery.findMany({
        where: {
          batterId,
          bowlerId,
          ...(inningsNumber !== undefined ? { inningsNumber } : {}),
          match: matchWhere,
        },
        orderBy: [{ match: { matchDate: 'desc' } }, { inningsNumber: 'asc' }, { overNumber: 'asc' }, { deliveryNumber: 'asc' }],
        include: {
          match: {
            select: {
              id: true,
              matchDate: true,
              format: true,
              resultType: true,
              winMarginRuns: true,
              winMarginWickets: true,
              winner: { select: { name: true } },
              competition: { select: { id: true, name: true } },
              season: { select: { id: true, label: true } },
              venue: { select: { id: true, name: true } },
              team1: { select: { name: true } },
              team2: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.match.count({
        where: {
          ...matchWhere,
          battingCards: { some: { playerId: batterId } },
          bowlingCards: { some: { playerId: bowlerId } },
        },
      }),
    ]);

    if (deliveries.length === 0) {
      return {
        batter,
        bowler,
        hasEncounters: false,
        sampleSize: { matchesCount: 0, totalDeliveries: 0, sharedMatchesWithoutEncounter: sharedMatchRows },
        message: 'No historical ball-by-ball encounters found in database for the selected filters.',
        summary: null,
        phases: null,
        byFormat: [],
        byCompetition: [],
        bySeason: [],
        dismissalsByType: [],
        matchByMatch: [],
        byOver: [],
        deliveries: [],
      };
    }

    let ballsFaced = 0;
    let legalBallsBowled = 0;
    let runsScored = 0;
    let runsConceded = 0;
    let dismissals = 0;
    let nonBowlerDismissals = 0;
    let dotBalls = 0;
    let fours = 0;
    let sixes = 0;
    let singles = 0;
    let twos = 0;
    let threes = 0;

    const getPhaseKey = (fmt: string, overNum: number): string => {
      const f = (fmt || 'T20').toLowerCase();
      if (f === 'odi') {
        if (overNum < 10) return 'Powerplay (1-10)';
        if (overNum < 40) return 'Middle (11-40)';
        return 'Death (41-50)';
      }
      if (f === 'test') {
        if (overNum < 30) return 'Overs 1-30';
        if (overNum < 60) return 'Overs 31-60';
        return 'Overs 61+';
      }
      if (overNum < 6) return 'Powerplay (1-6)';
      if (overNum < 15) return 'Middle (7-15)';
      return 'Death (16-20)';
    };

    const phaseMap = new Map<string, { balls: number; legalBalls: number; runs: number; conceded: number; dismissals: number; dots: number; boundaries: number }>();
    const dismissalTypeMap = new Map<string, number>();
    const byOverMap = new Map<number, { balls: number; legalBalls: number; runs: number; conceded: number; dismissals: number }>();
    const formatMap = new Map<string, { balls: number; legalBalls: number; runs: number; conceded: number; dismissals: number; dots: number; fours: number; sixes: number; matchIds: Set<number> }>();
    const competitionMap = new Map<string, { balls: number; runs: number; dismissals: number; matchIds: Set<number> }>();
    const seasonMap = new Map<string, { balls: number; runs: number; dismissals: number; matchIds: Set<number> }>();
    const inningsScoreMap = new Map<string, number>();

    const matchMap = new Map<
      number,
      {
        matchId: number;
        matchDate: string;
        format: string;
        competition: string | null;
        season: string | null;
        venue: string | null;
        teams: string;
        matchResult: string;
        balls: number;
        legalBalls: number;
        runs: number;
        conceded: number;
        dismissals: number;
        dismissalKinds: string[];
        fours: number;
        sixes: number;
      }
    >();

    for (const d of deliveries) {
      const isBallFaced = d.wideRuns === 0;
      const isLegalBall = d.wideRuns === 0 && d.noballRuns === 0;
      const bowlerConcededOnBall = d.runsBatter + d.wideRuns + d.noballRuns;

      if (isBallFaced) ballsFaced += 1;
      if (isLegalBall) legalBallsBowled += 1;
      runsScored += d.runsBatter;
      runsConceded += bowlerConcededOnBall;
      if (isBallFaced && d.runsBatter === 0) dotBalls += 1;
      if (d.runsBatter === 1) singles += 1;
      if (d.runsBatter === 2) twos += 1;
      if (d.runsBatter === 3) threes += 1;
      if (d.runsBatter === 4) fours += 1;
      if (d.runsBatter === 6) sixes += 1;

      const innKey = `${d.matchId}-${d.inningsNumber}`;
      inningsScoreMap.set(innKey, (inningsScoreMap.get(innKey) ?? 0) + d.runsBatter);

      const isBatterOut = d.isWicket && d.playerOutId === batterId;
      const kind = (d.wicketKind ?? 'unknown').toLowerCase();
      const isBowlerDismissal = isBatterOut && !NON_BOWLER_DISMISSALS.has(kind);
      if (isBowlerDismissal) {
        dismissals += 1;
        dismissalTypeMap.set(kind, (dismissalTypeMap.get(kind) ?? 0) + 1);
      } else if (isBatterOut) {
        nonBowlerDismissals += 1;
      }

      const pKey = getPhaseKey(format && format !== 'all' ? format : d.match.format, d.overNumber);
      const ph = phaseMap.get(pKey) ?? { balls: 0, legalBalls: 0, runs: 0, conceded: 0, dismissals: 0, dots: 0, boundaries: 0 };
      if (isBallFaced) ph.balls += 1;
      if (isLegalBall) ph.legalBalls += 1;
      ph.runs += d.runsBatter;
      ph.conceded += bowlerConcededOnBall;
      if (isBallFaced && d.runsBatter === 0) ph.dots += 1;
      if (d.runsBatter === 4 || d.runsBatter === 6) ph.boundaries += 1;
      if (isBowlerDismissal) ph.dismissals += 1;
      phaseMap.set(pKey, ph);

      const ovNum = d.overNumber + 1;
      const ov = byOverMap.get(ovNum) ?? { balls: 0, legalBalls: 0, runs: 0, conceded: 0, dismissals: 0 };
      if (isBallFaced) ov.balls += 1;
      if (isLegalBall) ov.legalBalls += 1;
      ov.runs += d.runsBatter;
      ov.conceded += bowlerConcededOnBall;
      if (isBowlerDismissal) ov.dismissals += 1;
      byOverMap.set(ovNum, ov);

      const fm = formatMap.get(d.match.format) ?? {
        balls: 0, legalBalls: 0, runs: 0, conceded: 0, dismissals: 0, dots: 0, fours: 0, sixes: 0, matchIds: new Set<number>(),
      };
      if (isBallFaced) fm.balls += 1;
      if (isLegalBall) fm.legalBalls += 1;
      fm.runs += d.runsBatter;
      fm.conceded += bowlerConcededOnBall;
      if (isBallFaced && d.runsBatter === 0) fm.dots += 1;
      if (d.runsBatter === 4) fm.fours += 1;
      if (d.runsBatter === 6) fm.sixes += 1;
      if (isBowlerDismissal) fm.dismissals += 1;
      fm.matchIds.add(d.matchId);
      formatMap.set(d.match.format, fm);

      const compKey = d.match.competition?.name || 'Other / Bilateral';
      const cm = competitionMap.get(compKey) ?? { balls: 0, runs: 0, dismissals: 0, matchIds: new Set<number>() };
      if (isBallFaced) cm.balls += 1;
      cm.runs += d.runsBatter;
      if (isBowlerDismissal) cm.dismissals += 1;
      cm.matchIds.add(d.matchId);
      competitionMap.set(compKey, cm);

      const seasonKey = d.match.season?.label || String(d.match.matchDate.getUTCFullYear());
      const sm = seasonMap.get(seasonKey) ?? { balls: 0, runs: 0, dismissals: 0, matchIds: new Set<number>() };
      if (isBallFaced) sm.balls += 1;
      sm.runs += d.runsBatter;
      if (isBowlerDismissal) sm.dismissals += 1;
      sm.matchIds.add(d.matchId);
      seasonMap.set(seasonKey, sm);

      const mResult = d.match.winner
        ? `${d.match.winner.name} won`
        : d.match.resultType || 'Completed';
      const mEntry = matchMap.get(d.matchId) ?? {
        matchId: d.matchId,
        matchDate: d.match.matchDate.toISOString().slice(0, 10),
        format: d.match.format,
        competition: d.match.competition?.name ?? null,
        season: d.match.season?.label ?? null,
        venue: d.match.venue?.name ?? null,
        teams: `${d.match.team1.name} vs ${d.match.team2.name}`,
        matchResult: mResult,
        balls: 0,
        legalBalls: 0,
        runs: 0,
        conceded: 0,
        dismissals: 0,
        dismissalKinds: [],
        fours: 0,
        sixes: 0,
      };
      if (isBallFaced) mEntry.balls += 1;
      if (isLegalBall) mEntry.legalBalls += 1;
      mEntry.runs += d.runsBatter;
      mEntry.conceded += bowlerConcededOnBall;
      if (isBowlerDismissal) {
        mEntry.dismissals += 1;
        mEntry.dismissalKinds.push(kind);
      }
      if (d.runsBatter === 4) mEntry.fours += 1;
      if (d.runsBatter === 6) mEntry.sixes += 1;
      matchMap.set(d.matchId, mEntry);
    }

    const boundaryRuns = fours * 4 + sixes * 6;
    const matchValues = Array.from(matchMap.values()).map((m) => ({
      ...m,
      strikeRate: m.balls > 0 ? Number(((m.runs / m.balls) * 100).toFixed(2)) : null,
      economy: m.legalBalls > 0 ? Number(((m.conceded * 6) / m.legalBalls).toFixed(2)) : null,
      dismissalStatus: m.dismissals > 0 ? m.dismissalKinds.join(', ') : 'Not out',
    }));

    const bestInningsRuns = Math.max(...Array.from(inningsScoreMap.values()));
    const mostRunsInMatch = Math.max(...matchValues.map((m) => m.runs));

    const phasesObj: Record<string, { balls: number; legalBalls: number; runs: number; conceded: number; dismissals: number; dots: number; boundaries: number; strikeRate: number | null; economy: number | null }> = {};
    for (const [k, v] of phaseMap.entries()) {
      phasesObj[k] = {
        ...v,
        strikeRate: v.balls > 0 ? Number(((v.runs / v.balls) * 100).toFixed(2)) : null,
        economy: v.legalBalls > 0 ? Number(((v.conceded * 6) / v.legalBalls).toFixed(2)) : null,
      };
    }

    const byFormat = Array.from(formatMap.entries()).map(([fmt, v]) => ({
      format: fmt,
      matches: v.matchIds.size,
      balls: v.balls,
      runs: v.runs,
      dismissals: v.dismissals,
      strikeRate: v.balls > 0 ? Number(((v.runs / v.balls) * 100).toFixed(2)) : null,
      average: v.dismissals > 0 ? Number((v.runs / v.dismissals).toFixed(2)) : null,
      dotBallPercentage: v.balls > 0 ? Number(((v.dots / v.balls) * 100).toFixed(1)) : null,
      fours: v.fours,
      sixes: v.sixes,
      economy: v.legalBalls > 0 ? Number(((v.conceded * 6) / v.legalBalls).toFixed(2)) : null,
    }));

    const byCompetition = Array.from(competitionMap.entries())
      .map(([competition, v]) => ({
        competition,
        matches: v.matchIds.size,
        balls: v.balls,
        runs: v.runs,
        dismissals: v.dismissals,
        strikeRate: v.balls > 0 ? Number(((v.runs / v.balls) * 100).toFixed(2)) : null,
      }))
      .sort((a, b) => b.balls - a.balls);

    const bySeason = Array.from(seasonMap.entries())
      .map(([season, v]) => ({
        season,
        matches: v.matchIds.size,
        balls: v.balls,
        runs: v.runs,
        dismissals: v.dismissals,
        strikeRate: v.balls > 0 ? Number(((v.runs / v.balls) * 100).toFixed(2)) : null,
      }))
      .sort((a, b) => a.season.localeCompare(b.season));

    return {
      batter,
      bowler,
      hasEncounters: true,
      sampleSize: {
        matchesCount: matchMap.size,
        inningsCount: inningsScoreMap.size,
        totalDeliveries: deliveries.length,
        ballsFaced,
        legalBallsBowled,
        sharedMatchesWithoutEncounter: Math.max(0, sharedMatchRows - matchMap.size),
      },
      summary: {
        ballsFaced,
        deliveriesBowled: deliveries.length,
        legalBallsBowled,
        runsScored,
        runsConceded,
        dismissals,
        nonBowlerDismissals,
        strikeRate: ballsFaced > 0 ? Number(((runsScored / ballsFaced) * 100).toFixed(2)) : null,
        average: dismissals > 0 ? Number((runsScored / dismissals).toFixed(2)) : null,
        bowlingEconomy: legalBallsBowled > 0 ? Number(((runsConceded * 6) / legalBallsBowled).toFixed(2)) : null,
        ballsPerWicket: dismissals > 0 ? Number((legalBallsBowled / dismissals).toFixed(1)) : null,
        dotBalls,
        dotBallPercentage: ballsFaced > 0 ? Number(((dotBalls / ballsFaced) * 100).toFixed(1)) : null,
        fours,
        sixes,
        singles,
        twos,
        threes,
        boundaryRuns,
        boundaryPercentage: runsScored > 0 ? Number(((boundaryRuns / runsScored) * 100).toFixed(2)) : null,
        boundaryPctConceded: ballsFaced > 0 ? Number((((fours + sixes) / ballsFaced) * 100).toFixed(1)) : null,
        bestInningsRuns,
        mostRunsInMatch,
      },
      phases: phasesObj,
      byFormat,
      byCompetition,
      bySeason,
      dismissalsByType: Array.from(dismissalTypeMap.entries()).map(([kind, count]) => ({ kind, count })),
      matchByMatch: matchValues,
      byOver: Array.from(byOverMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([overNumber, stats]) => ({
          overNumber,
          ...stats,
          strikeRate: stats.balls > 0 ? Number(((stats.runs / stats.balls) * 100).toFixed(1)) : null,
          economy: stats.legalBalls > 0 ? Number(((stats.conceded * 6) / stats.legalBalls).toFixed(2)) : null,
        })),
      deliveries: deliveries.slice(0, 200),
    };
  }

  async comparePlayerVsPlayer(params: {
    batterId?: number;
    bowlerIds?: number[];
    bowlerId?: number;
    batterIds?: number[];
    format?: string;
  }) {
    if (params.batterId && params.bowlerIds && params.bowlerIds.length > 0) {
      const results = await Promise.all(
        params.bowlerIds.slice(0, 8).map((bwId) => this.getPlayerVsPlayer(params.batterId!, bwId, params.format)),
      );
      return {
        mode: 'batter_vs_bowlers',
        format: params.format || 'all',
        comparisons: results.map((r) => ({
          batter: r.batter,
          bowler: r.bowler,
          hasEncounters: r.hasEncounters,
          sampleSize: r.sampleSize,
          summary: r.summary,
        })),
      };
    }
    if (params.bowlerId && params.batterIds && params.batterIds.length > 0) {
      const results = await Promise.all(
        params.batterIds.slice(0, 8).map((batId) => this.getPlayerVsPlayer(batId, params.bowlerId!, params.format)),
      );
      return {
        mode: 'batters_vs_bowler',
        format: params.format || 'all',
        comparisons: results.map((r) => ({
          batter: r.batter,
          bowler: r.bowler,
          hasEncounters: r.hasEncounters,
          sampleSize: r.sampleSize,
          summary: r.summary,
        })),
      };
    }
    throw new BadRequestException('Provide batterId + bowlerIds OR bowlerId + batterIds');
  }

  async getPlayerVsPlayerRankings(params: {
    batterId?: number;
    bowlerId?: number;
    format?: string;
    minBalls?: number;
    metric?: string;
    limit?: number;
  }) {
    const minBalls = Math.max(1, params.minBalls ?? 12);
    const limit = Math.min(50, Math.max(1, params.limit ?? 15));
    const formatClause = params.format && params.format !== 'all' ? Prisma.sql`AND LOWER(m.format) = LOWER(${params.format})` : Prisma.empty;
    const batterClause = params.batterId ? Prisma.sql`AND d.batter_id = ${params.batterId}` : Prisma.empty;
    const bowlerClause = params.bowlerId ? Prisma.sql`AND d.bowler_id = ${params.bowlerId}` : Prisma.empty;

    const orderBy =
      params.metric === 'bestStrikeRate'
        ? Prisma.sql`strike_rate DESC, runs DESC`
        : params.metric === 'lowestStrikeRate'
        ? Prisma.sql`strike_rate ASC, balls DESC`
        : params.metric === 'mostDismissals'
        ? Prisma.sql`dismissals DESC, balls ASC`
        : params.metric === 'highestDotPct'
        ? Prisma.sql`dot_pct DESC, balls DESC`
        : params.metric === 'highestBoundaryPct'
        ? Prisma.sql`boundary_pct DESC, runs DESC`
        : Prisma.sql`runs DESC, strike_rate DESC`;

    const rows = await this.prisma.$queryRaw<
      Array<{
        batter_id: number;
        batter_name: string;
        bowler_id: number;
        bowler_name: string;
        matches: number;
        balls: number;
        runs: number;
        dismissals: number;
        dot_balls: number;
        fours: number;
        sixes: number;
        strike_rate: number;
        dot_pct: number;
        boundary_pct: number;
      }>
    >`
      SELECT
        d.batter_id,
        b.name AS batter_name,
        d.bowler_id,
        bw.name AS bowler_name,
        COUNT(DISTINCT d.match_id)::int AS matches,
        COUNT(*) FILTER (WHERE d.wide_runs = 0)::int AS balls,
        SUM(d.runs_batter)::int AS runs,
        COUNT(*) FILTER (WHERE d.is_wicket AND d.player_out_id = d.batter_id AND LOWER(COALESCE(d.wicket_kind,'')) NOT IN ('run out','retired hurt','retired out','obstructing the field'))::int AS dismissals,
        COUNT(*) FILTER (WHERE d.wide_runs = 0 AND d.runs_batter = 0)::int AS dot_balls,
        COUNT(*) FILTER (WHERE d.runs_batter = 4)::int AS fours,
        COUNT(*) FILTER (WHERE d.runs_batter = 6)::int AS sixes,
        ROUND((SUM(d.runs_batter)::numeric * 100.0) / NULLIF(COUNT(*) FILTER (WHERE d.wide_runs = 0), 0), 2)::float AS strike_rate,
        ROUND((COUNT(*) FILTER (WHERE d.wide_runs = 0 AND d.runs_batter = 0)::numeric * 100.0) / NULLIF(COUNT(*) FILTER (WHERE d.wide_runs = 0), 0), 1)::float AS dot_pct,
        ROUND(((COUNT(*) FILTER (WHERE d.runs_batter = 4) * 4 + COUNT(*) FILTER (WHERE d.runs_batter = 6) * 6)::numeric * 100.0) / NULLIF(SUM(d.runs_batter), 0), 1)::float AS boundary_pct
      FROM match_deliveries d
      JOIN matches m ON m.id = d.match_id
      JOIN players b ON b.id = d.batter_id
      JOIN players bw ON bw.id = d.bowler_id
      WHERE 1=1
        ${formatClause}
        ${batterClause}
        ${bowlerClause}
      GROUP BY d.batter_id, b.name, d.bowler_id, bw.name
      HAVING COUNT(*) FILTER (WHERE d.wide_runs = 0) >= ${minBalls}
      ORDER BY ${orderBy}
      LIMIT ${limit}
    `;

    return {
      format: params.format || 'all',
      metric: params.metric || 'highestRuns',
      minBalls,
      rankings: rows,
      disclaimer:
        'Rankings reflect imported Cricsheet delivery records meeting the minimum balls-faced threshold — not complete worldwide career head-to-head records.',
    };
  }

  async getPlayerVsPlayerMatches(
    batterId: number,
    bowlerId: number,
    format?: string,
    competitionId?: number,
    startDate?: string,
    endDate?: string,
    teamId?: number,
    inningsNumber?: number,
  ) {
    const res = await this.getPlayerVsPlayer(
      batterId,
      bowlerId,
      format,
      competitionId,
      startDate,
      endDate,
      teamId,
      inningsNumber,
    );
    return {
      batter: res.batter,
      bowler: res.bowler,
      hasEncounters: res.hasEncounters,
      sampleSize: res.sampleSize,
      matches: res.matchByMatch,
    };
  }

  async getOverByOver(
    matchId: number,
    inningsNumber = 1,
    batterId?: number,
    bowlerId?: number,
    teamId?: number,
  ) {
    if (!matchId) {
      throw new BadRequestException('matchId is required');
    }

    const innings = await this.prisma.matchInnings.findUnique({
      where: { matchId_inningsNumber: { matchId, inningsNumber } },
      include: {
        battingTeam: { select: { id: true, name: true } },
        bowlingTeam: { select: { id: true, name: true } },
      },
    });
    if (!innings) {
      throw new NotFoundException(`Innings ${inningsNumber} for match ${matchId} not found`);
    }

    if (teamId && innings.battingTeamId !== teamId && innings.bowlingTeamId !== teamId) {
      return { innings, overs: [] };
    }

    const deliveries = await this.prisma.matchDelivery.findMany({
      where: {
        matchId,
        inningsNumber,
        ...(batterId ? { batterId } : {}),
        ...(bowlerId ? { bowlerId } : {}),
      },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }],
      include: {
        batter: { select: { id: true, name: true } },
        bowler: { select: { id: true, name: true } },
      },
    });

    const overMap = new Map<
      number,
      {
        runs: number;
        wickets: number;
        legalDeliveries: number;
        extras: number;
        boundaries: number;
        dotBalls: number;
        bowlers: Set<string>;
        batters: Set<string>;
        deliveries: Array<{
          id: bigint;
          deliveryNumber: number;
          batter: string;
          bowler: string;
          runsTotal: number;
          runsBatter: number;
          runsExtras: number;
          isWicket: boolean;
          wicketKind: string | null;
        }>;
      }
    >();

    for (const d of deliveries) {
      const ov = overMap.get(d.overNumber) ?? {
        runs: 0,
        wickets: 0,
        legalDeliveries: 0,
        extras: 0,
        boundaries: 0,
        dotBalls: 0,
        bowlers: new Set<string>(),
        batters: new Set<string>(),
        deliveries: [],
      };
      ov.runs += d.runsTotal;
      ov.extras += d.runsExtras;
      if (d.isLegalDelivery) {
        ov.legalDeliveries += 1;
        if (d.runsTotal === 0) ov.dotBalls += 1;
      }
      if (d.runsBatter === 4 || d.runsBatter === 6) ov.boundaries += 1;
      if (d.isWicket) ov.wickets += 1;
      ov.bowlers.add(d.bowler.name);
      ov.batters.add(d.batter.name);
      ov.deliveries.push({
        id: d.id,
        deliveryNumber: d.deliveryNumber,
        batter: d.batter.name,
        bowler: d.bowler.name,
        runsTotal: d.runsTotal,
        runsBatter: d.runsBatter,
        runsExtras: d.runsExtras,
        isWicket: d.isWicket,
        wicketKind: d.wicketKind,
      });
      overMap.set(d.overNumber, ov);
    }

    let cumulativeRuns = 0;
    const overs = Array.from(overMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([overNumber, s]) => {
        cumulativeRuns += s.runs;
        const runRate = s.legalDeliveries > 0 ? Number((s.runs / (s.legalDeliveries / 6)).toFixed(2)) : 0;
        return {
          overNumber,
          runs: s.runs,
          wickets: s.wickets,
          legalDeliveries: s.legalDeliveries,
          extras: s.extras,
          boundaries: s.boundaries,
          dotBalls: s.dotBalls,
          bowlers: Array.from(s.bowlers),
          batters: Array.from(s.batters),
          deliveries: s.deliveries,
          cumulativeRuns,
          runRate,
        };
      });

    return { innings, overs };
  }

  async getPlayerVsTeam(playerId: number, format?: string) {
    if (!playerId) throw new BadRequestException('playerId is required');
    const cards = await this.prisma.battingScorecard.findMany({
      where: {
        playerId,
        ...(format ? { match: { format } } : {}),
      },
      include: {
        innings: { select: { bowlingTeam: { select: { id: true, name: true } } } },
      },
    });

    const map = new Map<
      number,
      { teamId: number; teamName: string; innings: number; runs: number; balls: number; dismissals: number; highestScore: number }
    >();

    for (const c of cards) {
      const opp = c.innings.bowlingTeam;
      const cur = map.get(opp.id) ?? {
        teamId: opp.id,
        teamName: opp.name,
        innings: 0,
        runs: 0,
        balls: 0,
        dismissals: 0,
        highestScore: 0,
      };
      cur.innings += 1;
      cur.runs += c.runs;
      cur.balls += c.ballsFaced;
      if (c.isOut) cur.dismissals += 1;
      if (c.runs > cur.highestScore) cur.highestScore = c.runs;
      map.set(opp.id, cur);
    }

    return Array.from(map.values()).map((r) => ({
      ...r,
      average: r.dismissals > 0 ? Number((r.runs / r.dismissals).toFixed(2)) : null,
      strikeRate: r.balls > 0 ? Number(((r.runs / r.balls) * 100).toFixed(2)) : null,
    }));
  }

  async getBowlingAnalytics(bowlerId: number, format?: string) {
    if (!bowlerId) throw new BadRequestException('bowlerId is required');
    const cards = await this.prisma.bowlingScorecard.findMany({
      where: { playerId: bowlerId, ...(format ? { match: { format } } : {}) },
      include: {
        match: { select: { id: true, matchDate: true, format: true, venue: { select: { id: true, name: true } } } },
      },
      orderBy: { match: { matchDate: 'desc' } },
    });

    const legalBalls = cards.reduce((s, c) => s + c.legalBalls, 0);
    const runsConceded = cards.reduce((s, c) => s + c.runsConceded, 0);
    const wickets = cards.reduce((s, c) => s + c.wickets, 0);
    const dotBalls = cards.reduce((s, c) => s + c.dotBalls, 0);

    return {
      bowlerId,
      innings: cards.length,
      legalBalls,
      overs: Number(`${Math.floor(legalBalls / 6)}.${legalBalls % 6}`),
      runsConceded,
      wickets,
      economy: legalBalls > 0 ? Number((runsConceded / (legalBalls / 6)).toFixed(2)) : null,
      average: wickets > 0 ? Number((runsConceded / wickets).toFixed(2)) : null,
      strikeRate: wickets > 0 ? Number((legalBalls / wickets).toFixed(2)) : null,
      dotBallPct: legalBalls > 0 ? Number(((dotBalls / legalBalls) * 100).toFixed(2)) : null,
      recentSpells: cards.slice(0, 15),
    };
  }
}
