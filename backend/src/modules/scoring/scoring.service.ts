import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Observable, Subject, filter, map } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';

export interface ScoringStreamEvent {
  matchId: number;
  type: 'match_created' | 'innings_started' | 'delivery_recorded' | 'delivery_undone' | 'status_updated';
  timestamp: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class ScoringService {
  private readonly stream$ = new Subject<ScoringStreamEvent>();

  constructor(private readonly prisma: PrismaService) {}

  getMatchStream(matchId: number): Observable<MessageEvent> {
    return this.stream$.pipe(
      filter((ev) => ev.matchId === matchId),
      map((ev) => ({ data: ev }) as MessageEvent),
    );
  }

  private emit(matchId: number, type: ScoringStreamEvent['type'], payload: Record<string, unknown>) {
    this.stream$.next({
      matchId,
      type,
      timestamp: new Date().toISOString(),
      payload,
    });
  }

  private async ensureSelfHostedSource() {
    const existing = await this.prisma.dataSource.findUnique({ where: { code: 'self-hosted-scorer' } });
    if (existing) return existing;
    return this.prisma.dataSource.create({
      data: {
        code: 'self-hosted-scorer',
        name: 'Self-Hosted Scorer',
        baseUrl: 'internal://self-hosted-scorer',
        licenseName: 'Internal authorized scorer feed — not an official external broadcast feed.',
      },
    });
  }

  async getOptions(search?: string) {
    const q = (search || '').trim();
    const [teams, players, venues] = await Promise.all([
      this.prisma.team.findMany({
        where: q ? { name: { contains: q, mode: 'insensitive' } } : undefined,
        orderBy: { name: 'asc' },
        take: 40,
        select: { id: true, name: true, shortName: true },
      }),
      this.prisma.player.findMany({
        where: q
          ? {
              OR: [
                { fullName: { contains: q, mode: 'insensitive' } },
                { name: { contains: q, mode: 'insensitive' } },
              ],
            }
          : undefined,
        orderBy: { id: 'asc' },
        take: 60,
        select: { id: true, name: true, fullName: true, role: true },
      }),
      this.prisma.venue.findMany({
        where: q ? { name: { contains: q, mode: 'insensitive' } } : undefined,
        orderBy: { name: 'asc' },
        take: 30,
        select: { id: true, name: true, city: true },
      }),
    ]);
    return { teams, players, venues };
  }

  async createMatch(dto: {
    team1Id: number;
    team2Id: number;
    venueId?: number;
    competitionName?: string;
    tossWinnerId?: number;
    tossDecision?: 'bat' | 'field';
    oversLimit?: number;
    isTestRecord?: boolean;
  }) {
    if (!dto.team1Id || !dto.team2Id || dto.team1Id === dto.team2Id) {
      throw new BadRequestException('Two distinct team IDs are required');
    }
    const source = await this.ensureSelfHostedSource();

    let competitionId: number | null = null;
    if (dto.competitionName?.trim()) {
      const compName = dto.competitionName.trim();
      const comp = await this.prisma.competition.upsert({
        where: { sourceId_name_gender: { sourceId: source.id, name: compName, gender: 'male' } },
        update: {},
        create: { sourceId: source.id, name: compName, format: 'T20', gender: 'male' },
      });
      competitionId = comp.id;
    }

    const externalMatchId = `self-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date();
    const match = await this.prisma.match.create({
      data: {
        sourceId: source.id,
        externalMatchId,
        competitionId,
        venueId: dto.venueId ?? null,
        format: 'T20',
        matchType: dto.isTestRecord ? 'T20_SCORER_TEST' : 'T20',
        matchDate: now,
        startDatetime: now,
        oversLimit: dto.oversLimit ?? 20,
        ballsPerOver: 6,
        team1Id: dto.team1Id,
        team2Id: dto.team2Id,
        tossWinnerId: dto.tossWinnerId ?? null,
        tossDecision: dto.tossDecision ?? null,
        isLive: true,
        matchStatus: 'LIVE',
        currentInningsNumber: 1,
        providerUpdatedAt: now,
        liveNote: 'Internal Self-Hosted Scorer — Live',
      },
      include: {
        team1: { select: { id: true, name: true } },
        team2: { select: { id: true, name: true } },
      },
    });

    await this.prisma.liveFixtureState.create({
      data: {
        matchId: match.id,
        sourceCode: 'self-hosted-scorer',
        lastSuccessfulSyncAt: now,
        lastAttemptedSyncAt: now,
        rawProviderPayload: { auditLog: [{ action: 'match_created', at: now.toISOString() }] },
      },
    });

    this.emit(match.id, 'match_created', { matchId: match.id });
    return match;
  }

  async startInnings(
    matchId: number,
    dto: { inningsNumber: number; battingTeamId: number; bowlingTeamId: number; targetRuns?: number },
  ) {
    const match = await this.prisma.match.findUnique({ where: { id: matchId } });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const innings = await this.prisma.matchInnings.upsert({
      where: { matchId_inningsNumber: { matchId, inningsNumber: dto.inningsNumber } },
      update: { battingTeamId: dto.battingTeamId, bowlingTeamId: dto.bowlingTeamId },
      create: {
        matchId,
        inningsNumber: dto.inningsNumber,
        battingTeamId: dto.battingTeamId,
        bowlingTeamId: dto.bowlingTeamId,
      },
    });

    const now = new Date();
    await this.prisma.match.update({
      where: { id: matchId },
      data: {
        currentInningsNumber: dto.inningsNumber,
        targetRuns: dto.targetRuns ?? match.targetRuns,
        isLive: true,
        matchStatus: 'LIVE',
        providerUpdatedAt: now,
      },
    });

    this.emit(matchId, 'innings_started', { inningsNumber: dto.inningsNumber });
    return innings;
  }

  private async recomputeInningsAndScorecards(matchId: number, inningsId: number, inningsNumber: number) {
    const deliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, inningsId },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }],
    });

    const totalRuns = deliveries.reduce((s, d) => s + d.runsTotal, 0);
    const totalWickets = deliveries.filter((d) => d.isWicket).length;
    const legalBalls = deliveries.filter((d) => d.isLegalDelivery).length;
    const extrasTotal = deliveries.reduce((s, d) => s + d.runsExtras, 0);
    const oversBowled = Number(`${Math.floor(legalBalls / 6)}.${legalBalls % 6}`);

    await this.prisma.matchInnings.update({
      where: { id: inningsId },
      data: { totalRuns, totalWickets, legalBalls, oversBowled, extrasTotal },
    });

    // Recompute batting scorecards for this innings
    const batMap = new Map<
      number,
      { pos: number; runs: number; balls: number; fours: number; sixes: number; isOut: boolean; dismissalKind: string | null; bowlerId: number | null; fielderName: string | null }
    >();
    let posCounter = 1;
    for (const d of deliveries) {
      if (!batMap.has(d.batterId)) {
        batMap.set(d.batterId, {
          pos: posCounter++,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          isOut: false,
          dismissalKind: null,
          bowlerId: null,
          fielderName: null,
        });
      }
      const b = batMap.get(d.batterId)!;
      b.runs += d.runsBatter;
      if (d.wideRuns === 0) b.balls += 1;
      if (d.runsBatter === 4) b.fours += 1;
      if (d.runsBatter === 6) b.sixes += 1;

      if (d.isWicket && d.playerOutId) {
        const outId = d.playerOutId;
        if (!batMap.has(outId)) {
          batMap.set(outId, {
            pos: posCounter++,
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            isOut: false,
            dismissalKind: null,
            bowlerId: null,
            fielderName: null,
          });
        }
        const outCard = batMap.get(outId)!;
        outCard.isOut = true;
        outCard.dismissalKind = d.wicketKind;
        outCard.bowlerId = d.wicketKind && ['run out', 'retired hurt', 'retired out', 'obstructing the field'].includes(d.wicketKind) ? null : d.bowlerId;
        outCard.fielderName = d.fielderName;
      }
    }

    await this.prisma.battingScorecard.deleteMany({ where: { inningsId } });
    for (const [playerId, b] of batMap.entries()) {
      await this.prisma.battingScorecard.create({
        data: {
          matchId,
          inningsId,
          playerId,
          battingPosition: b.pos,
          runs: b.runs,
          ballsFaced: b.balls,
          fours: b.fours,
          sixes: b.sixes,
          strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(2)) : 0,
          isOut: b.isOut,
          dismissalKind: b.dismissalKind,
          bowlerId: b.bowlerId,
          fielderName: b.fielderName,
        },
      });
    }

    // Recompute bowling scorecards for this innings
    const bowlMap = new Map<
      number,
      { legalBalls: number; runsConceded: number; wickets: number; wides: number; noballs: number; dotBalls: number }
    >();
    for (const d of deliveries) {
      if (!bowlMap.has(d.bowlerId)) {
        bowlMap.set(d.bowlerId, { legalBalls: 0, runsConceded: 0, wickets: 0, wides: 0, noballs: 0, dotBalls: 0 });
      }
      const bw = bowlMap.get(d.bowlerId)!;
      if (d.isLegalDelivery) bw.legalBalls += 1;
      bw.runsConceded += d.runsBatter + d.wideRuns + d.noballRuns;
      if (d.wideRuns > 0) bw.wides += 1;
      if (d.noballRuns > 0) bw.noballs += 1;
      if (d.runsTotal === 0 && d.isLegalDelivery) bw.dotBalls += 1;
      if (d.isWicket && (!d.wicketKind || !['run out', 'retired hurt', 'retired out', 'obstructing the field'].includes(d.wicketKind))) {
        bw.wickets += 1;
      }
    }

    await this.prisma.bowlingScorecard.deleteMany({ where: { inningsId } });
    for (const [playerId, bw] of bowlMap.entries()) {
      const overs = Number(`${Math.floor(bw.legalBalls / 6)}.${bw.legalBalls % 6}`);
      const econ = bw.legalBalls > 0 ? Number(((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)) : 0;
      await this.prisma.bowlingScorecard.create({
        data: {
          matchId,
          inningsId,
          playerId,
          overs,
          legalBalls: bw.legalBalls,
          maidens: 0,
          runsConceded: bw.runsConceded,
          wickets: bw.wickets,
          economy: econ,
          wides: bw.wides,
          noballs: bw.noballs,
          dotBalls: bw.dotBalls,
        },
      });
    }

    return { inningsNumber, totalRuns, totalWickets, legalBalls, oversBowled, extrasTotal };
  }

  async recordDelivery(
    matchId: number,
    dto: {
      inningsNumber?: number;
      batterId: number;
      nonStrikerId?: number;
      bowlerId: number;
      runsBatter?: number;
      wideRuns?: number;
      noballRuns?: number;
      byeRuns?: number;
      legbyeRuns?: number;
      isWicket?: boolean;
      wicketKind?: string;
      playerOutId?: number;
      fielderName?: string;
      commentary?: string;
    },
  ) {
    const match = await this.prisma.match.findUnique({ where: { id: matchId } });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const inningsNumber = dto.inningsNumber ?? match.currentInningsNumber ?? 1;
    const innings = await this.prisma.matchInnings.findUnique({
      where: { matchId_inningsNumber: { matchId, inningsNumber } },
    });
    if (!innings) {
      throw new BadRequestException(`Innings ${inningsNumber} not started yet for match ${matchId}`);
    }

    const existingDeliveries = await this.prisma.matchDelivery.findMany({
      where: { matchId, inningsId: innings.id },
      orderBy: [{ overNumber: 'asc' }, { deliveryNumber: 'asc' }],
    });

    const prevLegalCount = existingDeliveries.filter((d) => d.isLegalDelivery).length;
    const wideRuns = dto.wideRuns ?? 0;
    const noballRuns = dto.noballRuns ?? 0;
    const byeRuns = dto.byeRuns ?? 0;
    const legbyeRuns = dto.legbyeRuns ?? 0;
    const runsBatter = dto.runsBatter ?? 0;
    const isLegalDelivery = wideRuns === 0 && noballRuns === 0;
    const runsExtras = wideRuns + noballRuns + byeRuns + legbyeRuns;
    const runsTotal = runsBatter + runsExtras;

    const overNumber = Math.floor(prevLegalCount / 6) + 1;
    const deliveriesInThisOver = existingDeliveries.filter((d) => d.overNumber === overNumber).length;
    const deliveryNumber = deliveriesInThisOver + 1;
    const legalBallNumber = isLegalDelivery ? (prevLegalCount % 6) + 1 : (prevLegalCount % 6) || 1;

    const delivery = await this.prisma.matchDelivery.create({
      data: {
        matchId,
        inningsId: innings.id,
        inningsNumber,
        overNumber,
        deliveryNumber,
        legalBallNumber,
        isLegalDelivery,
        batterId: dto.batterId,
        nonStrikerId: dto.nonStrikerId ?? null,
        bowlerId: dto.bowlerId,
        runsBatter,
        runsExtras,
        runsTotal,
        wideRuns,
        noballRuns,
        byeRuns,
        legbyeRuns,
        isWicket: Boolean(dto.isWicket),
        wicketKind: dto.isWicket ? dto.wicketKind ?? 'bowled' : null,
        playerOutId: dto.isWicket ? dto.playerOutId ?? dto.batterId : null,
        fielderName: dto.fielderName ?? null,
        commentary: dto.commentary ?? null,
      },
    });

    const summary = await this.recomputeInningsAndScorecards(matchId, innings.id, inningsNumber);
    const now = new Date();
    await this.prisma.match.update({
      where: { id: matchId },
      data: { providerUpdatedAt: now, isLive: true, matchStatus: 'LIVE' },
    });

    const state = await this.prisma.liveFixtureState.findUnique({ where: { matchId } });
    const prevLog = ((state?.rawProviderPayload as { auditLog?: unknown[] } | null)?.auditLog || []).slice(-49);
    await this.prisma.liveFixtureState.upsert({
      where: { matchId },
      update: {
        strikerId: dto.batterId,
        nonStrikerId: dto.nonStrikerId ?? null,
        activeBowlerId: dto.bowlerId,
        lastSuccessfulSyncAt: now,
        rawProviderPayload: {
          auditLog: [
            ...prevLog,
            { action: 'delivery_recorded', deliveryId: delivery.id.toString(), overNumber, deliveryNumber, runsTotal, at: now.toISOString() },
          ],
        } as unknown as Prisma.InputJsonValue,
      },
      create: {
        matchId,
        sourceCode: 'self-hosted-scorer',
        strikerId: dto.batterId,
        nonStrikerId: dto.nonStrikerId ?? null,
        activeBowlerId: dto.bowlerId,
        lastSuccessfulSyncAt: now,
        lastAttemptedSyncAt: now,
        rawProviderPayload: {
          auditLog: [{ action: 'delivery_recorded', deliveryId: delivery.id.toString(), overNumber, deliveryNumber, runsTotal, at: now.toISOString() }],
        },
      },
    });

    this.emit(matchId, 'delivery_recorded', { deliveryId: delivery.id.toString(), summary });
    return { deliveryId: delivery.id.toString(), overNumber, deliveryNumber, summary };
  }

  async undoLastDelivery(matchId: number) {
    const match = await this.prisma.match.findUnique({ where: { id: matchId } });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);

    const inningsNumber = match.currentInningsNumber ?? 1;
    const innings = await this.prisma.matchInnings.findUnique({
      where: { matchId_inningsNumber: { matchId, inningsNumber } },
    });
    if (!innings) throw new BadRequestException('No active innings found');

    const last = await this.prisma.matchDelivery.findFirst({
      where: { matchId, inningsId: innings.id },
      orderBy: [{ overNumber: 'desc' }, { deliveryNumber: 'desc' }],
    });
    if (!last) throw new BadRequestException('No deliveries to undo in current innings');

    await this.prisma.matchDelivery.delete({ where: { id: last.id } });
    const summary = await this.recomputeInningsAndScorecards(matchId, innings.id, inningsNumber);

    this.emit(matchId, 'delivery_undone', { undoneDeliveryId: last.id.toString(), summary });
    return { undone: true, undoneDeliveryId: last.id.toString(), summary };
  }

  async updateStatus(
    matchId: number,
    dto: {
      matchStatus: 'LIVE' | 'INNINGS_BREAK' | 'DELAYED' | 'COMPLETED';
      winnerId?: number;
      resultType?: string;
      winMarginRuns?: number;
      winMarginWickets?: number;
    },
  ) {
    const isCompleted = dto.matchStatus === 'COMPLETED';
    const now = new Date();
    const updated = await this.prisma.match.update({
      where: { id: matchId },
      data: {
        matchStatus: dto.matchStatus,
        isLive: !isCompleted,
        winnerId: isCompleted ? dto.winnerId ?? null : null,
        resultType: isCompleted ? dto.resultType ?? 'normal' : null,
        winMarginRuns: isCompleted ? dto.winMarginRuns ?? null : null,
        winMarginWickets: isCompleted ? dto.winMarginWickets ?? null : null,
        providerUpdatedAt: now,
        liveNote: isCompleted ? 'Completed (Self-Hosted Scorer)' : `Internal Self-Hosted Scorer — ${dto.matchStatus}`,
      },
    });

    this.emit(matchId, 'status_updated', { matchStatus: dto.matchStatus, isLive: !isCompleted });
    return updated;
  }

  async deleteMatch(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { source: { select: { name: true } } },
    });
    if (!match) throw new NotFoundException(`Match ${matchId} not found`);
    if (match.source.name !== 'Self-Hosted Scorer') {
      throw new BadRequestException('Only Self-Hosted Scorer matches can be deleted via this endpoint');
    }
    await this.prisma.match.delete({ where: { id: matchId } });
    return { deleted: true, matchId };
  }
}
