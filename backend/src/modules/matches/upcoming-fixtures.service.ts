import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class UpcomingFixturesService {
  private readonly logger = new Logger(UpcomingFixturesService.name);
  private readonly baseUrl = 'https://www.thesportsdb.com/api/v1/json/123';

  constructor(private readonly prisma: PrismaService) {}

  private getUtcTodayStart(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  private normalizeTeamName(raw: string): string {
    return raw.replace(/\s+Cricket$/i, '').trim();
  }

  private inferFormat(leagueName: string): string {
    const l = leagueName.toLowerCase();
    if (l.includes('test')) return 'Test';
    if (l.includes('one day') || l.includes('odi')) return 'ODI';
    if (l.includes('t20') || l.includes('big bash') || l.includes('premier league') || l.includes('ipl')) return 'T20';
    return 'Other';
  }

  async getUpcomingFixtures(limit = 5, page = 1) {
    const nowUtc = new Date();
    const todayUtc = this.getUtcTodayStart();
    const skip = (page - 1) * limit;

    const where = {
      isLive: false,
      winnerId: null,
      resultType: null,
      NOT: {
        matchStatus: {
          in: ['Abandoned', 'Cancelled', 'Postponed', 'Finished', 'Completed'],
        },
      },
      OR: [
        { startDatetime: { gt: nowUtc } },
        { startDatetime: null, matchDate: { gt: todayUtc } },
      ],
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.match.count({ where }),
      this.prisma.match.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ startDatetime: 'asc' }, { matchDate: 'asc' }],
        include: {
          source: { select: { code: true, name: true } },
          competition: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true, city: true } },
          team1: { select: { id: true, name: true, shortName: true, logoUrl: true } },
          team2: { select: { id: true, name: true, shortName: true, logoUrl: true } },
        },
      }),
    ]);

    return {
      data: items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async syncFromTheSportsDB(daysAhead = 10) {
    const source = await this.prisma.dataSource.upsert({
      where: { code: 'thesportsdb' },
      update: { lastSyncedAt: new Date() },
      create: {
        code: 'thesportsdb',
        name: 'TheSportsDB Cricket Schedule',
        baseUrl: this.baseUrl,
        licenseName: 'TheSportsDB Free Public v1 API',
        commercialAllowed: false,
        isActive: true,
        coverageNotes: 'Public upcoming cricket fixtures via eventsday.php',
      },
    });

    const nowUtc = new Date();
    let discovered = 0;
    let upserted = 0;

    for (let offset = 0; offset <= daysAhead; offset++) {
      const target = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate() + offset));
      const dateStr = target.toISOString().slice(0, 10);

      try {
        const resp = await fetch(`${this.baseUrl}/eventsday.php?d=${dateStr}&s=Cricket`);
        if (!resp.ok) continue;
        const json = (await resp.json()) as { events?: Array<Record<string, unknown>> | null };
        const events = json.events ?? [];

        for (const ev of events) {
          discovered += 1;
          const status = String(ev.strStatus ?? 'Not Started');
          if (['Match Finished', 'FT', 'AOT', 'Postponed', 'Cancelled', 'Abandoned'].includes(status)) {
            continue;
          }

          const rawHome = String(ev.strHomeTeam ?? '').trim();
          const rawAway = String(ev.strAwayTeam ?? '').trim();
          if (!rawHome || !rawAway) continue;

          const startIso = ev.strTimestamp
            ? String(ev.strTimestamp)
            : `${ev.dateEvent}T${ev.strTime || '00:00:00'}Z`;
          const startDt = new Date(startIso.endsWith('Z') ? startIso : `${startIso}Z`);
          if (isNaN(startDt.getTime()) || startDt <= nowUtc) continue;

          const team1Name = this.normalizeTeamName(rawHome);
          const team2Name = this.normalizeTeamName(rawAway);
          const leagueName = String(ev.strLeague ?? 'Cricket Fixture');
          const format = this.inferFormat(leagueName);
          const gender = leagueName.toLowerCase().includes('women') ? 'female' : 'male';

          const t1Badge = ev.strHomeTeamBadge ? String(ev.strHomeTeamBadge) : null;
          const t2Badge = ev.strAwayTeamBadge ? String(ev.strAwayTeamBadge) : null;

          const t1 = await this.prisma.team.upsert({
            where: { name_gender: { name: team1Name, gender } },
            update: { ...(t1Badge ? { logoUrl: t1Badge } : {}) },
            create: {
              sourceId: source.id,
              name: team1Name,
              gender,
              logoUrl: t1Badge,
              imageSource: t1Badge ? 'thesportsdb' : null,
            },
          });

          const t2 = await this.prisma.team.upsert({
            where: { name_gender: { name: team2Name, gender } },
            update: { ...(t2Badge ? { logoUrl: t2Badge } : {}) },
            create: {
              sourceId: source.id,
              name: team2Name,
              gender,
              logoUrl: t2Badge,
              imageSource: t2Badge ? 'thesportsdb' : null,
            },
          });

          const comp = await this.prisma.competition.upsert({
            where: { sourceId_name_gender: { sourceId: source.id, name: leagueName, gender } },
            update: {},
            create: { sourceId: source.id, name: leagueName, format, gender },
          });

          let venueId: number | null = null;
          const venueName = ev.strVenue ? String(ev.strVenue).trim() : null;
          if (venueName) {
            const existingVenue = await this.prisma.venue.findFirst({
              where: { name: venueName },
              select: { id: true },
            });
            if (existingVenue) {
              venueId = existingVenue.id;
            } else {
              const createdVenue = await this.prisma.venue.create({
                data: {
                  name: venueName,
                  country: ev.strCountry ? String(ev.strCountry) : null,
                },
              });
              venueId = createdVenue.id;
            }
          }

          const extId = String(ev.idEvent);
          await this.prisma.match.upsert({
            where: { sourceId_externalMatchId: { sourceId: source.id, externalMatchId: extId } },
            update: {
              matchDate: new Date(dateStr),
              startDatetime: startDt,
              venueId,
              matchStatus: 'SCHEDULED',
              providerUpdatedAt: new Date(),
            },
            create: {
              sourceId: source.id,
              externalMatchId: extId,
              competitionId: comp.id,
              venueId,
              format,
              matchType: format,
              gender,
              matchDate: new Date(dateStr),
              startDatetime: startDt,
              team1Id: t1.id,
              team2Id: t2.id,
              isLive: false,
              matchStatus: 'SCHEDULED',
              providerUpdatedAt: new Date(),
            },
          });
          upserted += 1;
        }
      } catch (err) {
        this.logger.warn(`TheSportsDB fetch failed for ${dateStr}: ${err instanceof Error ? err.message : 'err'}`);
      }
    }

    return {
      synced: true,
      source: 'thesportsdb',
      discovered,
      upserted,
      syncedAt: new Date().toISOString(),
    };
  }
}
