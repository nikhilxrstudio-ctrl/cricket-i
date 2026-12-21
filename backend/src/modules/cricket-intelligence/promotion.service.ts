import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PromotionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Builds a strictly LOCAL DRY-RUN export manifest of validated records eligible for
   * future Production promotion. NEVER connects to Production or Neon.
   */
  async createDryRunBatch() {
    const records = await this.prisma.ciExtractedRecord.findMany({
      where: {
        validationStatus: { in: ['VALIDATED', 'VERIFIED'] },
        source: {
          commercialPermission: { notIn: ['RESTRICTED'] },
        },
      },
      include: { source: { select: { code: true, commercialPermission: true, licenseName: true } } },
      orderBy: { id: 'asc' },
    });

    const totalAll = await this.prisma.ciExtractedRecord.count();
    const conflicts = await this.prisma.ciConflictRecord.count({ where: { resolutionStatus: 'OPEN' } });
    const rejected = await this.prisma.ciExtractedRecord.count({ where: { validationStatus: 'REJECTED' } });
    const unpromoted = records.filter((r) => r.promotedBatchId === null);

    const payloadChecksum = createHash('sha256')
      .update(JSON.stringify(unpromoted.map((r) => r.contentHash)))
      .digest('hex');

    const batchKey = `dryrun-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const summary = {
      note: 'DRY-RUN ONLY — No Production database connection was made.',
      schemaVersion: '1.0',
      nonCommercialExcludedWarning: 'Review sources with NON_COMMERCIAL / PERMISSION_REQUIRED before commercial promotion.',
      byEntityType: unpromoted.reduce<Record<string, number>>((acc, r) => {
        acc[r.entityType] = (acc[r.entityType] || 0) + 1;
        return acc;
      }, {}),
      bySource: unpromoted.reduce<Record<string, number>>((acc, r) => {
        acc[r.source.code] = (acc[r.source.code] || 0) + 1;
        return acc;
      }, {}),
    };

    return this.prisma.ciPromotionBatch.create({
      data: {
        batchKey,
        schemaVersion: '1.0',
        mode: 'DRY_RUN',
        totalInspected: totalAll,
        eligibleToInsert: unpromoted.length,
        duplicatesPrevented: records.length - unpromoted.length,
        conflictsFound: conflicts,
        rejectedCount: rejected,
        payloadChecksum,
        summaryJson: summary,
      },
    });
  }

  async listBatches() {
    return this.prisma.ciPromotionBatch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }
}
