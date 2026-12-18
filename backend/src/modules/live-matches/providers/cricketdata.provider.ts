import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizeProviderImageUrl } from '../../../common/image-url.util';
import {
  NormalizedLiveInnings,
  NormalizedLiveMatch,
  NormalizedProviderStatus,
  ProviderLiveSyncResponse,
} from './live-provider.interface';

@Injectable()
export class CricketDataProvider {
  private readonly logger = new Logger(CricketDataProvider.name);
  private readonly apiKey: string;
  private readonly baseUrl = 'https://api.cricapi.com/v1';
  private lastRemainingRequests: number | null = null;
  private lastHitsLimit: number | null = null;

  constructor(private readonly config: ConfigService) {
    this.apiKey = (this.config.get<string>('CRICKETDATA_API_KEY') ?? '').trim();
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  getStatus(): NormalizedProviderStatus {
    return {
      provider: 'cricketdata',
      displayName: 'CricketData.org (CricAPI)',
      configured: this.isConfigured(),
      authStatus: this.isConfigured() ? 'CONFIGURED' : 'NOT_CONFIGURED',
      baseUrl: this.baseUrl,
      docsUrl: 'https://cricketdata.org/live-data-and-api-guide/',
      coverageNotes: 'Free plan: 100 hits/day. Provides live match list & innings scores; no live ball-by-ball.',
      capabilities: {
        liveScores: true,
        scorecards: false,
        ballByBall: false,
      },
      remainingRequests: this.lastRemainingRequests,
      hitsLimit: this.lastHitsLimit ?? 100,
      ...(this.isConfigured() ? {} : { reason: 'CRICKETDATA_API_KEY is not configured in backend/.env' }),
    };
  }

  private normalizeFormat(matchType?: string): string {
    const mt = (matchType ?? '').trim().toLowerCase();
    if (mt === 't20' || mt === 't20i') return 'T20';
    if (mt === 'odi') return 'ODI';
    if (mt === 'test') return 'Test';
    return matchType ? matchType.toUpperCase() : 'Other';
  }

  async fetchLiveMatches(): Promise<ProviderLiveSyncResponse> {
    const started = Date.now();
    if (!this.isConfigured()) {
      return {
        ok: false,
        configured: false,
        httpStatus: null,
        durationMs: 0,
        errorCategory: 'UNCONFIGURED',
        matches: [],
        error: 'CRICKETDATA_API_KEY is not configured',
      };
    }

    const url = `${this.baseUrl}/currentMatches?apikey=${encodeURIComponent(this.apiKey)}&offset=0`;
    try {
      const res = await fetch(url, { method: 'GET' });
      const durationMs = Date.now() - started;

      if (!res.ok) {
        const errorCategory =
          res.status === 401 || res.status === 403
            ? 'AUTH_FAILED'
            : res.status === 429
              ? 'RATE_LIMITED'
              : 'HTTP_ERROR';
        this.logger.warn(`[cricketdata] GET /currentMatches -> HTTP ${res.status} (${durationMs}ms)`);
        return {
          ok: false,
          configured: true,
          httpStatus: res.status,
          durationMs,
          errorCategory,
          matches: [],
          error: `CricketData HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as {
        status?: string;
        reason?: string;
        data?: Array<Record<string, unknown>>;
        info?: { hitsToday?: number; hitsLimit?: number };
      };

      const hitsToday = json.info?.hitsToday;
      const hitsLimit = json.info?.hitsLimit;
      if (typeof hitsToday === 'number' && typeof hitsLimit === 'number') {
        this.lastHitsLimit = hitsLimit;
        this.lastRemainingRequests = Math.max(0, hitsLimit - hitsToday);
      }

      if (json.status !== 'success') {
        const reason = json.reason ?? 'CricketData API returned failure status';
        const isAuth = reason.toLowerCase().includes('apikey') || reason.toLowerCase().includes('key');
        const isLimit = reason.toLowerCase().includes('limit') || reason.toLowerCase().includes('hits');
        const errorCategory = isAuth ? 'AUTH_FAILED' : isLimit ? 'RATE_LIMITED' : 'HTTP_ERROR';
        this.logger.warn(`[cricketdata] API failure (${durationMs}ms): ${reason}`);
        return {
          ok: false,
          configured: true,
          httpStatus: res.status,
          durationMs,
          errorCategory,
          matches: [],
          remainingRequests: this.lastRemainingRequests,
          hitsLimit: this.lastHitsLimit,
          error: reason,
        };
      }

      const rawList = json.data ?? [];
      const normalized: NormalizedLiveMatch[] = rawList
        .filter((m) => Boolean(m.matchStarted) && !Boolean(m.matchEnded))
        .map((m) => {
          const teams = (m.teams as string[] | undefined) ?? [];
          const teamInfo = (m.teamInfo as Array<Record<string, unknown>> | undefined) ?? [];
          const t1Name = teams[0] ?? String(m.team1 ?? 'Team 1');
          const t2Name = teams[1] ?? String(m.team2 ?? 'Team 2');
          const t1Info = teamInfo.find((ti) => ti.name === t1Name) ?? teamInfo[0];
          const t2Info = teamInfo.find((ti) => ti.name === t2Name) ?? teamInfo[1];

          const scoreArr = (m.score as Array<Record<string, unknown>> | undefined) ?? [];
          const innings: NormalizedLiveInnings[] = scoreArr.map((s, idx) => {
            const innLabel = String(s.inning ?? '');
            const battingTeamName = innLabel.toLowerCase().includes(t2Name.toLowerCase()) ? t2Name : t1Name;
            return {
              inningsNumber: idx + 1,
              battingTeamName,
              runs: Number(s.r ?? 0),
              wickets: Number(s.w ?? 0),
              overs: Number(s.o ?? 0),
            };
          });

          const startDt = m.dateTimeGMT
            ? new Date(String(m.dateTimeGMT))
            : m.date
              ? new Date(String(m.date))
              : new Date();

          return {
            externalMatchId: String(m.id),
            name: String(m.name ?? `${t1Name} vs ${t2Name}`),
            competitionName: null,
            format: this.normalizeFormat(m.matchType ? String(m.matchType) : undefined),
            venueName: m.venue ? String(m.venue) : null,
            startDatetime: startDt,
            statusText: String(m.status ?? 'LIVE'),
            isLive: true,
            team1: {
              externalId: t1Name.toLowerCase().replace(/\s+/g, '-'),
              name: t1Name,
              shortName: t1Info?.shortname ? String(t1Info.shortname) : null,
              logoUrl: normalizeProviderImageUrl((t1Info?.img ?? m.team1img) as string | undefined),
            },
            team2: {
              externalId: t2Name.toLowerCase().replace(/\s+/g, '-'),
              name: t2Name,
              shortName: t2Info?.shortname ? String(t2Info.shortname) : null,
              logoUrl: normalizeProviderImageUrl((t2Info?.img ?? m.team2img) as string | undefined),
            },
            innings,
          };
        });

      this.logger.log(
        `[cricketdata] GET /currentMatches -> HTTP ${res.status} (${durationMs}ms), total=${rawList.length}, live=${normalized.length}`,
      );

      return {
        ok: true,
        configured: true,
        httpStatus: res.status,
        durationMs,
        errorCategory: 'OK',
        matches: normalized,
        remainingRequests: this.lastRemainingRequests,
        hitsLimit: this.lastHitsLimit,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      const msg = err instanceof Error ? err.message : 'Network error';
      this.logger.error(`[cricketdata] Network error (${durationMs}ms): ${msg}`);
      return {
        ok: false,
        configured: true,
        httpStatus: null,
        durationMs,
        errorCategory: 'NETWORK_ERROR',
        matches: [],
        error: msg,
      };
    }
  }
}
