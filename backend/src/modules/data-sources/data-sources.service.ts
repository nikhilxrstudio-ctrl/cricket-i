import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class DataSourcesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const sources = await this.prisma.dataSource.findMany({
      orderBy: { id: 'asc' },
      include: {
        _count: { select: { matches: true, players: true, competitions: true } },
        importJobs: {
          take: 1,
          orderBy: { startedAt: 'desc' },
        },
      },
    });

    const enriched = await Promise.all(
      sources.map(async (s) => {
        const [dateRange, deliveryCount] = await this.prisma.$transaction([
          this.prisma.match.aggregate({
            where: { sourceId: s.id },
            _min: { matchDate: true },
            _max: { matchDate: true },
          }),
          this.prisma.matchDelivery.count({
            where: { match: { sourceId: s.id } },
          }),
        ]);

        return {
          ...s,
          totalDeliveries: deliveryCount,
          availableDateRange: {
            min: dateRange._min.matchDate,
            max: dateRange._max.matchDate,
          },
        };
      }),
    );

    return enriched;
  }
}
