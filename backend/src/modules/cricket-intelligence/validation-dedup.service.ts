import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';

export interface IngestCandidateDto {
  sourceId: number;
  canonicalKey: string;
  entityType: string;
  externalId?: string;
  sourceUrl?: string;
  eventDate?: string;
  publishedAt?: string;
  payload: Record<string, unknown>;
  aiAssisted?: boolean;
  aiProviderUsed?: string;
  confidenceScore?: number;
}

@Injectable()
export class ValidationDedupService {
  constructor(private readonly prisma: PrismaService) {}

  computeContentHash(sourceId: number, canonicalKey: string, payload: Record<string, unknown>): string {
    return createHash('sha256')
      .update(`${sourceId}|${canonicalKey}|${JSON.stringify(payload, Object.keys(payload).sort())}`)
      .digest('hex');
  }

  async ingestWithDedupAndConflictCheck(dto: IngestCandidateDto): Promise<{
    outcome: 'INSERTED' | 'DUPLICATE_PREVENTED' | 'CONFLICT_DETECTED' | 'REJECTED';
    recordId?: number;
    conflictId?: number;
    reason?: string;
  }> {
    if (!dto.canonicalKey?.trim() || !dto.entityType?.trim() || !dto.payload) {
      return { outcome: 'REJECTED', reason: 'Missing canonicalKey, entityType, or payload' };
    }

    const contentHash = this.computeContentHash(dto.sourceId, dto.canonicalKey, dto.payload);

    // 1. Exact duplicate check by SHA-256 hash
    const dup = await this.prisma.ciExtractedRecord.findUnique({ where: { contentHash } });
    if (dup) {
      return { outcome: 'DUPLICATE_PREVENTED', recordId: dup.id, reason: 'Identical contentHash already stored' };
    }

    // 2. Check existing logical record with same canonicalKey
    const existing = await this.prisma.ciExtractedRecord.findFirst({
      where: { canonicalKey: dto.canonicalKey },
      orderBy: { id: 'desc' },
    });

    const isConflict = existing !== null && JSON.stringify(existing.payloadJson) !== JSON.stringify(dto.payload);

    const created = await this.prisma.ciExtractedRecord.create({
      data: {
        sourceId: dto.sourceId,
        contentHash,
        canonicalKey: dto.canonicalKey,
        entityType: dto.entityType.toUpperCase(),
        externalId: dto.externalId ?? null,
        sourceUrl: dto.sourceUrl ?? null,
        eventDate: dto.eventDate ? new Date(dto.eventDate) : null,
        publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : null,
        payloadJson: dto.payload as any,
        validationStatus: isConflict ? 'CONFLICTED' : dto.aiAssisted ? 'PENDING_VALIDATION' : 'VALIDATED',
        confidenceScore: dto.confidenceScore ?? null,
        aiAssisted: Boolean(dto.aiAssisted),
        aiProviderUsed: dto.aiProviderUsed ?? null,
      },
    });

    if (isConflict && existing) {
      const conflict = await this.prisma.ciConflictRecord.create({
        data: {
          recordId: created.id,
          canonicalKey: dto.canonicalKey,
          existingValueJson: existing.payloadJson as any,
          incomingValueJson: dto.payload as any,
          conflictReason: `Different payload received for canonicalKey '${dto.canonicalKey}'`,
          resolutionStatus: 'OPEN',
        },
      });
      return { outcome: 'CONFLICT_DETECTED', recordId: created.id, conflictId: conflict.id };
    }

    return { outcome: 'INSERTED', recordId: created.id };
  }

  async listRecords(params: { status?: string; entityType?: string; page?: number; limit?: number }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const where: Record<string, unknown> = {};
    if (params.status) where.validationStatus = params.status;
    if (params.entityType) where.entityType = params.entityType;

    const [items, total] = await Promise.all([
      this.prisma.ciExtractedRecord.findMany({
        where,
        include: { source: { select: { name: true, code: true, commercialPermission: true } } },
        orderBy: { collectedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.ciExtractedRecord.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async listConflicts(status = 'OPEN') {
    return this.prisma.ciConflictRecord.findMany({
      where: status === 'ALL' ? {} : { resolutionStatus: status },
      include: {
        record: {
          include: { source: { select: { name: true, code: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
