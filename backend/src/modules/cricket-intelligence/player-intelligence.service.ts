import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const NON_BOWLER_DISMISSALS = [
  'run out',
  'retired hurt',
  'retired out',
  'retired not out',
  'obstructing the field',
  'handled the ball',
  'timed out',
];

@Injectable()
export class PlayerIntelligenceService {
  private readonly logger = new Logger(PlayerIntelligenceService.name);
  private exactDeliveryCache: { count: number; fetchedAt: number } | null = null;
  private lastEnrichmentAt: string | null = null;
  private lastMatchupSyncAt: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Format-aware SQL phase expression:
   * - T20: 0..5 POWERPLAY, 6..14 MIDDLE, 15+ DEATH
   * - ODI: 0..9 POWERPLAY, 10..39 MIDDLE, 40+ DEATH
   * - Test / Other: INNINGS (never mislabeled as T20 Powerplay/Death)
   */
  private phaseSqlExpr(format?: string): Prisma.Sql {
    const f = (format || 'ALL').toUpperCase();
    if (f === 'T20') {
      return Prisma.sql`CASE
        WHEN d.over_number < 6 THEN 'POWERPLAY'
        WHEN d.over_number < 15 THEN 'MIDDLE'
        ELSE 'DEATH'
      END`;
    }
    if (f === 'ODI') {
      return Prisma.sql`CASE
        WHEN d.over_number < 10 THEN 'POWERPLAY'
        WHEN d.over_number < 40 THEN 'MIDDLE'
        ELSE 'DEATH'
      END`;
    }
    if (f === 'TEST' || f === 'OTHER') {
      return Prisma.sql`'INNINGS'`;
    }
    return Prisma.sql`CASE
      WHEN UPPER(m.format) = 'T20' THEN
        CASE WHEN d.over_number < 6 THEN 'POWERPLAY' WHEN d.over_number < 15 THEN 'MIDDLE' ELSE 'DEATH' END
      WHEN UPPER(m.format) = 'ODI' THEN
        CASE WHEN d.over_number < 10 THEN 'POWERPLAY' WHEN d.over_number < 40 THEN 'MIDDLE' ELSE 'DEATH' END
      ELSE 'INNINGS'
    END`;
  }

  private computeReliability(balls: number): string {
    if (balls <= 0) return 'NO_DATA';
    if (balls < 18) return 'LOW_SAMPLE';
    if (balls < 48) return 'MODERATE_SAMPLE';
    return 'STRONG_SAMPLE';
  }

