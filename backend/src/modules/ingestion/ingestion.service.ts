import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class IngestionService {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus() {
    const [jobs, weatherCount, qualitySummary] = await Promise.all([
      this.prisma.dataImportJob.findMany({
        take: 10,
        orderBy: { startedAt: 'desc' },
        include: { source: { select: { code: true, name: true } } },
      }),
      this.prisma.matchWeather.count(),
      this.prisma.dataQualityLog.groupBy({
        by: ['category', 'severity'],
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
    ]);

    return {
      latestJob: jobs[0] ?? null,
      recentJobs: jobs,
      weatherRecordsMatched: weatherCount,
      qualitySummary: qualitySummary.map((q) => ({
        category: q.category,
        severity: q.severity,
        count: q._count.id,
      })),
    };
  }
}
