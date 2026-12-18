import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface PlayerFilterParams {
  format?: string;
  competitionId?: number;
  seasonId?: number;
  teamId?: number;
  startDate?: string;
  endDate?: string;
}

@Injectable()
export class PlayersService {
  constructor(private readonly prisma: PrismaService) {}

  private buildMatchWhere(filters: PlayerFilterParams): Prisma.MatchWhereInput {
    const matchWhere: Prisma.MatchWhereInput = {};
    if (filters.format) matchWhere.format = filters.format;
    if (filters.competitionId) matchWhere.competitionId = filters.competitionId;
    if (filters.seasonId) matchWhere.seasonId = filters.seasonId;
    if (filters.teamId) {
      matchWhere.OR = [{ team1Id: filters.teamId }, { team2Id: filters.teamId }];
    }
    if (filters.startDate || filters.endDate) {
      matchWhere.matchDate = {};
      if (filters.startDate) matchWhere.matchDate.gte = new Date(filters.startDate);
      if (filters.endDate) matchWhere.matchDate.lte = new Date(filters.endDate);
    }
    return matchWhere;
  }

  async findAll(search?: string, page = 1, limit = 25) {
    const skip = (page - 1) * limit;
    const where: Prisma.PlayerWhereInput = search
      ? {
          OR: [
            { name: { contains: search.trim(), mode: 'insensitive' } },
            { fullName: { contains: search.trim(), mode: 'insensitive' } },
          ],
        }
      : {};

    const [total, items] = await this.prisma.$transaction([
      this.prisma.player.count({ where }),
      this.prisma.player.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
        include: {
          source: { select: { code: true, name: true } },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(playerId: number) {
    const player = await this.prisma.player.findUnique({
      where: { id: playerId },
      include: {
        source: { select: { code: true, name: true } },
        teamHistory: {
          orderBy: { lastSeenDate: 'desc' },
          include: {
            team: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          },
        },
      },
    });
    if (!player) {
      throw new NotFoundException(`Player ${playerId} not found`);
    }
    return {
      player,
      teams: Array.from(new Map(player.teamHistory.map((h) => [h.team.id, h.team])).values()),
      datasetScope: 'Imported Cricsheet dataset (not claimed as complete worldwide career)',
    };
  }

  async getProfile(playerId: number) {
    const base = await this.findOne(playerId);
    const [overall, t20, odi, test] = await Promise.all([
      this.getStatistics(playerId),
      this.getStatistics(playerId, 'T20'),
      this.getStatistics(playerId, 'ODI'),
      this.getStatistics(playerId, 'Test'),
    ]);

    return {
      ...base,
      careerByFormat: {
        overall: { matches: overall.matches, batting: overall.batting, bowling: overall.bowling },
        T20: { matches: t20.matches, batting: t20.batting, bowling: t20.bowling },
        ODI: { matches: odi.matches, batting: odi.batting, bowling: odi.bowling },
        Test: { matches: test.matches, batting: test.batting, bowling: test.bowling },
      },
    };
  }

  async getStatistics(
    playerId: number,
    format?: string,
    competitionId?: number,
    startDate?: string,
    endDate?: string,
    seasonId?: number,
    teamId?: number,
  ) {
    const player = await this.prisma.player.findUnique({ where: { id: playerId } });
    if (!player) {
      throw new NotFoundException(`Player ${playerId} not found`);
    }

    const matchWhere = this.buildMatchWhere({ format, competitionId, seasonId, teamId, startDate, endDate });

    const [battingCards, bowlingCards, batDelivAgg, bowlDelivAgg, batPhaseDeliveries] = await Promise.all([
      this.prisma.battingScorecard.findMany({
        where: { playerId, match: matchWhere },
        include: {
          innings: { select: { inningsNumber: true, battingTeam: { select: { id: true, name: true } } } },
          match: {
            select: {
              id: true,
              matchDate: true,
              format: true,
              competition: { select: { id: true, name: true } },
              season: { select: { id: true, label: true } },
            },
          },
        },
        orderBy: { match: { matchDate: 'desc' } },
      }),
      this.prisma.bowlingScorecard.findMany({
        where: { playerId, match: matchWhere },
        include: {
          innings: { select: { inningsNumber: true, bowlingTeam: { select: { id: true, name: true } } } },
          match: {
            select: {
              id: true,
              matchDate: true,
              format: true,
              competition: { select: { id: true, name: true } },
              season: { select: { id: true, label: true } },
            },
          },
        },
        orderBy: { match: { matchDate: 'desc' } },
      }),
      this.prisma.matchDelivery.aggregate({
        where: { batterId: playerId, wideRuns: 0, runsBatter: 0, match: matchWhere },
        _count: { id: true },
      }),
      this.prisma.matchDelivery.findMany({
        where: { bowlerId: playerId, runsBatter: { in: [4, 6] }, match: matchWhere },
        select: { runsBatter: true },
      }),
      this.prisma.matchDelivery.findMany({
        where: { batterId: playerId, match: matchWhere },
        select: { overNumber: true, runsBatter: true, wideRuns: true, match: { select: { format: true } } },
      }),
    ]);

    // Batting metrics (Phase B)
    const inningsCount = battingCards.length;
    const runs = battingCards.reduce((s, c) => s + c.runs, 0);
    const ballsFaced = battingCards.reduce((s, c) => s + c.ballsFaced, 0);
    const fours = battingCards.reduce((s, c) => s + c.fours, 0);
    const sixes = battingCards.reduce((s, c) => s + c.sixes, 0);
    const dismissals = battingCards.filter((c) => c.isOut).length;
    const notOuts = inningsCount - dismissals;
    const highestScore = inningsCount > 0 ? battingCards.reduce((m, c) => Math.max(m, c.runs), 0) : null;
    const thirtyPlus = battingCards.filter((c) => c.runs >= 30 && c.runs < 50).length;
    const fifties = battingCards.filter((c) => c.runs >= 50 && c.runs < 100).length;
    const centuries = battingCards.filter((c) => c.runs >= 100).length;
    const boundaryRuns = fours * 4 + sixes * 6;
    const dotBallsBatting = batDelivAgg._count.id;

    // Bowling metrics (Phase C)
    const legalBallsBowled = bowlingCards.reduce((s, c) => s + c.legalBalls, 0);
    const runsConceded = bowlingCards.reduce((s, c) => s + c.runsConceded, 0);
    const wickets = bowlingCards.reduce((s, c) => s + c.wickets, 0);
    const maidens = bowlingCards.reduce((s, c) => s + c.maidens, 0);
    const wides = bowlingCards.reduce((s, c) => s + c.wides, 0);
    const noballs = bowlingCards.reduce((s, c) => s + c.noballs, 0);
    const dotBallsBowled = bowlingCards.reduce((s, c) => s + c.dotBalls, 0);
    const fourWicketHauls = bowlingCards.filter((c) => c.wickets === 4).length;
    const fiveWicketHauls = bowlingCards.filter((c) => c.wickets >= 5).length;
    const foursConceded = bowlDelivAgg.filter((d) => d.runsBatter === 4).length;
    const sixesConceded = bowlDelivAgg.filter((d) => d.runsBatter === 6).length;

    let bestBowling: string | null = null;
    if (bowlingCards.length > 0) {
      const sorted = [...bowlingCards].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
      bestBowling = `${sorted[0].wickets}/${sorted[0].runsConceded}`;
    }

    // Batting first vs Chasing (limited-overs Innings 1 vs 2)
    const inn1Cards = battingCards.filter((c) => c.innings.inningsNumber === 1);
    const inn2Cards = battingCards.filter((c) => c.innings.inningsNumber === 2);
    const summarizeSplit = (cards: typeof battingCards) => {
      const r = cards.reduce((s, c) => s + c.runs, 0);
      const b = cards.reduce((s, c) => s + c.ballsFaced, 0);
      const d = cards.filter((c) => c.isOut).length;
      return {
        innings: cards.length,
        runs: r,
        ballsFaced: b,
        average: d > 0 ? Number((r / d).toFixed(2)) : null,
        strikeRate: b > 0 ? Number(((r / b) * 100).toFixed(2)) : null,
      };
    };

    // Phase batting (Powerplay, Middle, Death)
    const phases: Record<'powerplay' | 'middle' | 'death', { runs: number; balls: number }> = {
      powerplay: { runs: 0, balls: 0 },
      middle: { runs: 0, balls: 0 },
      death: { runs: 0, balls: 0 },
    };
    for (const d of batPhaseDeliveries) {
      const fmt = d.match.format;
      const key =
        fmt === 'ODI'
          ? d.overNumber < 10
            ? 'powerplay'
            : d.overNumber < 40
              ? 'middle'
              : 'death'
          : d.overNumber < 6
            ? 'powerplay'
            : d.overNumber < 15
              ? 'middle'
              : 'death';
      phases[key].runs += d.runsBatter;
      if (d.wideRuns === 0) phases[key].balls += 1;
    }

    // Competition & Season breakdowns
    const compMap = new Map<string, { name: string; innings: number; runs: number; wickets: number }>();
    const seasonMap = new Map<string, { label: string; innings: number; runs: number; wickets: number }>();
    for (const c of battingCards) {
      const cname = c.match.competition?.name ?? 'Other';
      const cm = compMap.get(cname) ?? { name: cname, innings: 0, runs: 0, wickets: 0 };
      cm.innings += 1;
      cm.runs += c.runs;
      compMap.set(cname, cm);

      const slabel = c.match.season?.label ?? 'Unspecified';
      const sm = seasonMap.get(slabel) ?? { label: slabel, innings: 0, runs: 0, wickets: 0 };
      sm.innings += 1;
      sm.runs += c.runs;
      seasonMap.set(slabel, sm);
    }
    for (const bw of bowlingCards) {
      const cname = bw.match.competition?.name ?? 'Other';
      const cm = compMap.get(cname) ?? { name: cname, innings: 0, runs: 0, wickets: 0 };
      cm.wickets += bw.wickets;
      compMap.set(cname, cm);

      const slabel = bw.match.season?.label ?? 'Unspecified';
      const sm = seasonMap.get(slabel) ?? { label: slabel, innings: 0, runs: 0, wickets: 0 };
      sm.wickets += bw.wickets;
      seasonMap.set(slabel, sm);
    }

    const distinctMatches = new Set([
      ...battingCards.map((c) => c.matchId),
      ...bowlingCards.map((c) => c.matchId),
    ]);

    return {
      player,
      datasetScope: 'Imported Cricsheet dataset (last 365 days)',
      matches: distinctMatches.size,
      batting: {
        innings: inningsCount,
        notOuts,
        runs,
        ballsFaced,
        fours,
        sixes,
        dismissals,
        highestScore,
        thirtyPlus,
        fifties,
        centuries,
        dotBalls: dotBallsBatting,
        runsPerInnings: inningsCount > 0 ? Number((runs / inningsCount).toFixed(2)) : null,
        boundaryPercentage: runs > 0 ? Number(((boundaryRuns / runs) * 100).toFixed(2)) : null,
        average: dismissals > 0 ? Number((runs / dismissals).toFixed(2)) : null,
        strikeRate: ballsFaced > 0 ? Number(((runs / ballsFaced) * 100).toFixed(2)) : null,
      },
      bowling: {
        innings: bowlingCards.length,
        legalBalls: legalBallsBowled,
        overs: Number(`${Math.floor(legalBallsBowled / 6)}.${legalBallsBowled % 6}`),
        maidens,
        runsConceded,
        wickets,
        wides,
        noballs,
        foursConceded,
        sixesConceded,
        bestBowling,
        fourWicketHauls,
        fiveWicketHauls,
        economy: legalBallsBowled > 0 ? Number((runsConceded / (legalBallsBowled / 6)).toFixed(2)) : null,
        average: wickets > 0 ? Number((runsConceded / wickets).toFixed(2)) : null,
        strikeRate: wickets > 0 ? Number((legalBallsBowled / wickets).toFixed(2)) : null,
        dotBallPct: legalBallsBowled > 0 ? Number(((dotBallsBowled / legalBallsBowled) * 100).toFixed(2)) : null,
      },
      battingFirstVsChasing: {
        battingFirst: summarizeSplit(inn1Cards),
        chasing: summarizeSplit(inn2Cards),
      },
      battingPhases: {
        powerplay: {
          ...phases.powerplay,
          strikeRate: phases.powerplay.balls > 0 ? Number(((phases.powerplay.runs / phases.powerplay.balls) * 100).toFixed(2)) : null,
        },
        middle: {
          ...phases.middle,
          strikeRate: phases.middle.balls > 0 ? Number(((phases.middle.runs / phases.middle.balls) * 100).toFixed(2)) : null,
        },
        death: {
          ...phases.death,
          strikeRate: phases.death.balls > 0 ? Number(((phases.death.runs / phases.death.balls) * 100).toFixed(2)) : null,
        },
      },
      recentForm: {
        last5Batting: battingCards.slice(0, 5).map((c) => ({
          matchId: c.matchId,
          date: c.match.matchDate.toISOString().slice(0, 10),
          runs: c.runs,
          balls: c.ballsFaced,
          isOut: c.isOut,
        })),
        last10Runs: battingCards.slice(0, 10).reduce((s, c) => s + c.runs, 0),
        last5Bowling: bowlingCards.slice(0, 5).map((bw) => ({
          matchId: bw.matchId,
          date: bw.match.matchDate.toISOString().slice(0, 10),
          wickets: bw.wickets,
          runsConceded: bw.runsConceded,
          overs: bw.overs,
        })),
      },
      byCompetition: Array.from(compMap.values()).sort((a, b) => b.runs - a.runs),
      bySeason: Array.from(seasonMap.values()).sort((a, b) => b.runs - a.runs),
    };
  }

  async getInnings(playerId: number, page = 1, limit = 25) {
    const player = await this.prisma.player.findUnique({ where: { id: playerId }, select: { id: true } });
    if (!player) throw new NotFoundException(`Player ${playerId} not found`);

    const skip = (page - 1) * limit;
    const [total, items] = await this.prisma.$transaction([
      this.prisma.battingScorecard.count({ where: { playerId } }),
      this.prisma.battingScorecard.findMany({
        where: { playerId },
        skip,
        take: limit,
        orderBy: { match: { matchDate: 'desc' } },
        include: {
          innings: { select: { inningsNumber: true, battingTeam: { select: { name: true } }, bowlingTeam: { select: { name: true } } } },
          match: { select: { id: true, matchDate: true, format: true, competition: { select: { name: true } } } },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getMatches(playerId: number, page = 1, limit = 25) {
    const player = await this.prisma.player.findUnique({ where: { id: playerId }, select: { id: true } });
    if (!player) {
      throw new NotFoundException(`Player ${playerId} not found`);
    }

    const skip = (page - 1) * limit;
    const [total, items] = await this.prisma.$transaction([
      this.prisma.playerMatchStatistics.count({ where: { playerId } }),
      this.prisma.playerMatchStatistics.findMany({
        where: { playerId },
        skip,
        take: limit,
        orderBy: { match: { matchDate: 'desc' } },
        include: {
          team: { select: { id: true, name: true } },
          match: {
            include: {
              competition: { select: { id: true, name: true } },
              team1: { select: { id: true, name: true } },
              team2: { select: { id: true, name: true } },
              venue: { select: { id: true, name: true, city: true } },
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

  async getTopPerformers(
    category: 'runs' | 'wickets' | 'average' | 'strikeRate' | 'economy' | 'highScore' | 'centuries' | 'fifties' | 'allRound' = 'runs',
    format?: string,
    minInnings = 5,
    limit = 15,
  ) {
    const matchWhere: Prisma.MatchWhereInput = format ? { format } : {};

    if (category === 'highScore') {
      const cards = await this.prisma.battingScorecard.findMany({
        where: { match: matchWhere },
        orderBy: { runs: 'desc' },
        take: limit,
        include: {
          player: { select: { id: true, name: true, fullName: true, imageUrl: true } },
          match: { select: { id: true, matchDate: true, format: true } },
        },
      });
      return cards.map((c) => ({
        playerId: c.playerId,
        playerName: c.player.fullName ?? c.player.name,
        imageUrl: c.player.imageUrl,
        runs: c.runs,
        ballsFaced: c.ballsFaced,
        format: c.match.format,
        matchDate: c.match.matchDate,
      }));
    }

    if (category === 'wickets' || category === 'economy') {
      const grouped = await this.prisma.bowlingScorecard.groupBy({
        by: ['playerId'],
        where: { match: matchWhere },
        _sum: { wickets: true, runsConceded: true, legalBalls: true },
        _count: { id: true },
      });

      const qualified = grouped.filter((g) => g._count.id >= minInnings && (g._sum.legalBalls ?? 0) >= 60);
      const sorted = qualified
        .map((g) => {
          const lb = g._sum.legalBalls ?? 0;
          const rc = g._sum.runsConceded ?? 0;
          const w = g._sum.wickets ?? 0;
          return {
            playerId: g.playerId,
            innings: g._count.id,
            wickets: w,
            runsConceded: rc,
            economy: lb > 0 ? Number((rc / (lb / 6)).toFixed(2)) : 999,
          };
        })
        .sort((a, b) => (category === 'wickets' ? b.wickets - a.wickets : a.economy - b.economy))
        .slice(0, limit);

      const players = await this.prisma.player.findMany({
        where: { id: { in: sorted.map((s) => s.playerId) } },
        select: { id: true, name: true, fullName: true, imageUrl: true },
      });
      const pMap = new Map(players.map((p) => [p.id, p]));
      return sorted.map((s) => ({
        ...s,
        playerName: pMap.get(s.playerId)?.fullName ?? pMap.get(s.playerId)?.name ?? 'Unknown',
        imageUrl: pMap.get(s.playerId)?.imageUrl ?? null,
      }));
    }

    if (category === 'allRound') {
      const [batAgg, bowlAgg] = await Promise.all([
        this.prisma.battingScorecard.groupBy({
          by: ['playerId'],
          where: { match: matchWhere },
          _sum: { runs: true },
          _count: { id: true },
        }),
        this.prisma.bowlingScorecard.groupBy({
          by: ['playerId'],
          where: { match: matchWhere },
          _sum: { wickets: true },
          _count: { id: true },
        }),
      ]);
      const bowlMap = new Map(bowlAgg.map((b) => [b.playerId, b._sum.wickets ?? 0]));
      const combined = batAgg
        .filter((b) => (b._sum.runs ?? 0) >= 150 && (bowlMap.get(b.playerId) ?? 0) >= 10)
        .map((b) => ({
          playerId: b.playerId,
          runs: b._sum.runs ?? 0,
          wickets: bowlMap.get(b.playerId) ?? 0,
          score: (b._sum.runs ?? 0) + (bowlMap.get(b.playerId) ?? 0) * 25,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      const players = await this.prisma.player.findMany({
        where: { id: { in: combined.map((c) => c.playerId) } },
        select: { id: true, name: true, fullName: true, imageUrl: true },
      });
      const pMap = new Map(players.map((p) => [p.id, p]));
      return combined.map((c) => ({
        ...c,
        playerName: pMap.get(c.playerId)?.fullName ?? pMap.get(c.playerId)?.name ?? 'Unknown',
        imageUrl: pMap.get(c.playerId)?.imageUrl ?? null,
      }));
    }

    // Batting rankings: runs, average, strikeRate, centuries, fifties
    const cards = await this.prisma.battingScorecard.findMany({
      where: { match: matchWhere },
      select: { playerId: true, runs: true, ballsFaced: true, isOut: true },
    });
    const aggMap = new Map<number, { innings: number; runs: number; balls: number; outs: number; centuries: number; fifties: number }>();
    for (const c of cards) {
      const cur = aggMap.get(c.playerId) ?? { innings: 0, runs: 0, balls: 0, outs: 0, centuries: 0, fifties: 0 };
      cur.innings += 1;
      cur.runs += c.runs;
      cur.balls += c.ballsFaced;
      if (c.isOut) cur.outs += 1;
      if (c.runs >= 100) cur.centuries += 1;
      else if (c.runs >= 50) cur.fifties += 1;
      aggMap.set(c.playerId, cur);
    }

    const rows = Array.from(aggMap.entries())
      .filter(([, s]) => s.innings >= minInnings)
      .map(([playerId, s]) => ({
        playerId,
        innings: s.innings,
        runs: s.runs,
        ballsFaced: s.balls,
        centuries: s.centuries,
        fifties: s.fifties,
        average: s.outs > 0 ? Number((s.runs / s.outs).toFixed(2)) : null,
        strikeRate: s.balls > 0 ? Number(((s.runs / s.balls) * 100).toFixed(2)) : null,
      }))
      .sort((a, b) => {
        if (category === 'average') return (b.average ?? -1) - (a.average ?? -1);
        if (category === 'strikeRate') return (b.strikeRate ?? -1) - (a.strikeRate ?? -1);
        if (category === 'centuries') return b.centuries - a.centuries || b.runs - a.runs;
        if (category === 'fifties') return b.fifties - a.fifties || b.runs - a.runs;
        return b.runs - a.runs;
      })
      .slice(0, limit);

    const players = await this.prisma.player.findMany({
      where: { id: { in: rows.map((r) => r.playerId) } },
      select: { id: true, name: true, fullName: true, imageUrl: true },
    });
    const pMap = new Map(players.map((p) => [p.id, p]));
    return rows.map((r) => ({
      ...r,
      playerName: pMap.get(r.playerId)?.fullName ?? pMap.get(r.playerId)?.name ?? 'Unknown',
      imageUrl: pMap.get(r.playerId)?.imageUrl ?? null,
    }));
  }

  async comparePlayers(playerIds: number[], format?: string) {
    if (!playerIds || playerIds.length < 2) {
      throw new BadRequestException('At least 2 playerIds are required for comparison');
    }
    const limitedIds = playerIds.slice(0, 4);
    const profiles = await Promise.all(
      limitedIds.map((id) => this.getStatistics(id, format)),
    );
    return {
      format: format || 'All Formats (Combined — compare format-specific views for strict accuracy)',
      players: profiles,
    };
  }
}
