import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ProviderStatus {
  provider: 'sportmonks';
  configured: boolean;
  baseUrl: string;
  reason?: string;
}

export type ProviderErrorCategory =
  | 'OK'
  | 'UNCONFIGURED'
  | 'AUTH_FAILED'
  | 'PLAN_FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR';

export interface ProviderFetchResult<T> {
  ok: boolean;
  configured: boolean;
  httpStatus: number | null;
  durationMs: number;
  errorCategory: ProviderErrorCategory;
  data: T | null;
  error?: string;
}

@Injectable()
export class SportmonksAdapter {
  private readonly logger = new Logger(SportmonksAdapter.name);
  private readonly token: string;
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    this.token = (this.config.get<string>('SPORTMONKS_API_TOKEN') ?? '').trim();
    this.baseUrl = (
      this.config.get<string>('SPORTMONKS_BASE_URL') ?? 'https://cricket.sportmonks.com/api/v2.0'
    ).replace(/\/$/, '');
  }

  isConfigured(): boolean {
    return this.token.length > 0;
  }

  getStatus(): ProviderStatus {
    return {
      provider: 'sportmonks',
      configured: this.isConfigured(),
      baseUrl: this.baseUrl,
      ...(this.isConfigured() ? {} : { reason: 'SPORTMONKS_API_TOKEN is not configured in backend/.env' }),
    };
  }

  private async request<T>(path: string, include?: string): Promise<ProviderFetchResult<T>> {
    const started = Date.now();
    if (!this.isConfigured()) {
      return {
        ok: false,
        configured: false,
        httpStatus: null,
        durationMs: 0,
        errorCategory: 'UNCONFIGURED',
        data: null,
        error: 'SPORTMONKS_API_TOKEN is not configured',
      };
    }

    const url = new URL(`${this.baseUrl}${path}`);
    url.searchParams.set('api_token', this.token);
    if (include) {
      url.searchParams.set('include', include);
    }

    try {
      const res = await fetch(url.toString(), { method: 'GET' });
      const durationMs = Date.now() - started;

      if (!res.ok) {
        const body = await res.text();
        let errorCategory: ProviderErrorCategory = 'HTTP_ERROR';
        if (res.status === 401) errorCategory = 'AUTH_FAILED';
        else if (res.status === 403) errorCategory = 'PLAN_FORBIDDEN';
        else if (res.status === 404) errorCategory = 'NOT_FOUND';
        else if (res.status === 429) errorCategory = 'RATE_LIMITED';
        else if (res.status >= 500) errorCategory = 'SERVER_ERROR';

        this.logger.warn(
          `[sportmonks] GET ${path} -> HTTP ${res.status} (${durationMs}ms) [${errorCategory}]`,
        );
        return {
          ok: false,
          configured: true,
          httpStatus: res.status,
          durationMs,
          errorCategory,
          data: null,
          error: `Sportmonks HTTP ${res.status}: ${body.slice(0, 200)}`,
        };
      }

      const json = (await res.json()) as { data?: T };
      this.logger.log(`[sportmonks] GET ${path} -> HTTP ${res.status} (${durationMs}ms)`);
      return {
        ok: true,
        configured: true,
        httpStatus: res.status,
        durationMs,
        errorCategory: 'OK',
        data: json.data ?? null,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      const msg = err instanceof Error ? err.message : 'Unknown network error';
      this.logger.error(`[sportmonks] GET ${path} failed (${durationMs}ms): ${msg}`);
      return {
        ok: false,
        configured: true,
        httpStatus: null,
        durationMs,
        errorCategory: 'NETWORK_ERROR',
        data: null,
        error: msg,
      };
    }
  }

  fetchLiveScores() {
    return this.request<Record<string, unknown>[]>(
      '/livescores',
      'runs,localteam,visitorteam,league,season,venue',
    );
  }

  fetchFixtureDetails(fixtureId: string | number) {
    return this.request<Record<string, unknown>>(
      `/fixtures/${fixtureId}`,
      'runs,batting.batsman,bowling.bowler,lineup,balls.batsman,balls.bowler,balls.score,venue,localteam,visitorteam,league,season,stage,manofmatch,tosswon',
    );
  }

  fetchFixturesBetween(startDate: string, endDate: string, page = 1) {
    return this.request<Record<string, unknown>[]>(
      `/fixtures?filter[starts_between]=${startDate},${endDate}&page=${page}`,
      'localteam,visitorteam,venue,league,season,stage,runs,manofmatch,tosswon',
    );
  }

  fetchTeams(page = 1) {
    return this.request<Record<string, unknown>[]>(`/teams?page=${page}`, 'country');
  }

  fetchTeamSquad(teamId: string | number, seasonId?: string | number) {
    const path = seasonId ? `/teams/${teamId}/squad/${seasonId}` : `/teams/${teamId}?include=squad`;
    return this.request<Record<string, unknown>>(path);
  }

  fetchPlayer(playerId: string | number) {
    return this.request<Record<string, unknown>>(`/players/${playerId}`, 'country,position');
  }

  static normalizePlayerRole(positionName?: string | null): string | null {
    const raw = (positionName ?? '').trim().toLowerCase();
    if (!raw) return null;
    if (raw.includes('wicketkeeper') && raw.includes('bat')) return 'Wicketkeeper-batter';
    if (raw.includes('wicketkeeper') || raw === 'wk') return 'Wicketkeeper';
    if (raw.includes('allrounder') || raw.includes('all-rounder')) return 'All-rounder';
    if (raw.includes('bowler')) return 'Bowler';
    if (raw.includes('batsman') || raw.includes('batter')) return 'Batter';
    return null;
  }
}
