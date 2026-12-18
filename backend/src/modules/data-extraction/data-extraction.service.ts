import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { LiveMatchesService } from '../live-matches/live-matches.service';
import { TheSportsDbExtractor } from './extractors/thesportsdb.extractor';
import { TigzigExtractor } from './extractors/tigzig.extractor';

export interface ExtractionSourceRecord {
  code: string;
  name: string;
  type: 'PUBLIC_JSON' | 'JSON_MANIFEST' | 'ZIP_JSON_DATASET' | 'FREE_TIER_API' | 'HTML_SCRAPE' | 'RSS_AND_HTML';
  url: string;
  connectionStatus: 'CONNECTED' | 'IDLE' | 'AWAITING_KEY' | 'BLOCKED' | 'ERROR';
  permissionStatus: 'PERMITTED' | 'PENDING_KEY' | 'BLOCKED_BY_TOS';
  license: string;
  lastSuccessfulSync: string | null;
  matchesCollected: number;
  recordsUpdated: number;
  latestError: string | null;
  enabled: boolean;
  notes: string;
}

@Injectable()
export class DataExtractionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataExtractionService.name);
  private readonly sources = new Map<string, ExtractionSourceRecord>();
  private scheduleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly theSportsDb: TheSportsDbExtractor,
    private readonly tigzig: TigzigExtractor,
    private readonly liveMatchesService: LiveMatchesService,
  ) {
    this.initRegistry();
  }

  private initRegistry() {
    const hasCricketDataKey = Boolean((this.config.get<string>('CRICKETDATA_API_KEY') || '').trim());
    const defaults: ExtractionSourceRecord[] = [
      {
        code: 'thesportsdb_schedule',
        name: 'TheSportsDB Cricket Schedule',
        type: 'PUBLIC_JSON',
        url: 'https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php',
        connectionStatus: 'CONNECTED',
        permissionStatus: 'PERMITTED',
        license: 'TheSportsDB Free v1 Test Key (Schedule Only)',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: null,
        enabled: true,
        notes: 'Extracts upcoming & scheduled T20/ODI/Test fixtures with externalMatchId deduplication.',
      },
      {
        code: 'tigzig_manifest',
        name: 'TIGZIG Cricket Database Manifest',
        type: 'JSON_MANIFEST',
        url: 'https://api.tigzig.com/cricket/v1/downloads/manifest',
        connectionStatus: 'CONNECTED',
        permissionStatus: 'PERMITTED',
        license: 'ODC-BY 1.0 (No signup, no key)',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: null,
        enabled: true,
        notes: 'Verifies twice-daily Cricsheet-derived Parquet/CSV dataset freshness and row counts.',
      },
      {
        code: 'cricsheet_archive',
        name: 'Cricsheet Historical Archive',
        type: 'ZIP_JSON_DATASET',
        url: 'https://cricsheet.org/downloads/all_json.zip',
        connectionStatus: 'CONNECTED',
        permissionStatus: 'PERMITTED',
        license: 'ODC-BY 1.0',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: null,
        enabled: true,
        notes: 'Primary historical ball-by-ball dataset imported into PostgreSQL.',
      },
      {
        code: 'cricketdata',
        name: 'CricketData.org (CricAPI)',
        type: 'FREE_TIER_API',
        url: 'https://api.cricapi.com/v1/currentMatches',
        connectionStatus: hasCricketDataKey ? 'CONNECTED' : 'AWAITING_KEY',
        permissionStatus: hasCricketDataKey ? 'PERMITTED' : 'PENDING_KEY',
        license: 'Free Tier (100 hits/day, non-commercial)',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: hasCricketDataKey ? null : 'CRICKETDATA_API_KEY is not configured in backend/.env',
        enabled: hasCricketDataKey,
        notes: 'Live cricket scores when a free registered CRICKETDATA_API_KEY is configured.',
      },
      {
        code: 'crex',
        name: 'CREX Live Score',
        type: 'HTML_SCRAPE',
        url: 'https://crex.com/cricket-live-score',
        connectionStatus: 'BLOCKED',
        permissionStatus: 'BLOCKED_BY_TOS',
        license: 'Personal use only — scraping & redistribution prohibited',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: 'Blocked: Terms of Use prohibit automated extraction and redistribution.',
        enabled: false,
        notes: 'Not scraped; retained in registry for transparent compliance audit.',
      },
      {
        code: 'cricbuzz',
        name: 'Cricbuzz Live Scores',
        type: 'HTML_SCRAPE',
        url: 'https://www.cricbuzz.com/cricket-match/live-scores',
        connectionStatus: 'BLOCKED',
        permissionStatus: 'BLOCKED_BY_TOS',
        license: 'All rights reserved — scraping prohibited',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: 'Blocked: Terms of Use prohibit automated scraping and redistribution.',
        enabled: false,
        notes: 'Not scraped; retained in registry for transparent compliance audit.',
      },
      {
        code: 'espncricinfo',
        name: 'ESPNcricinfo Live & RSS',
        type: 'RSS_AND_HTML',
        url: 'https://www.espncricinfo.com/live-cricket-score',
        connectionStatus: 'BLOCKED',
        permissionStatus: 'BLOCKED_BY_TOS',
        license: 'Personal feed only — commercial/public redistribution prohibited',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: 'Blocked: Public/commercial redistribution requires written syndication license.',
        enabled: false,
        notes: 'Not redistributed; retained in registry for transparent compliance audit.',
      },
      {
        code: 'official_boards',
        name: 'ICC / BCCI / IPL / Cricket Australia',
        type: 'HTML_SCRAPE',
        url: 'https://www.icc-cricket.com/',
        connectionStatus: 'BLOCKED',
        permissionStatus: 'BLOCKED_BY_TOS',
        license: 'Proprietary — systematic retrieval & database compilation prohibited',
        lastSuccessfulSync: null,
        matchesCollected: 0,
        recordsUpdated: 0,
        latestError: 'Blocked: Exclusive data rights licensed to commercial agencies.',
        enabled: false,
        notes: 'Not scraped; retained in registry for transparent compliance audit.',
      },
    ];

    for (const s of defaults) {
      this.sources.set(s.code, s);
    }
  }

  async onModuleInit() {
    // Hydrate Cricsheet and TheSportsDB counts from PostgreSQL on startup
    const [cricsheetCount, tsdbCount] = await Promise.all([
      this.prisma.match.count({ where: { source: { code: 'cricsheet' } } }),
      this.prisma.match.count({ where: { source: { code: 'thesportsdb' } } }),
    ]);

    const cric = this.sources.get('cricsheet_archive');
    if (cric) {
      cric.matchesCollected = cricsheetCount;
      cric.lastSuccessfulSync = new Date().toISOString();
    }
    const tsdb = this.sources.get('thesportsdb_schedule');
    if (tsdb) {
      tsdb.matchesCollected = tsdbCount;
    }

    // Respectful 6-hour background schedule for permitted public sources
    this.scheduleTimer = setInterval(() => {
      this.syncSource('thesportsdb_schedule').catch(() => {});
      this.syncSource('tigzig_manifest').catch(() => {});
    }, 6 * 3600 * 1000);
  }

  onModuleDestroy() {
    if (this.scheduleTimer) {
      clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
  }

  async listSources() {
    const [cricsheetCount, tsdbCount] = await Promise.all([
      this.prisma.match.count({ where: { source: { code: 'cricsheet' } } }),
      this.prisma.match.count({ where: { source: { code: 'thesportsdb' } } }),
    ]);
    const cric = this.sources.get('cricsheet_archive');
    if (cric) cric.matchesCollected = cricsheetCount;
    const tsdb = this.sources.get('thesportsdb_schedule');
    if (tsdb) tsdb.matchesCollected = tsdbCount;

    return {
      sources: Array.from(this.sources.values()),
      schedulerIntervalHours: 6,
    };
  }

  toggleSource(code: string, enabled: boolean) {
    const src = this.sources.get(code);
    if (!src) throw new NotFoundException(`Extraction source "${code}" not found`);
    if (enabled && src.permissionStatus !== 'PERMITTED') {
      throw new ForbiddenException(`Cannot enable "${src.name}" — permission status is ${src.permissionStatus}`);
    }
    src.enabled = enabled;
    src.connectionStatus = enabled ? 'CONNECTED' : 'IDLE';
    return src;
  }

  async syncSource(code: string) {
    const src = this.sources.get(code);
    if (!src) throw new NotFoundException(`Extraction source "${code}" not found`);
    if (src.permissionStatus === 'BLOCKED_BY_TOS') {
      throw new ForbiddenException(`Sync blocked for "${src.name}": ${src.latestError}`);
    }
    if (!src.enabled) {
      throw new BadRequestException(`Source "${src.name}" is disabled or awaiting configuration`);
    }

    if (code === 'tigzig_manifest') {
      try {
        const res = await this.tigzig.fetchManifest();
        src.lastSuccessfulSync = new Date().toISOString();
        src.matchesCollected = res.matchInfoRows;
        src.recordsUpdated = res.ballByBallRows;
        src.latestError = null;
        src.connectionStatus = 'CONNECTED';
        return { synced: true, source: src, manifest: res };
      } catch (e) {
        src.connectionStatus = 'ERROR';
        src.latestError = e instanceof Error ? e.message : 'Manifest fetch failed';
        return { synced: false, source: src, error: src.latestError };
      }
    }

    if (code === 'thesportsdb_schedule') {
      try {
        const { httpStatus, fixtures, rawCount } = await this.theSportsDb.fetchFixtures();
        const dataSource = await this.prisma.dataSource.upsert({
          where: { code: 'thesportsdb' },
          update: { name: 'TheSportsDB Cricket Schedule' },
          create: {
            code: 'thesportsdb',
            name: 'TheSportsDB Cricket Schedule',
            baseUrl: 'https://www.thesportsdb.com/api/v1/json/123',
            licenseName: 'TheSportsDB Free v1 Test Key (Schedule Only)',
          },
        });

        let upserted = 0;
        let duplicatesSkipped = 0;

        for (const f of fixtures) {
          const team1 = await this.ensureTeam(dataSource.id, f.team1Name, f.team1Logo);
          const team2 = await this.ensureTeam(dataSource.id, f.team2Name, f.team2Logo);
          const comp = await this.prisma.competition.upsert({
            where: { sourceId_name_gender: { sourceId: dataSource.id, name: f.competitionName, gender: 'male' } },
            update: { format: f.format },
            create: { sourceId: dataSource.id, name: f.competitionName, format: f.format, gender: 'male' },
          });

          let venueId: number | null = null;
          if (f.venueName) {
            const existingVenue = await this.prisma.venue.findFirst({
              where: { name: { equals: f.venueName, mode: 'insensitive' } },
            });
            if (existingVenue) {
              venueId = existingVenue.id;
            } else {
              const v = await this.prisma.venue.create({
                data: { name: f.venueName, city: f.city ?? null, country: f.country ?? null },
              });
              venueId = v.id;
            }
          }

          const existingMatch = await this.prisma.match.findUnique({
            where: { sourceId_externalMatchId: { sourceId: dataSource.id, externalMatchId: f.externalMatchId } },
          });

          if (existingMatch) {
            await this.prisma.match.update({
              where: { id: existingMatch.id },
              data: {
                matchDate: f.matchDate,
                startDatetime: f.startDatetime,
                venueId: venueId ?? existingMatch.venueId,
                matchStatus: existingMatch.isLive ? existingMatch.matchStatus : f.matchStatus,
                providerUpdatedAt: new Date(),
              },
            });
            duplicatesSkipped += 1;
          } else {
            await this.prisma.match.create({
              data: {
                sourceId: dataSource.id,
                externalMatchId: f.externalMatchId,
                competitionId: comp.id,
                venueId,
                format: f.format,
                matchType: f.format,
                matchDate: f.matchDate,
                startDatetime: f.startDatetime,
                team1Id: team1.id,
                team2Id: team2.id,
                isLive: false,
                matchStatus: f.matchStatus,
                providerUpdatedAt: new Date(),
              },
            });
            upserted += 1;
          }
        }

        const totalTsdb = await this.prisma.match.count({ where: { sourceId: dataSource.id } });
        src.lastSuccessfulSync = new Date().toISOString();
        src.matchesCollected = totalTsdb;
        src.recordsUpdated = upserted + duplicatesSkipped;
        src.latestError = null;
        src.connectionStatus = 'CONNECTED';

        return {
          synced: true,
          httpStatus,
          rawDiscovered: rawCount,
          upsertedNew: upserted,
          updatedExisting: duplicatesSkipped,
          totalStored: totalTsdb,
          source: src,
        };
      } catch (e) {
        src.connectionStatus = 'ERROR';
        src.latestError = e instanceof Error ? e.message : 'TheSportsDB extraction failed';
        return { synced: false, source: src, error: src.latestError };
      }
    }

    if (code === 'cricketdata') {
      const res = await this.liveMatchesService.syncFromProvider();
      return { synced: Boolean((res as { synced?: boolean }).synced), source: src, detail: res };
    }

    return { synced: true, source: src, message: 'Cricsheet archive is already imported locally.' };
  }

  private async ensureTeam(sourceId: number, name: string, logoUrl?: string | null) {
    const existing = await this.prisma.team.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });
    if (existing) {
      if (!existing.logoUrl && logoUrl) {
        return this.prisma.team.update({ where: { id: existing.id }, data: { logoUrl } });
      }
      return existing;
    }
    return this.prisma.team.create({
      data: { sourceId, name, logoUrl: logoUrl ?? null },
    });
  }
}
