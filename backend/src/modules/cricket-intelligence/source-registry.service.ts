import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

const DEFAULT_SOURCES = [
  {
    code: 'cricsheet',
    name: 'Cricsheet Historical Ball-by-Ball',
    category: 'STATS',
    baseUrl: 'https://cricsheet.org/',
    accessMethod: 'DATASET',
    licenseName: 'ODC-By v1.0',
    commercialPermission: 'PERMITTED',
    attributionRequired: true,
    rateLimitNote: 'Static ZIP downloads (respect polite intervals)',
    reliabilityStatus: 'VERIFIED',
    enabled: true,
  },
  {
    code: 'cricsheet_people_registry',
    name: 'Cricsheet Register people.csv (Cross-Platform IDs)',
    category: 'STATS',
    baseUrl: 'https://cricsheet.org/register/people.csv',
    accessMethod: 'DATASET',
    licenseName: 'ODC-By v1.0',
    commercialPermission: 'PERMITTED',
    attributionRequired: true,
    rateLimitNote: 'Single cached CSV download; maps BCCI, Cricbuzz, BigBash, Opta, CricketArchive, Cricinfo IDs',
    reliabilityStatus: 'VERIFIED',
    enabled: true,
  },
  {
    code: 'cricsheet_names_registry',
    name: 'Cricsheet Register names.csv (Player Aliases)',
    category: 'STATS',
    baseUrl: 'https://cricsheet.org/register/names.csv',
    accessMethod: 'DATASET',
    licenseName: 'ODC-By v1.0',
    commercialPermission: 'PERMITTED',
    attributionRequired: true,
    rateLimitNote: 'Single cached CSV download; historical names & aliases matched by exact cricsheet_registry_id',
    reliabilityStatus: 'VERIFIED',
    enabled: true,
  },
  {
    code: 'cricsheet_venues_registry',
    name: 'Cricsheet Register venues.csv (Venue IDs)',
    category: 'VENUE',
    baseUrl: 'https://cricsheet.org/register/venues.csv',
    accessMethod: 'DATASET',
    licenseName: 'ODC-By v1.0',
    commercialPermission: 'PERMITTED',
    attributionRequired: true,
    rateLimitNote: 'Single cached CSV download; canonical venue IDs & Cricinfo key mapping',
    reliabilityStatus: 'VERIFIED',
    enabled: true,
  },
  {
    code: 'wikidata_sparql',
    name: 'Wikidata SPARQL Player Metadata',
    category: 'STATS',
    baseUrl: 'https://query.wikidata.org/',
    accessMethod: 'API',
    licenseName: 'CC0 1.0 Public Domain',
    commercialPermission: 'PERMITTED',
    attributionRequired: false,
    rateLimitNote: 'WDQS strict throttling (429/503 burst sensitive); prefer wikidata_entity_api',
    reliabilityStatus: 'SINGLE_SOURCE',
    enabled: true,
  },
  {
    code: 'wikipedia_cricket_api',
    name: 'Wikipedia MediaWiki API (Infobox cricketer)',
    category: 'STATS',
    baseUrl: 'https://en.wikipedia.org/w/api.php',
    accessMethod: 'API',
    licenseName: 'CC BY-SA 4.0',
    commercialPermission: 'PERMITTED',
    attributionRequired: true,
    rateLimitNote: 'Polite User-Agent & >=400ms delay; structured Infobox cricketer only',
    reliabilityStatus: 'VERIFIED',
    enabled: true,
  },
  {
    code: 'wikidata_entity_api',
    name: 'Wikidata Entity Search & Claims API',
    category: 'STATS',
    baseUrl: 'https://www.wikidata.org/w/api.php',
    accessMethod: 'API',
    licenseName: 'CC0 1.0 Public Domain',
    commercialPermission: 'PERMITTED',
    attributionRequired: false,
    rateLimitNote: 'Cross-checks P569 (DOB), P27 (country), P2697 (Cricinfo ID)',
    reliabilityStatus: 'VERIFIED',
    enabled: true,
  },
  {
    code: 'bbc_sport_cricket_rss',
    name: 'BBC Sport Cricket RSS Metadata',
    category: 'NEWS_RSS',
    baseUrl: 'https://feeds.bbci.co.uk/sport/cricket/rss.xml',
    accessMethod: 'RSS',
    licenseName: 'Publisher Copyright (metadata/links only)',
    commercialPermission: 'PERMISSION_REQUIRED',
    attributionRequired: true,
    rateLimitNote: 'Poll every 30-60 min; never store full articles',
    reliabilityStatus: 'SINGLE_SOURCE',
    enabled: true,
  },
  {
    code: 'thesportsdb_free',
    name: 'TheSportsDB Free v1 Fixtures',
    category: 'OFFICIAL',
    baseUrl: 'https://www.thesportsdb.com/',
    accessMethod: 'API',
    licenseName: 'Free Tier Non-Commercial',
    commercialPermission: 'NON_COMMERCIAL',
    attributionRequired: true,
    rateLimitNote: 'Free v1 rate limited; no ball-by-ball scorecards',
    reliabilityStatus: 'SINGLE_SOURCE',
    enabled: false,
  },
  {
    code: 'open_meteo_free',
    name: 'Open-Meteo Weather API (Free)',
    category: 'WEATHER',
    baseUrl: 'https://api.open-meteo.com/',
    accessMethod: 'API',
    licenseName: 'CC BY 4.0 Non-Commercial API',
    commercialPermission: 'NON_COMMERCIAL',
    attributionRequired: true,
    rateLimitNote: 'Requires paid plan for commercial deployment',
    reliabilityStatus: 'SINGLE_SOURCE',
    enabled: true,
  },
  {
    code: 'sportmonks_cricket',
    name: 'Sportmonks Cricket API (Paid)',
    category: 'OFFICIAL',
    baseUrl: 'https://cricket.sportmonks.com/',
    accessMethod: 'API',
    licenseName: 'Commercial Subscription',
    commercialPermission: 'PAID',
    attributionRequired: false,
    rateLimitNote: 'Not configured (paid plan required)',
    reliabilityStatus: 'UNVERIFIED',
    enabled: false,
  },
  {
    code: 'espncricinfo_restricted',
    name: 'ESPNcricinfo (Restricted Reference)',
    category: 'NEWS_RSS',
    baseUrl: 'https://www.espncricinfo.com/',
    accessMethod: 'MANUAL',
    licenseName: 'Proprietary / Anti-bot WAF',
    commercialPermission: 'RESTRICTED',
    attributionRequired: true,
    rateLimitNote: 'DO NOT SCRAPE — disabled permanently per policy',
    reliabilityStatus: 'UNVERIFIED',
    enabled: false,
  },
];

@Injectable()
export class SourceRegistryService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    // Idempotent seed: ensures newly added sources (e.g. Wikipedia/Wikidata Entity API) appear automatically
    try {
      await this.seedDefaults();
    } catch {
      // Ignore if migration not yet applied in some environment
    }
  }

  async seedDefaults() {
    for (const s of DEFAULT_SOURCES) {
      await this.prisma.ciSource.upsert({
        where: { code: s.code },
        update: {},
        create: s,
      });
    }
    return this.listSources();
  }

  async listSources() {
    return this.prisma.ciSource.findMany({
      orderBy: [{ enabled: 'desc' }, { category: 'asc' }, { name: 'asc' }],
      include: {
        _count: { select: { jobs: true, records: true } },
      },
    });
  }

  async toggleSource(id: number, enabled: boolean) {
    const existing = await this.prisma.ciSource.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Source ${id} not found`);
    if (enabled && existing.commercialPermission === 'RESTRICTED') {
      throw new Error('RESTRICTED sources cannot be enabled automatically.');
    }
    return this.prisma.ciSource.update({
      where: { id },
      data: { enabled },
    });
  }
}