  async getOverview() {
    const [
      totalPlayers,
      withFullName,
      withDob,
      withCountry,
      withBattingStyle,
      withBowlingStyle,
      withRole,
      battingCards,
      bowlingCards,
      derivedFactsCount,
      distinctPlayersFacted,
      storedMatchupsCount,
      deliveriesEst,
      lastFactRow,
    ] = await Promise.all([
      this.prisma.player.count(),
      this.prisma.player.count({ where: { fullName: { not: null } } }),
      this.prisma.player.count({ where: { dateOfBirth: { not: null } } }),
      this.prisma.player.count({ where: { country: { not: null } } }),
      this.prisma.player.count({ where: { battingStyle: { not: null } } }),
      this.prisma.player.count({ where: { bowlingStyle: { not: null } } }),
      this.prisma.player.count({ where: { role: { not: null } } }),
      this.prisma.battingScorecard.count(),
      this.prisma.bowlingScorecard.count(),
      this.prisma.ciPlayerProfileFact.count(),
      this.prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT COUNT(DISTINCT player_id)::bigint AS cnt FROM ci_player_profile_facts
      `,
      this.prisma.ciBatterBowlerMatchup.count(),
      this.prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT reltuples::bigint AS cnt FROM pg_class WHERE relname = 'match_deliveries'
      `,
      this.prisma.ciPlayerProfileFact.findFirst({ orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }),
    ]);

    // Cache exact count for 10 min so overview stays fast while reporting honest exact vs reltuples
    const now = Date.now();
    if (!this.exactDeliveryCache || now - this.exactDeliveryCache.fetchedAt > 10 * 60 * 1000) {
      const exactRows = await this.prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT COUNT(*)::bigint AS cnt FROM match_deliveries
      `;
      this.exactDeliveryCache = { count: Number(exactRows[0]?.cnt ?? 0), fetchedAt: now };
    }

    return {
      totalCanonicalPlayers: totalPlayers,
      profileCoverage: {
        withFullName,
        withDateOfBirth: withDob,
        withCountry,
        withBattingStyle,
        withBowlingStyle,
        withRole,
      },
      performanceRecords: {
        battingScorecards: battingCards,
        bowlingScorecards: bowlingCards,
        approxDeliveriesIndexed: Number(deliveriesEst[0]?.cnt ?? 0),
        exactDeliveriesIndexed: this.exactDeliveryCache.count,
        derivedIntelligenceFacts: derivedFactsCount,
        distinctPlayersWithDerivedFacts: Number(distinctPlayersFacted[0]?.cnt ?? 0),
        storedMatchupsCount,
      },
      automation: {
        lastEnrichmentAt: this.lastEnrichmentAt ?? lastFactRow?.updatedAt?.toISOString() ?? null,
        lastMatchupSyncAt: this.lastMatchupSyncAt,
      },
      note: 'All statistics computed from existing Cricsheet historical records (zero duplicate delivery imports). Missing official attributes remain NULL/UNKNOWN.',
    };
  }

  async searchPlayers(query = '', limit = 20) {
    const q = query.trim();
    const take = Math.min(50, Math.max(1, limit));
    return this.prisma.player.findMany({
      where: q
        ? {
            OR: [
              { fullName: { contains: q, mode: 'insensitive' } },
              { name: { contains: q, mode: 'insensitive' } },
            ],
          }
        : undefined,
      select: {
        id: true,
        name: true,
        fullName: true,
        country: true,
        role: true,
        battingStyle: true,
        bowlingStyle: true,
        dateOfBirth: true,
        _count: {
          select: {
            battingScorecards: true,
            bowlingScorecards: true,
          },
        },
      },
      orderBy: q ? [{ fullName: 'asc' }] : [{ battingScorecards: { _count: 'desc' } }],
      take,
    });
  }

  async getPlayerDossier(playerId: number, format?: string) {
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
        dateOfBirth: true,
        cricsheetRegistryId: true,
      },
    });
    if (!player) throw new NotFoundException(`Player ${playerId} not found`);

    const fmtFilter = format && format !== 'ALL' ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const phaseExpr = this.phaseSqlExpr(format);

    const [batAgg, bowlAgg, batPhases, bowlPhases, recentBat, recentBowl, storedFacts] = await Promise.all([
      this.prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT
          COUNT(*)::int AS innings,
          COALESCE(SUM(bs.runs), 0)::int AS runs,
          COALESCE(SUM(bs.balls_faced), 0)::int AS balls,
          COALESCE(SUM(bs.fours), 0)::int AS fours,
          COALESCE(SUM(bs.sixes), 0)::int AS sixes,
          COALESCE(SUM(CASE WHEN bs.is_out THEN 1 ELSE 0 END), 0)::int AS outs,
          COALESCE(SUM(CASE WHEN NOT bs.is_out THEN 1 ELSE 0 END), 0)::int AS not_outs,
          COALESCE(SUM(CASE WHEN bs.runs >= 100 THEN 1 ELSE 0 END), 0)::int AS hundreds,
          COALESCE(SUM(CASE WHEN bs.runs >= 50 AND bs.runs < 100 THEN 1 ELSE 0 END), 0)::int AS fifties
        FROM batting_scorecards bs
        JOIN matches m ON m.id = bs.match_id
        WHERE bs.player_id = ${playerId} ${fmtFilter}
      `),
      this.prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT
          COUNT(*)::int AS innings,
          COALESCE(SUM(bw.legal_balls), 0)::int AS legal_balls,
          COALESCE(SUM(bw.runs_conceded), 0)::int AS runs_conceded,
          COALESCE(SUM(bw.wickets), 0)::int AS wickets,
          COALESCE(SUM(bw.maidens), 0)::int AS maidens,
          COALESCE(SUM(bw.wides), 0)::int AS wides,
          COALESCE(SUM(bw.noballs), 0)::int AS noballs,
          COALESCE(SUM(bw.dot_balls), 0)::int AS dots
        FROM bowling_scorecards bw
        JOIN matches m ON m.id = bw.match_id
        WHERE bw.player_id = ${playerId} ${fmtFilter}
      `),
      this.prisma.$queryRaw<Array<{ phase: string; balls: number; runs: number; dots: number; boundaries: number }>>(Prisma.sql`
        SELECT
          ${phaseExpr} AS phase,
          SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END)::int AS balls,
          COALESCE(SUM(d.runs_batter), 0)::int AS runs,
          SUM(CASE WHEN d.wide_runs = 0 AND d.runs_batter = 0 THEN 1 ELSE 0 END)::int AS dots,
          SUM(CASE WHEN d.runs_batter IN (4, 6) THEN 1 ELSE 0 END)::int AS boundaries
        FROM match_deliveries d
        JOIN matches m ON m.id = d.match_id
        WHERE d.batter_id = ${playerId} ${fmtFilter}
        GROUP BY 1
      `),
      this.prisma.$queryRaw<Array<{ phase: string; legal_balls: number; runs_conceded: number; wickets: number; dots: number }>>(Prisma.sql`
        SELECT
          ${phaseExpr} AS phase,
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END)::int AS legal_balls,
          COALESCE(SUM(d.runs_batter + d.wide_runs + d.noball_runs), 0)::int AS runs_conceded,
          SUM(CASE WHEN d.is_wicket AND d.player_out_id IS NOT NULL AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN (${Prisma.join(NON_BOWLER_DISMISSALS)}) THEN 1 ELSE 0 END)::int AS wickets,
          SUM(CASE WHEN d.is_legal_delivery AND d.runs_batter + d.wide_runs + d.noball_runs = 0 THEN 1 ELSE 0 END)::int AS dots
        FROM match_deliveries d
        JOIN matches m ON m.id = d.match_id
        WHERE d.bowler_id = ${playerId} ${fmtFilter}
        GROUP BY 1
      `),
      this.prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT m.id AS match_id, m.match_date, m.format, bs.runs, bs.balls_faced, bs.fours, bs.sixes, bs.is_out, bs.dismissal_kind
        FROM batting_scorecards bs
        JOIN matches m ON m.id = bs.match_id
        WHERE bs.player_id = ${playerId} ${fmtFilter}
        ORDER BY m.match_date DESC, m.id DESC
        LIMIT 10
      `),
      this.prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT m.id AS match_id, m.match_date, m.format, bw.overs, bw.legal_balls, bw.runs_conceded, bw.wickets, bw.maidens, bw.economy
        FROM bowling_scorecards bw
        JOIN matches m ON m.id = bw.match_id
        WHERE bw.player_id = ${playerId} ${fmtFilter}
        ORDER BY m.match_date DESC, m.id DESC
        LIMIT 10
      `),
      this.prisma.ciPlayerProfileFact.findMany({
        where: { playerId },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    const b = batAgg[0] || {};
    const bw = bowlAgg[0] || {};
    const bRuns = Number(b.runs ?? 0);
    const bBalls = Number(b.balls ?? 0);
    const bOuts = Number(b.outs ?? 0);
    const bwBalls = Number(bw.legal_balls ?? 0);
    const bwRuns = Number(bw.runs_conceded ?? 0);
    const bwWkts = Number(bw.wickets ?? 0);

    const batSr = bBalls > 0 ? Number(((bRuns * 100) / bBalls).toFixed(2)) : null;
    const batAvg = bOuts > 0 ? Number((bRuns / bOuts).toFixed(2)) : null;
    const bowlEcon = bwBalls > 0 ? Number(((bwRuns * 6) / bwBalls).toFixed(2)) : null;
    const bowlAvg = bwWkts > 0 ? Number((bwRuns / bwWkts).toFixed(2)) : null;
    const bowlSr = bwWkts > 0 ? Number((bwBalls / bwWkts).toFixed(2)) : null;

    const derivedCharacteristics: Array<{ key: string; value: string; origin: string; sampleSize: number }> = [];
    if (bBalls >= 120 && batSr !== null) {
      derivedCharacteristics.push({
        key: 'batting_approach_derived',
        value: batSr >= 135 ? 'Aggressive' : batSr >= 110 ? 'Balanced' : 'Accumulator',
        origin: 'STATISTICALLY_DERIVED',
        sampleSize: bBalls,
      });
    }
    if (bwBalls >= 120 && bowlEcon !== null) {
      derivedCharacteristics.push({
        key: 'bowling_profile_derived',
        value: bowlEcon <= 7.0 ? 'Economical' : bwWkts / (bwBalls / 24) >= 1.2 ? 'Wicket-Taker' : 'Balanced',
        origin: 'STATISTICALLY_DERIVED',
        sampleSize: bwBalls,
      });
    }

    const phaseOrder = ['POWERPLAY', 'MIDDLE', 'DEATH', 'INNINGS'];
    const sortPhases = <T extends { phase: string }>(arr: T[]) =>
      [...arr].sort((x, y) => phaseOrder.indexOf(x.phase) - phaseOrder.indexOf(y.phase));

    return {
      player,
      formatFilter: format || 'ALL',
      phaseDefinition:
        (format || 'ALL').toUpperCase() === 'ODI'
          ? 'ODI: Powerplay (1-10), Middle (11-40), Death (41-50)'
          : (format || 'ALL').toUpperCase() === 'TEST'
            ? 'Test: Innings-level overall (no limited-overs Powerplay/Death split)'
            : (format || 'ALL').toUpperCase() === 'T20'
              ? 'T20: Powerplay (1-6), Middle (7-15), Death (16-20)'
              : 'Mixed format-aware: T20 (1-6/7-15/16-20), ODI (1-10/11-40/41-50), Test (Innings)',
      batting: {
        innings: Number(b.innings ?? 0),
        runs: bRuns,
        ballsFaced: bBalls,
        average: batAvg,
        strikeRate: batSr,
        fours: Number(b.fours ?? 0),
        sixes: Number(b.sixes ?? 0),
        notOuts: Number(b.not_outs ?? 0),
        hundreds: Number(b.hundreds ?? 0),
        fifties: Number(b.fifties ?? 0),
      },
      bowling: {
        innings: Number(bw.innings ?? 0),
        legalBalls: bwBalls,
        overs: `${Math.floor(bwBalls / 6)}.${bwBalls % 6}`,
        runsConceded: bwRuns,
        wickets: bwWkts,
        economy: bowlEcon,
        average: bowlAvg,
        strikeRate: bowlSr,
        maidens: Number(bw.maidens ?? 0),
        dots: Number(bw.dots ?? 0),
        dotBallPct: bwBalls > 0 ? Number(((Number(bw.dots ?? 0) * 100) / bwBalls).toFixed(1)) : null,
      },
      battingPhases: sortPhases(
        batPhases.map((p) => ({
          phase: p.phase,
          balls: Number(p.balls),
          runs: Number(p.runs),
          strikeRate: p.balls > 0 ? Number(((p.runs * 100) / p.balls).toFixed(1)) : null,
          dotPct: p.balls > 0 ? Number(((p.dots * 100) / p.balls).toFixed(1)) : null,
          boundaryPct: p.balls > 0 ? Number(((p.boundaries * 100) / p.balls).toFixed(1)) : null,
        })),
      ),
      bowlingPhases: sortPhases(
        bowlPhases.map((p) => ({
          phase: p.phase,
          legalBalls: Number(p.legal_balls),
          runsConceded: Number(p.runs_conceded),
          wickets: Number(p.wickets),
          economy: p.legal_balls > 0 ? Number(((p.runs_conceded * 6) / p.legal_balls).toFixed(2)) : null,
          dotPct: p.legal_balls > 0 ? Number(((p.dots * 100) / p.legal_balls).toFixed(1)) : null,
        })),
      ),
      derivedCharacteristics,
      storedFacts,
      recentBatting: recentBat,
      recentBowling: recentBowl,
    };
  }

  async getBatterVsBowlerMatchup(batterId: number, bowlerId: number, format?: string) {
    const [batter, bowler] = await Promise.all([
      this.prisma.player.findUnique({ where: { id: batterId }, select: { id: true, name: true, fullName: true } }),
      this.prisma.player.findUnique({ where: { id: bowlerId }, select: { id: true, name: true, fullName: true } }),
    ]);
    if (!batter || !bowler) throw new NotFoundException('Batter or bowler not found');

    const fmtFilter = format && format !== 'ALL' ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
    const phaseExpr = this.phaseSqlExpr(format);

    const rows = await this.prisma.$queryRaw<
      Array<{
        phase: string;
        matches: number;
        balls: number;
        runs: number;
        dismissals: number;
        dots: number;
        fours: number;
        sixes: number;
      }>
    >(Prisma.sql`
      SELECT
        ${phaseExpr} AS phase,
        COUNT(DISTINCT d.match_id)::int AS matches,
        SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END)::int AS balls,
        COALESCE(SUM(d.runs_batter), 0)::int AS runs,
        SUM(CASE WHEN d.is_wicket AND d.player_out_id = ${batterId} AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN (${Prisma.join(NON_BOWLER_DISMISSALS)}) THEN 1 ELSE 0 END)::int AS dismissals,
        SUM(CASE WHEN d.wide_runs = 0 AND d.runs_batter = 0 THEN 1 ELSE 0 END)::int AS dots,
        SUM(CASE WHEN d.runs_batter = 4 THEN 1 ELSE 0 END)::int AS fours,
        SUM(CASE WHEN d.runs_batter = 6 THEN 1 ELSE 0 END)::int AS sixes
      FROM match_deliveries d
      JOIN matches m ON m.id = d.match_id
      WHERE d.batter_id = ${batterId} AND d.bowler_id = ${bowlerId} ${fmtFilter}
      GROUP BY 1
    `);

    const totals = rows.reduce(
      (acc, r) => {
        acc.balls += Number(r.balls);
        acc.runs += Number(r.runs);
        acc.dismissals += Number(r.dismissals);
        acc.dots += Number(r.dots);
        acc.fours += Number(r.fours);
        acc.sixes += Number(r.sixes);
        acc.matches = Math.max(acc.matches, Number(r.matches));
        return acc;
      },
      { balls: 0, runs: 0, dismissals: 0, dots: 0, fours: 0, sixes: 0, matches: 0 },
    );

    const reliability = this.computeReliability(totals.balls);
    const phaseOrder = ['POWERPLAY', 'MIDDLE', 'DEATH', 'INNINGS'];

    return {
      batter,
      bowler,
      formatFilter: format || 'ALL',
      totals: {
        ...totals,
        strikeRate: totals.balls > 0 ? Number(((totals.runs * 100) / totals.balls).toFixed(2)) : null,
        average: totals.dismissals > 0 ? Number((totals.runs / totals.dismissals).toFixed(2)) : null,
        boundaryPct: totals.balls > 0 ? Number((((totals.fours + totals.sixes) * 100) / totals.balls).toFixed(1)) : null,
        dotBallPct: totals.balls > 0 ? Number(((totals.dots * 100) / totals.balls).toFixed(1)) : null,
      },
      reliability,
      smallSampleWarning:
        totals.balls < 18
          ? `Small sample (${totals.balls} balls faced). Treat as low-confidence context only.`
          : null,
      byPhase: [...rows]
        .sort((x, y) => phaseOrder.indexOf(x.phase) - phaseOrder.indexOf(y.phase))
        .map((r) => ({
          phase: r.phase,
          matches: Number(r.matches),
          balls: Number(r.balls),
          runs: Number(r.runs),
          dismissals: Number(r.dismissals),
          dots: Number(r.dots),
          fours: Number(r.fours),
          sixes: Number(r.sixes),
          strikeRate: Number(r.balls) > 0 ? Number(((Number(r.runs) * 100) / Number(r.balls)).toFixed(1)) : null,
          dotBallPct: Number(r.balls) > 0 ? Number(((Number(r.dots) * 100) / Number(r.balls)).toFixed(1)) : null,
        })),
    };
  }

  /**
   * Side-by-side comparison for Batter vs Batter OR Bowler vs Bowler using real DB stats.
   */
  async comparePlayers(player1Id: number, player2Id: number, mode: 'batter' | 'bowler' = 'batter', format?: string) {
    if (player1Id === player2Id) {
      throw new BadRequestException('Select two different players to compare.');
    }
    const [d1, d2] = await Promise.all([
      this.getPlayerDossier(player1Id, format),
      this.getPlayerDossier(player2Id, format),
    ]);

    const edges: Array<{ metric: string; leader: string; player1Value: number | null; player2Value: number | null }> = [];
    const pick = (metric: string, v1: number | null, v2: number | null, lowerIsBetter = false) => {
      let leader = 'TIE_OR_NO_DATA';
      if (v1 !== null && v2 !== null && v1 !== v2) {
        leader = lowerIsBetter
          ? v1 < v2
            ? d1.player.fullName || d1.player.name
            : d2.player.fullName || d2.player.name
          : v1 > v2
            ? d1.player.fullName || d1.player.name
            : d2.player.fullName || d2.player.name;
      }
      edges.push({ metric, leader, player1Value: v1, player2Value: v2 });
    };

    if (mode === 'bowler') {
      pick('Wickets', d1.bowling.wickets, d2.bowling.wickets, false);
      pick('Economy Rate', d1.bowling.economy, d2.bowling.economy, true);
      pick('Bowling Average', d1.bowling.average, d2.bowling.average, true);
      pick('Dot Ball %', d1.bowling.dotBallPct, d2.bowling.dotBallPct, false);
    } else {
      pick('Runs', d1.batting.runs, d2.batting.runs, false);
      pick('Batting Average', d1.batting.average, d2.batting.average, false);
      pick('Strike Rate', d1.batting.strikeRate, d2.batting.strikeRate, false);
      pick('Sixes', d1.batting.sixes, d2.batting.sixes, false);
    }

    return {
      mode,
      formatFilter: format || 'ALL',
      phaseDefinition: d1.phaseDefinition,
      player1: {
        player: d1.player,
        batting: d1.batting,
        bowling: d1.bowling,
        battingPhases: d1.battingPhases,
        bowlingPhases: d1.bowlingPhases,
        derivedCharacteristics: d1.derivedCharacteristics,
      },
      player2: {
        player: d2.player,
        batting: d2.batting,
        bowling: d2.bowling,
        battingPhases: d2.battingPhases,
        bowlingPhases: d2.bowlingPhases,
        derivedCharacteristics: d2.derivedCharacteristics,
      },
      edgeSummary: edges,
      sampleWarning:
        mode === 'bowler'
          ? d1.bowling.legalBalls < 120 || d2.bowling.legalBalls < 120
            ? 'One or both bowlers have <120 legal balls in this format.'
            : null
          : d1.batting.ballsFaced < 120 || d2.batting.ballsFaced < 120
            ? 'One or both batters have <120 balls faced in this format.'
            : null,
    };
  }

  /**
   * Read persisted top batter-vs-bowler matchup leaderboard from ci_batter_bowler_matchups.
   * Supports format AND phase filtering (ALL | POWERPLAY | MIDDLE | DEATH).
   */
  async getMatchupLeaders(format = 'T20', minBalls = 24, limit = 25, phase = 'ALL') {
    const fmt = (format || 'T20').toUpperCase();
    const ph = (phase || 'ALL').toUpperCase();
    const take = Math.min(100, Math.max(1, limit));
    const minB = Math.max(1, minBalls);

    const rows = await this.prisma.ciBatterBowlerMatchup.findMany({
      where: {
        format: fmt === 'ALL' ? undefined : fmt,
        phase: ph,
        balls: { gte: minB },
      },
      orderBy: [{ balls: 'desc' }, { dismissals: 'desc' }],
      take,
    });

    const ids = Array.from(new Set(rows.flatMap((r) => [r.batterId, r.bowlerId])));
    const players = ids.length
      ? await this.prisma.player.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true, fullName: true },
        })
      : [];
    const nameMap = new Map(players.map((p) => [p.id, p.fullName || p.name]));

    return rows.map((r) => ({
      ...r,
      batterName: nameMap.get(r.batterId) || `Player #${r.batterId}`,
      bowlerName: nameMap.get(r.bowlerId) || `Player #${r.bowlerId}`,
    }));
  }

  /**
   * Reconciles persisted SUM(POWERPLAY+MIDDLE+DEATH) against ALL rows in ci_batter_bowler_matchups.
   */
  async reconcileMatchups() {
    const rows = await this.prisma.$queryRaw<
      Array<{ total_pairs: number; matched_pairs: number; mismatched_pairs: number }>
    >`
      WITH all_rows AS (
        SELECT batter_id, bowler_id, format, balls, runs, dismissals
        FROM ci_batter_bowler_matchups WHERE phase = 'ALL'
      ),
      ph_sum AS (
        SELECT batter_id, bowler_id, format, SUM(balls) AS balls, SUM(runs) AS runs, SUM(dismissals) AS dismissals
        FROM ci_batter_bowler_matchups WHERE phase <> 'ALL'
        GROUP BY batter_id, bowler_id, format
      )
      SELECT
        COUNT(*)::int AS total_pairs,
        COALESCE(SUM(CASE WHEN a.balls = p.balls AND a.runs = p.runs AND a.dismissals = p.dismissals THEN 1 ELSE 0 END), 0)::int AS matched_pairs,
        COALESCE(SUM(CASE WHEN a.balls <> p.balls OR a.runs <> p.runs OR a.dismissals <> p.dismissals THEN 1 ELSE 0 END), 0)::int AS mismatched_pairs
      FROM all_rows a
      JOIN ph_sum p ON p.batter_id = a.batter_id AND p.bowler_id = a.bowler_id AND p.format = a.format
    `;
    const breakdown = await this.prisma.$queryRaw<Array<{ format: string; phase: string; rows: number }>>`
      SELECT format, phase, COUNT(*)::int AS rows
      FROM ci_batter_bowler_matchups
      GROUP BY 1, 2 ORDER BY 1, 2
    `;
    const r = rows[0] || { total_pairs: 0, matched_pairs: 0, mismatched_pairs: 0 };
    return {
      totalPairsChecked: Number(r.total_pairs),
      matchedPairs: Number(r.matched_pairs),
      mismatchedPairs: Number(r.mismatched_pairs),
      reconciled: Number(r.mismatched_pairs) === 0 && Number(r.total_pairs) > 0,
      breakdown,
    };
  }

  /**
   * Multi-Source Research Monitor: real SQL metrics for sources, verified/derived/AI-suggested facts,
   * conflicts, profile completeness, and phase-level matchup coverage.
   */
  async getMultiSourceMonitor() {
    const [sources, factBreakdown, playersCov, conflictCount, reconciliation, wikiResearched] = await Promise.all([
      this.prisma.ciSource.findMany({
        orderBy: [{ enabled: 'desc' }, { code: 'asc' }],
        include: { _count: { select: { jobs: true, records: true } } },
      }),
      this.prisma.$queryRaw<Array<{ fact_origin: string; verification_status: string; rows: number; distinct_players: number }>>`
        SELECT fact_origin, verification_status, COUNT(*)::int AS rows, COUNT(DISTINCT player_id)::int AS distinct_players
        FROM ci_player_profile_facts
        GROUP BY 1, 2 ORDER BY 1, 2
      `,
      this.prisma.$queryRaw<Array<{
        total: number; full_name: number; dob: number; country: number;
        batting_style: number; bowling_style: number; role: number;
      }>>`
        SELECT
          COUNT(*)::int AS total,
          COUNT(full_name)::int AS full_name,
          COUNT(date_of_birth)::int AS dob,
          COUNT(country)::int AS country,
          COUNT(batting_style)::int AS batting_style,
          COUNT(bowling_style)::int AS bowling_style,
          COUNT(role)::int AS role
        FROM players
      `,
      this.prisma.ciPlayerProfileFact.count({ where: { verificationStatus: 'CONFLICT' } }),
      this.reconcileMatchups(),
      this.prisma.$queryRaw<Array<{ cnt: number }>>`
        SELECT COUNT(DISTINCT player_id)::int AS cnt
        FROM ci_player_profile_facts
        WHERE source_code = 'wikipedia_cricket_api'
      `,
    ]);

    const byOrigin = {
      OFFICIAL_VERIFIED: 0,
      INDEPENDENTLY_CORROBORATED: 0,
      SOURCE_REPORTED: 0,
      STATISTICALLY_DERIVED: 0,
      AI_SUGGESTED: 0,
    };
    for (const row of factBreakdown) {
      if (row.fact_origin in byOrigin) {
        byOrigin[row.fact_origin as keyof typeof byOrigin] += Number(row.rows);
      }
    }

    const pc = playersCov[0];
    return {
      sources: sources.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        category: s.category,
        licenseName: s.licenseName,
        commercialPermission: s.commercialPermission,
        attributionRequired: s.attributionRequired,
        reliabilityStatus: s.reliabilityStatus,
        enabled: s.enabled,
        lastSuccessAt: s.lastSuccessAt,
        lastErrorAt: s.lastErrorAt,
        lastErrorMessage: s.lastErrorMessage,
        jobsCount: s._count.jobs,
        recordsCount: s._count.records,
      })),
      playersResearchedViaWikipedia: Number(wikiResearched[0]?.cnt ?? 0),
      factsByOrigin: byOrigin,
      factBreakdown,
      conflictingFacts: conflictCount,
      profileCompleteness: {
        totalPlayers: Number(pc?.total ?? 0),
        withFullName: Number(pc?.full_name ?? 0),
        withDateOfBirth: Number(pc?.dob ?? 0),
        withCountry: Number(pc?.country ?? 0),
        withBattingStyle: Number(pc?.batting_style ?? 0),
        withBowlingStyle: Number(pc?.bowling_style ?? 0),
        withRole: Number(pc?.role ?? 0),
      },
      matchupReconciliation: reconciliation,
      lastEnrichmentAt: this.lastEnrichmentAt,
      lastMatchupSyncAt: this.lastMatchupSyncAt,
    };
  }

  /**
   * Real live point-in-time-safe player intelligence feature diagnostics for a given match.
   * Uses strictly each team's PREVIOUS match XI (match_date < target.match_date) — ZERO leakage!
   */
  async getFeatureDiagnostics(matchId?: number) {
    const match = matchId
      ? await this.prisma.match.findUnique({
          where: { id: matchId },
          select: { id: true, matchDate: true, format: true, team1Id: true, team2Id: true, team1: { select: { name: true } }, team2: { select: { name: true } } },
        })
      : await this.prisma.match.findFirst({
          where: { winnerId: { not: null } },
          orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
          select: { id: true, matchDate: true, format: true, team1Id: true, team2Id: true, team1: { select: { name: true } }, team2: { select: { name: true } } },
        });
    if (!match) throw new NotFoundException('Match not found for feature diagnostics');

    const computeTeamPrevXi = async (teamId: number) => {
      const prevRows = await this.prisma.$queryRaw<Array<{ match_id: number; match_date: Date }>>(Prisma.sql`
        SELECT m.id AS match_id, m.match_date
        FROM matches m
        WHERE (m.team1_id = ${teamId} OR m.team2_id = ${teamId})
          AND m.match_date < ${match.matchDate}
          AND m.winner_id IS NOT NULL
        ORDER BY m.match_date DESC, m.id DESC
        LIMIT 1
      `);
      if (!prevRows.length) {
        return { previousMatchId: null, previousMatchDate: null, xiCount: 0, batRunsAvg5: null, batSrAvg5: null, bowlEconAvg5: null, bowlWktsAvg5: null, playersWithPriorForm: 0 };
      }
      const prevMid = prevRows[0].match_id;
      const batPlayers = await this.prisma.$queryRaw<Array<{ player_id: number }>>(Prisma.sql`
        SELECT DISTINCT bs.player_id
        FROM batting_scorecards bs
        JOIN match_innings i ON i.id = bs.innings_id
        WHERE bs.match_id = ${prevMid} AND i.batting_team_id = ${teamId}
      `);
      const pIds = batPlayers.map((p) => p.player_id);
      if (!pIds.length) {
        return { previousMatchId: prevMid, previousMatchDate: prevRows[0].match_date, xiCount: 0, batRunsAvg5: null, batSrAvg5: null, bowlEconAvg5: null, bowlWktsAvg5: null, playersWithPriorForm: 0 };
      }

      const batStats = await this.prisma.$queryRaw<Array<{ player_id: number; runs: number; balls: number }>>(Prisma.sql`
        WITH ranked AS (
          SELECT bs.player_id, bs.runs, bs.balls_faced,
                 ROW_NUMBER() OVER (PARTITION BY bs.player_id ORDER BY m.match_date DESC, m.id DESC) AS rn
          FROM batting_scorecards bs
          JOIN matches m ON m.id = bs.match_id
          WHERE bs.player_id IN (${Prisma.join(pIds)})
            AND m.match_date < ${match.matchDate}
        )
        SELECT player_id, COALESCE(SUM(runs), 0)::int AS runs, COALESCE(SUM(balls_faced), 0)::int AS balls
        FROM ranked WHERE rn <= 5 GROUP BY player_id
      `);
      const bowlStats = await this.prisma.$queryRaw<Array<{ player_id: number; rc: number; lb: number; wk: number }>>(Prisma.sql`
        WITH ranked AS (
          SELECT bw.player_id, bw.runs_conceded, bw.legal_balls, bw.wickets,
                 ROW_NUMBER() OVER (PARTITION BY bw.player_id ORDER BY m.match_date DESC, m.id DESC) AS rn
          FROM bowling_scorecards bw
          JOIN matches m ON m.id = bw.match_id
          WHERE bw.player_id IN (${Prisma.join(pIds)})
            AND m.match_date < ${match.matchDate}
        )
        SELECT player_id, COALESCE(SUM(runs_conceded), 0)::int AS rc, COALESCE(SUM(legal_balls), 0)::int AS lb, COALESCE(SUM(wickets), 0)::int AS wk
        FROM ranked WHERE rn <= 5 GROUP BY player_id
      `);

      const batRunsAvg5 = batStats.length
        ? Number((batStats.reduce((a, r) => a + r.runs / 5, 0) / batStats.length).toFixed(2))
        : null;
      const totR = batStats.reduce((a, r) => a + r.runs, 0);
      const totB = batStats.reduce((a, r) => a + r.balls, 0);
      const batSrAvg5 = totB >= 10 ? Number(((totR * 100) / totB).toFixed(2)) : null;

      const totRc = bowlStats.reduce((a, r) => a + r.rc, 0);
      const totLb = bowlStats.reduce((a, r) => a + r.lb, 0);
      const totWk = bowlStats.reduce((a, r) => a + r.wk, 0);
      const bowlEconAvg5 = totLb >= 12 ? Number(((totRc * 6) / totLb).toFixed(2)) : null;
      const bowlWktsAvg5 = bowlStats.length ? Number((totWk / bowlStats.length).toFixed(2)) : null;

      return {
        previousMatchId: prevMid,
        previousMatchDate: prevRows[0].match_date,
        xiCount: pIds.length,
        playersWithPriorForm: batStats.length,
        batRunsAvg5,
        batSrAvg5,
        bowlEconAvg5,
        bowlWktsAvg5,
      };
    };

    const [t1Diag, t2Diag] = await Promise.all([
      computeTeamPrevXi(match.team1Id),
      computeTeamPrevXi(match.team2Id),
    ]);

    const features = {
      t1_prevxi_bat_runs_5: t1Diag.batRunsAvg5,
      t2_prevxi_bat_runs_5: t2Diag.batRunsAvg5,
      t1_prevxi_sr_5: t1Diag.batSrAvg5,
      t2_prevxi_sr_5: t2Diag.batSrAvg5,
      t1_prevxi_bowl_econ_5: t1Diag.bowlEconAvg5,
      t2_prevxi_bowl_econ_5: t2Diag.bowlEconAvg5,
      t1_prevxi_bowl_wkts_5: t1Diag.bowlWktsAvg5,
      t2_prevxi_bowl_wkts_5: t2Diag.bowlWktsAvg5,
    };
    const requested = Object.keys(features).length;
    const generated = Object.values(features).filter((v) => v !== null).length;

    return {
      match: {
        id: match.id,
        matchDate: match.matchDate,
        format: match.format,
        team1: match.team1.name,
        team2: match.team2.name,
      },
      leakageValidation: {
        status: 'PASS_STRICT_POINT_IN_TIME',
        rule: 'previous_match_xi AND prev_m.match_date < target_match.match_date',
      },
      team1: t1Diag,
      team2: t2Diag,
      featuresRequested: requested,
      featuresGenerated: generated,
      featuresMissing: requested - generated,
      featureAvailabilityPct: Number(((generated * 100) / requested).toFixed(1)),
      features,
    };
  }

  /**
   * Read-only Shadow Comparison Path:
   * Fetches the REAL stored V18 champion prediction from `match_predictions` and pairs it
   * side-by-side with strict point-in-time context-aware player intelligence features.
   * NEVER writes to `match_predictions` or replaces the V18 champion!
   */
  async getShadowPrediction(matchId?: number) {
    const champ = matchId
      ? await this.prisma.matchPrediction.findFirst({
          where: { matchId },
          orderBy: { generatedAt: 'desc' },
        })
      : await this.prisma.matchPrediction.findFirst({
          where: { modelVersion: { contains: 'v18' } },
          orderBy: { generatedAt: 'desc' },
        });

    const targetMatchId = matchId ?? champ?.matchId;
    const diag = await this.getFeatureDiagnostics(targetMatchId);

    const t1Bat = diag.features.t1_prevxi_bat_runs_5;
    const t2Bat = diag.features.t2_prevxi_bat_runs_5;
    const t1Ec = diag.features.t1_prevxi_bowl_econ_5;
    const t2Ec = diag.features.t2_prevxi_bowl_econ_5;

    let shadowSignal = 'NEUTRAL_OR_INSUFFICIENT_DATA';
    if (t1Bat !== null && t2Bat !== null && t1Ec !== null && t2Ec !== null) {
      const batEdge = t1Bat - t2Bat;
      const bowlEdge = t2Ec - t1Ec;
      const net = batEdge * 0.4 + bowlEdge * 2.5;
      shadowSignal = net > 1.0 ? `SLIGHT_EDGE_${diag.match.team1}` : net < -1.0 ? `SLIGHT_EDGE_${diag.match.team2}` : 'EVEN';
    }

    return {
      mode: 'SHADOW_READ_ONLY',
      championProtected: true,
      match: diag.match,
      championV18: champ
        ? {
            predictionId: champ.id,
            modelVersion: champ.modelVersion,
            stage: champ.predictionStage,
            teamAWinProbability: champ.teamAWinProbability,
            teamBWinProbability: champ.teamBWinProbability,
            confidenceLevel: champ.confidenceLevel,
            generatedAt: champ.generatedAt,
          }
        : null,
      shadowPlayerIntelligence: {
        status: diag.featureAvailabilityPct > 0 ? 'FEATURES_AVAILABLE' : 'INSUFFICIENT_PRIOR_HISTORY',
        shadowSignal,
        featureAvailabilityPct: diag.featureAvailabilityPct,
        features: diag.features,
        leakageValidation: diag.leakageValidation,
        note: 'Shadow context signal is diagnostic only and does NOT modify or override the V18 champion prediction.',
      },
    };
  }

  /**
   * Task 30: Idempotent automatic prediction resolution & evaluation.
   * Finds any completed match_predictions missing a row in `prediction_evaluations`
   * and inserts exactly ONE evaluation record without ever modifying historical `match_predictions`.
   */
  async autoResolvePendingPredictions(): Promise<{
    scannedMissing: number;
    inserted: number;
    stillMissing: number;
    duplicates: number;
    totalEvaluations: number;
  }> {
    const missing = await this.prisma.$queryRaw<
      Array<{
        id: number;
        match_id: number;
        prediction_stage: string | null;
        predicted_team_id: number | null;
        team_a_win_probability: number | null;
        format: string | null;
        team1_id: number;
        team2_id: number;
        winner_id: number;
        result_type: string | null;
      }>
    >`
      SELECT
        mp.id,
        mp.match_id,
        mp.prediction_stage,
        mp.predicted_team_id,
        mp.team_a_win_probability,
        m.format,
        m.team1_id,
        m.team2_id,
        m.winner_id,
        m.result_type
      FROM match_predictions mp
      JOIN matches m ON m.id = mp.match_id
      LEFT JOIN prediction_evaluations pe ON pe.prediction_id = mp.id
      WHERE pe.id IS NULL
        AND m.winner_id IS NOT NULL
        AND m.winner_id IN (m.team1_id, m.team2_id)
      ORDER BY mp.id ASC
      LIMIT 200
    `;

    let inserted = 0;
    for (const row of missing) {
      const rawPa = Number(row.team_a_win_probability ?? 0.5);
      let probA = rawPa > 1.0 ? rawPa / 100.0 : rawPa;
      probA = Math.max(1e-6, Math.min(1.0 - 1e-6, probA));
      const predTid = row.predicted_team_id ?? (probA >= 0.5 ? row.team1_id : row.team2_id);
      const y = row.winner_id === row.team1_id ? 1.0 : 0.0;
      const correct = predTid === row.winner_id;
      const logLoss = Number((-(y * Math.log(probA) + (1.0 - y) * Math.log(1.0 - probA))).toFixed(5));
      const brierScore = Number(((probA - y) ** 2).toFixed(5));
      const actualResult = `winner_id=${row.winner_id} (${row.result_type || 'completed'})`;

      const affected = await this.prisma.$executeRaw`
        INSERT INTO prediction_evaluations (
          prediction_id, match_id, format, prediction_stage,
          actual_winner_id, actual_result, correct_outcome, baseline_correct,
          log_loss, baseline_log_loss, brier_score, baseline_brier,
          evaluation_status, evaluated_at
        ) VALUES (
          ${row.id}, ${row.match_id}, ${row.format || 'Unknown'}, ${row.prediction_stage || 'early'},
          ${row.winner_id}, ${actualResult}, ${correct}, false,
          ${logLoss}, 0.693, ${brierScore}, 0.25,
          'evaluated', NOW()
        )
        ON CONFLICT (prediction_id) DO NOTHING
      `;
      if (affected > 0) inserted += 1;
    }

    const [totRows, missRows, dupRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ c: bigint }>>`SELECT COUNT(*)::bigint AS c FROM prediction_evaluations`,
      this.prisma.$queryRaw<Array<{ c: bigint }>>`
        SELECT COUNT(*)::bigint AS c
        FROM match_predictions mp
        JOIN matches m ON m.id = mp.match_id
        LEFT JOIN prediction_evaluations pe ON pe.prediction_id = mp.id
        WHERE pe.id IS NULL AND m.winner_id IS NOT NULL AND m.winner_id IN (m.team1_id, m.team2_id)
      `,
      this.prisma.$queryRaw<Array<{ c: bigint }>>`
        SELECT (COUNT(*) - COUNT(DISTINCT prediction_id))::bigint AS c FROM prediction_evaluations
      `,
    ]);

    const res = {
      scannedMissing: missing.length,
      inserted,
      stillMissing: Number(missRows[0]?.c ?? 0),
      duplicates: Number(dupRows[0]?.c ?? 0),
      totalEvaluations: Number(totRows[0]?.c ?? 0),
    };
    this.logger.log(
      `Auto prediction resolution OK: scanned=${res.scannedMissing}, inserted=${res.inserted}, stillMissing=${res.stillMissing}, duplicates=${res.duplicates}, total=${res.totalEvaluations}`,
    );
    return res;
  }

  /**
   * Checkpointed incremental enrichment: selects active players who do NOT yet have
   * derived profile facts in ci_player_profile_facts so every scheduler cycle expands
   * coverage beyond the initial top 25 players. Never invents official styles.
   */
  async runIncrementalDerivedEnrichment(
    limit = 50,
  ): Promise<{ processed: number; factsUpserted: number; remainingPlayersEstimate: number }> {
    const batchSize = Math.min(100, Math.max(1, limit));

    // Pick players NOT yet enriched with batting_approach_derived or bowling_profile_derived
    const pendingPlayers = await this.prisma.$queryRaw<Array<{ id: number; name: string }>>(Prisma.sql`
      SELECT p.id, p.name
      FROM players p
      LEFT JOIN (
        SELECT player_id, COUNT(*)::int AS card_cnt
        FROM batting_scorecards
        GROUP BY player_id
      ) bc ON bc.player_id = p.id
      LEFT JOIN (
        SELECT player_id, COUNT(*)::int AS bowl_cnt
        FROM bowling_scorecards
        GROUP BY player_id
      ) bw ON bw.player_id = p.id
      WHERE (COALESCE(bc.card_cnt, 0) + COALESCE(bw.bowl_cnt, 0)) >= 3
        AND NOT EXISTS (
          SELECT 1 FROM ci_player_profile_facts f
          WHERE f.player_id = p.id
            AND f.source_code = 'cricsheet_stats_engine'
            AND f.fact_key IN ('batting_approach_derived', 'bowling_profile_derived')
        )
      ORDER BY (COALESCE(bc.card_cnt, 0) + COALESCE(bw.bowl_cnt, 0)) DESC
      LIMIT ${batchSize}
    `);

    let factsUpserted = 0;
    for (const p of pendingPlayers) {
      const [batAgg, bowlAgg] = await Promise.all([
        this.prisma.battingScorecard.aggregate({
          where: { playerId: p.id },
          _sum: { runs: true, ballsFaced: true },
          _count: true,
        }),
        this.prisma.bowlingScorecard.aggregate({
          where: { playerId: p.id },
          _sum: { legalBalls: true, runsConceded: true, wickets: true },
          _count: true,
        }),
      ]);

      const bBalls = batAgg._sum.ballsFaced ?? 0;
      const bRuns = batAgg._sum.runs ?? 0;
      if (bBalls >= 30) {
        const sr = Number(((bRuns * 100) / bBalls).toFixed(2));
        const val = sr >= 135 ? 'Aggressive' : sr >= 110 ? 'Balanced' : 'Accumulator';
        await this.prisma.ciPlayerProfileFact.upsert({
          where: {
            playerId_factKey_sourceCode: {
              playerId: p.id,
              factKey: 'batting_approach_derived',
              sourceCode: 'cricsheet_stats_engine',
            },
          },
          update: {
            factValue: val,
            sampleSize: bBalls,
            evidenceJson: { runs: bRuns, balls: bBalls, strikeRate: sr, innings: batAgg._count },
          },
          create: {
            playerId: p.id,
            factKey: 'batting_approach_derived',
            factValue: val,
            factOrigin: 'STATISTICALLY_DERIVED',
            sourceCode: 'cricsheet_stats_engine',
            sourceRef: `local://players/${p.id}/batting`,
            sampleSize: bBalls,
            verificationStatus: 'VERIFIED',
            confidenceScore: bBalls >= 300 ? 0.9 : bBalls >= 120 ? 0.78 : 0.62,
            evidenceJson: { runs: bRuns, balls: bBalls, strikeRate: sr, innings: batAgg._count },
          },
        });
        factsUpserted += 1;
      }

      const bwBalls = bowlAgg._sum.legalBalls ?? 0;
      const bwRuns = bowlAgg._sum.runsConceded ?? 0;
      const bwWkts = bowlAgg._sum.wickets ?? 0;
      if (bwBalls >= 30) {
        const econ = Number(((bwRuns * 6) / bwBalls).toFixed(2));
        const val = econ <= 7.0 ? 'Economical' : bwWkts >= 25 ? 'Wicket-Taker' : 'Balanced';
        await this.prisma.ciPlayerProfileFact.upsert({
          where: {
            playerId_factKey_sourceCode: {
              playerId: p.id,
              factKey: 'bowling_profile_derived',
              sourceCode: 'cricsheet_stats_engine',
            },
          },
          update: {
            factValue: val,
            sampleSize: bwBalls,
            evidenceJson: { legalBalls: bwBalls, runsConceded: bwRuns, wickets: bwWkts, economy: econ },
          },
          create: {
            playerId: p.id,
            factKey: 'bowling_profile_derived',
            factValue: val,
            factOrigin: 'STATISTICALLY_DERIVED',
            sourceCode: 'cricsheet_stats_engine',
            sourceRef: `local://players/${p.id}/bowling`,
            sampleSize: bwBalls,
            verificationStatus: 'VERIFIED',
            confidenceScore: bwBalls >= 300 ? 0.9 : bwBalls >= 120 ? 0.78 : 0.62,
            evidenceJson: { legalBalls: bwBalls, runsConceded: bwRuns, wickets: bwWkts, economy: econ },
          },
        });
        factsUpserted += 1;
      }

      // Guarantee marker if player had <30 balls in both so checkpoint advances cleanly
      if (bBalls < 30 && bwBalls < 30) {
        await this.prisma.ciPlayerProfileFact.upsert({
          where: {
            playerId_factKey_sourceCode: {
              playerId: p.id,
              factKey: 'batting_approach_derived',
              sourceCode: 'cricsheet_stats_engine',
            },
          },
          update: { sampleSize: bBalls },
          create: {
            playerId: p.id,
            factKey: 'batting_approach_derived',
            factValue: 'LOW_SAMPLE',
            factOrigin: 'STATISTICALLY_DERIVED',
            sourceCode: 'cricsheet_stats_engine',
            sourceRef: `local://players/${p.id}/batting`,
            sampleSize: bBalls,
            verificationStatus: 'PARTIAL',
            confidenceScore: 0.25,
            evidenceJson: { runs: bRuns, balls: bBalls, bowlingBalls: bwBalls, note: 'Under 30 balls minimum' },
          },
        });
        factsUpserted += 1;
      }
    }

    const remRows = await this.prisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*)::bigint AS cnt
      FROM players p
      WHERE NOT EXISTS (
        SELECT 1 FROM ci_player_profile_facts f
        WHERE f.player_id = p.id
          AND f.source_code = 'cricsheet_stats_engine'
          AND f.fact_key IN ('batting_approach_derived', 'bowling_profile_derived')
      )
    `;

    this.lastEnrichmentAt = new Date().toISOString();
    const remainingPlayersEstimate = Number(remRows[0]?.cnt ?? 0);
    this.logger.log(
      `Checkpointed player enrichment OK: processed=${pendingPlayers.length}, factsUpserted=${factsUpserted}, remaining=${remainingPlayersEstimate}`,
    );
    return { processed: pendingPlayers.length, factsUpserted, remainingPlayersEstimate };
  }

  /**
   * Computes & persists top real batter-vs-bowler matchup aggregates for T20 and ODI
   * into ci_batter_bowler_matchups (format-aware, idempotent upsert).
   */
  async syncTopMatchups(limitPerFormat = 100): Promise<{ upserted: number }> {
    const cap = Math.min(300, Math.max(10, limitPerFormat));
    let upserted = 0;

    for (const fmt of ['T20', 'ODI']) {
      const rows = await this.prisma.$queryRaw<
        Array<{
          batter_id: number;
          bowler_id: number;
          matches: number;
          balls: number;
          runs: number;
          dismissals: number;
          dots: number;
          fours: number;
          sixes: number;
        }>
      >(Prisma.sql`
        SELECT
          d.batter_id,
          d.bowler_id,
          COUNT(DISTINCT d.match_id)::int AS matches,
          SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END)::int AS balls,
          COALESCE(SUM(d.runs_batter), 0)::int AS runs,
          SUM(CASE WHEN d.is_wicket AND d.player_out_id = d.batter_id AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN (${Prisma.join(NON_BOWLER_DISMISSALS)}) THEN 1 ELSE 0 END)::int AS dismissals,
          SUM(CASE WHEN d.wide_runs = 0 AND d.runs_batter = 0 THEN 1 ELSE 0 END)::int AS dots,
          SUM(CASE WHEN d.runs_batter = 4 THEN 1 ELSE 0 END)::int AS fours,
          SUM(CASE WHEN d.runs_batter = 6 THEN 1 ELSE 0 END)::int AS sixes
        FROM match_deliveries d
        JOIN matches m ON m.id = d.match_id
        WHERE UPPER(m.format) = ${fmt}
          AND d.batter_id IS NOT NULL
          AND d.bowler_id IS NOT NULL
        GROUP BY d.batter_id, d.bowler_id
        HAVING SUM(CASE WHEN d.wide_runs = 0 THEN 1 ELSE 0 END) >= 24
        ORDER BY balls DESC
        LIMIT ${cap}
      `);

      for (const r of rows) {
        const balls = Number(r.balls);
        const runs = Number(r.runs);
        const dismissals = Number(r.dismissals);
        const dots = Number(r.dots);
        const fours = Number(r.fours);
        const sixes = Number(r.sixes);
        const strikeRate = balls > 0 ? Number(((runs * 100) / balls).toFixed(2)) : null;
        const average = dismissals > 0 ? Number((runs / dismissals).toFixed(2)) : null;
        const dotBallPct = balls > 0 ? Number(((dots * 100) / balls).toFixed(1)) : null;
        const boundaryPct = balls > 0 ? Number((((fours + sixes) * 100) / balls).toFixed(1)) : null;
        const reliability = this.computeReliability(balls);

        await this.prisma.ciBatterBowlerMatchup.upsert({
          where: {
            batterId_bowlerId_format_phase: {
              batterId: r.batter_id,
              bowlerId: r.bowler_id,
              format: fmt,
              phase: 'ALL',
            },
          },
          update: {
            matches: Number(r.matches),
            balls,
            runs,
            dismissals,
            dots,
            fours,
            sixes,
            strikeRate,
            average,
            dotBallPct,
            boundaryPct,
            reliability,
          },
          create: {
            batterId: r.batter_id,
            bowlerId: r.bowler_id,
            format: fmt,
            phase: 'ALL',
            matches: Number(r.matches),
            balls,
            runs,
            dismissals,
            dots,
            fours,
            sixes,
            strikeRate,
            average,
            dotBallPct,
            boundaryPct,
            reliability,
            sourceCode: 'cricsheet_stats_engine',
          },
        });
        upserted += 1;
      }
    }

    this.lastMatchupSyncAt = new Date().toISOString();
    this.logger.log(`Persisted matchup sync OK: upserted=${upserted} (T20+ODI, limit=${cap}/fmt)`);
    return { upserted };
  }
}
