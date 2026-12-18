import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NormalizedLiveMatch, NormalizedProviderStatus, ProviderLiveSyncResponse } from './live-provider.interface';

@Injectable()
export class SportStatsProvider {
  private readonly logger = new Logger(SportStatsProvider.name);
  private readonly apiKey: string;
  private readonly baseUrl = 'https://api.sportstatsapi.com/api/v1';

  constructor(private readonly config: ConfigService) {
    this.apiKey = (this.config.get<string>('SPORTSTATS_API_KEY') ?? '').trim();
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  getStatus(): NormalizedProviderStatus {
    return {
      provider: 'sportstats',
      displayName: 'SportStatsAPI',
      configured: this.isConfigured(),
      authStatus: this.isConfigured() ? 'CONFIGURED' : 'NOT_CONFIGURED',
      baseUrl: this.baseUrl,
      docsUrl: 'https://sportstatsapi.com/developers/free-cricket-api/',
      coverageNotes: 'Free plan: 100 req/day, up to 15-min delay until 31 Dec 2026 (subject to 2027 plan changes).',
      capabilities: {
        liveScores: true,
        scorecards: false,
        ballByBall: false,
      },
      hitsLimit: 100,
      ...(this.isConfigured() ? {} : { reason: 'SPORTSTATS_API_KEY is not configured in backend/.env' }),
    };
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
        error: 'SPORTSTATS_API_KEY is not configured',
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/cricket/matches/live`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      const durationMs = Date.now() - started;

      if (!res.ok) {
        const errorCategory =
          res.status === 401
            ? 'AUTH_FAILED'
            : res.status === 403
              ? 'PLAN_FORBIDDEN'
              : res.status === 429
                ? 'RATE_LIMITED'
                : 'HTTP_ERROR';
        this.logger.warn(`[sportstats] GET /cricket/matches/live -> HTTP ${res.status} (${durationMs}ms)`);
        return {
          ok: false,
          configured: true,
          httpStatus: res.status,
          durationMs,
          errorCategory,
          matches: [],
          error: `SportStatsAPI HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
      const rawList = json.data ?? [];
      const normalized: NormalizedLiveMatch[] = rawList.map((m) => {
        const home = (m.home_team as Record<string, unknown> | undefined)?.name ?? m.team1 ?? 'Team 1';
        const away = (m.away_team as Record<string, unknown> | undefined)?.name ?? m.team2 ?? 'Team 2';
        return {
          externalMatchId: String(m.id),
          name: `${home} vs ${away}`,
          competitionName: (m.league as Record<string, unknown> | undefined)?.name
            ? String((m.league as Record<string, unknown>).name)
            : null,
          format: String(m.format ?? 'T20'),
          venueName: m.venue ? String(m.venue) : null,
          startDatetime: m.start_time ? new Date(String(m.start_time)) : new Date(),
          statusText: String(m.status ?? 'LIVE'),
          isLive: true,
          team1: { externalId: String(home), name: String(home), shortName: null, logoUrl: null },
          team2: { externalId: String(away), name: String(away), shortName: null, logoUrl: null },
          innings: [],
        };
      });

      this.logger.log(`[sportstats] GET /cricket/matches/live -> HTTP ${res.status} (${durationMs}ms), live=${normalized.length}`);
      return {
        ok: true,
        configured: true,
        httpStatus: res.status,
        durationMs,
        errorCategory: 'OK',
        matches: normalized,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      return {
        ok: false,
        configured: true,
        httpStatus: null,
        durationMs,
        errorCategory: 'NETWORK_ERROR',
        matches: [],
        error: err instanceof Error ? err.message : 'Network error',
      };
    }
  }
}
