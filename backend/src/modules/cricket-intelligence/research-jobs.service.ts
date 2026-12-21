import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AiProviderService } from '../ai-intelligence/ai-provider.service';
import { ValidationDedupService } from './validation-dedup.service';

@Injectable()
export class ResearchJobsService {
  private paused = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiProvider: AiProviderService,
    private readonly dedup: ValidationDedupService,
  ) {}

  isPaused() {
    return this.paused;
  }

  setPaused(val: boolean) {
    this.paused = val;
    return { paused: this.paused };
  }

  async listJobs(limit = 25) {
    return this.prisma.ciResearchJob.findMany({
      include: { source: { select: { name: true, code: true } } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(100, Math.max(1, limit)),
    });
  }

  /**
   * Runs a safe, local-only research sync job importing verified local ai_raw_evidence /
   * cricket_news_items metadata into ci_extracted_records with full DB-level deduplication.
   * Reuses existing AiProviderService status without modifying existing Gemini configuration.
   */
  async runLocalEvidenceSyncJob(targetQuery = 'recent_local_evidence') {
    if (this.paused) {
      return { status: 'PAUSED', message: 'Automatic collection is currently paused.' };
    }

    const t0 = Date.now();
    const source = await this.prisma.ciSource.findUnique({ where: { code: 'bbc_sport_cricket_rss' } });
    const job = await this.prisma.ciResearchJob.create({
      data: {
        sourceId: source?.id ?? null,
        jobType: 'RSS_DISCOVER',
        targetQuery,
        status: 'RUNNING',
        startedAt: new Date(),
      },
    });

    let collected = 0;
    let validated = 0;
    let dups = 0;
    let conflicts = 0;

    try {
      const aiStatus = await this.aiProvider.getStatus();
      if (source) {
        const newsItems = await this.prisma.cricketNewsItem.findMany({
          orderBy: { publishedAt: 'desc' },
          take: 25,
        });
        for (const item of newsItems) {
          collected += 1;
          const res = await this.dedup.ingestWithDedupAndConflictCheck({
            sourceId: source.id,
            canonicalKey: `news:${item.url}`,
            entityType: 'NEWS',
            externalId: String(item.id),
            sourceUrl: item.url,
            publishedAt: item.publishedAt?.toISOString(),
            payload: {
              title: item.title,
              summary: item.summary,
              sourceName: item.sourceName,
              teamsMentioned: item.teamsMentioned,
              licenceNote: item.licenceNote,
            },
            aiAssisted: false,
            aiProviderUsed: aiStatus.mode,
            confidenceScore: 0.75,
          });
          if (res.outcome === 'INSERTED') validated += 1;
          else if (res.outcome === 'DUPLICATE_PREVENTED') dups += 1;
          else if (res.outcome === 'CONFLICT_DETECTED') conflicts += 1;
        }

        await this.prisma.ciSource.update({
          where: { id: source.id },
          data: { lastSuccessAt: new Date(), lastErrorMessage: null },
        });
      }

      const updated = await this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          recordsCollected: collected,
          recordsValidated: validated,
          duplicatesPrevented: dups,
          conflictsDetected: conflicts,
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
      return updated;
    } catch (err) {
      return this.prisma.ciResearchJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          errorMessage: err instanceof Error ? err.message : 'Unknown error',
          durationMs: Date.now() - t0,
          finishedAt: new Date(),
        },
      });
    }
  }
}
