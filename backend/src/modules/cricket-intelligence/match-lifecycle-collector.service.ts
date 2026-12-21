import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ValidationDedupService } from './validation-dedup.service';

@Injectable()
export class MatchLifecycleCollectorService {
  private readonly logger = new Logger(MatchLifecycleCollectorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dedup: ValidationDedupService,
  ) {}

  /**
   * Scans recently completed & upcoming matches from local PostgreSQL (Cricsheet/local authoritative records)
   * and tracks logical match identity & scorecard completeness inside ci_extracted_records.
   * Uses logical canonicalKey (match:<format>:<date>:<teamA>-vs-<teamB>) to prevent cross-source duplicates.
   */
  async collectRecentAndUpcomingMatches(limit = 25): Promise<{
    scanned: number;
    inserted: number;
    duplicatesPrevented: number;
    conflictsDetected: number;
    scorecardComplete: number;
    scorecardPending: number;
  }> {
    const source = await this.prisma.ciSource.findUnique({ where: { code: 'cricsheet' } });
    if (!source) {
      return { scanned: 0, inserted: 0, duplicatesPrevented: 0, conflictsDetected: 0, scorecardComplete: 0, scorecardPending: 0 };
    }

    const recentMatches = await this.prisma.match.findMany({
      include: {
        team1: { select: { name: true } },
        team2: { select: { name: true } },
        winner: { select: { name: true } },
        venue: { select: { name: true, country: true } },
        _count: {
          select: {
            innings: true,
            battingCards: true,
            bowlingCards: true,
            deliveries: true,
          },
        },
      },
      orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
      take: limit,
    });

    let inserted = 0;
    let dups = 0;
    let conflicts = 0;
    let scComplete = 0;
    let scPending = 0;

    for (const m of recentMatches) {
      const mDate = m.matchDate.toISOString().slice(0, 10);
      const tPair = [m.team1.name, m.team2.name]
        .map((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
        .sort()
        .join('_vs_');
      const canonicalKey = `match:${m.format.toLowerCase()}:${mDate}:${tPair}`;

      const hasInnings = m._count.innings > 0;
      const hasScorecards = m._count.battingCards > 0 && m._count.bowlingCards > 0;
      const hasDeliveries = m._count.deliveries > 0;

      let completenessStatus = 'FIXTURE_DISCOVERED';
      if (m.lifecycleStatus === 'FINALIZED' && hasScorecards && hasDeliveries) {
        completenessStatus = 'SCORECARD_COMPLETE';
        scComplete += 1;
      } else if (m.lifecycleStatus === 'FINALIZED' && hasInnings) {
        completenessStatus = 'SCORECARD_PARTIAL';
        scPending += 1;
      } else if (m.lifecycleStatus !== 'SCHEDULED') {
        completenessStatus = 'SCORECARD_PENDING';
        scPending += 1;
      }

      const res = await this.dedup.ingestWithDedupAndConflictCheck({
        sourceId: source.id,
        canonicalKey,
        entityType: 'MATCH',
        externalId: m.externalMatchId,
        sourceUrl: m.sourceUrl ?? `local://matches/${m.id}`,
        eventDate: mDate,
        payload: {
          internalMatchId: m.id,
          format: m.format,
          matchDate: mDate,
          team1: m.team1.name,
          team2: m.team2.name,
          winner: m.winner?.name ?? null,
          venue: m.venue?.name ?? null,
          venueCountry: m.venue?.country ?? null,
          lifecycleStatus: m.lifecycleStatus,
          completenessStatus,
          inningsCount: m._count.innings,
          battingCardsCount: m._count.battingCards,
          bowlingCardsCount: m._count.bowlingCards,
          deliveriesCount: m._count.deliveries,
          playerOfMatch: m.playerOfMatch ?? null,
        },
        aiAssisted: false,
        confidenceScore: hasDeliveries ? 0.99 : hasScorecards ? 0.9 : 0.7,
      });

      if (res.outcome === 'INSERTED') inserted += 1;
      else if (res.outcome === 'DUPLICATE_PREVENTED') dups += 1;
      else if (res.outcome === 'CONFLICT_DETECTED') conflicts += 1;
    }

    await this.prisma.ciSource.update({
      where: { id: source.id },
      data: { lastSuccessAt: new Date(), lastErrorMessage: null },
    });

    this.logger.log(
      `Match collector OK: scanned=${recentMatches.length}, new=${inserted}, dups=${dups}, conflicts=${conflicts}, complete=${scComplete}, pending=${scPending}`,
    );

    return {
      scanned: recentMatches.length,
      inserted,
      duplicatesPrevented: dups,
      conflictsDetected: conflicts,
      scorecardComplete: scComplete,
      scorecardPending: scPending,
    };
  }
}
