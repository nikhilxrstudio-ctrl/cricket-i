import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CricketProviderDescriptor } from '../interfaces/cricket-provider.interface';

@Injectable()
export class TigzigAdapter {
  private readonly manifestUrl: string;

  constructor(private readonly config: ConfigService) {
    this.manifestUrl =
      this.config.get<string>('TIGZIG_MANIFEST_URL') ??
      'https://api.tigzig.com/cricket/v1/downloads/manifest';
  }

  getDescriptor(): CricketProviderDescriptor {
    return {
      code: 'tigzig',
      name: 'TIGZIG Cricket Database (Cricsheet-derived)',
      requiresKey: false,
      configured: true,
      status: 'CONNECTED',
      license: 'ODC-BY 1.0',
      quotaNotes: 'No signup, no API key. Refreshed twice daily; historical only (not real-time live).',
      docsUrl: 'https://www.tigzig.com/apis/database',
      capabilities: {
        historicalData: true,
        liveScores: false,
        liveBallByBall: false,
        upcomingFixtures: false,
        scorecards: true,
        playerInfo: true,
      },
      lastCheckedAt: null,
    };
  }

  async checkManifest(): Promise<{ ok: boolean; generatedAt?: string; matchInfoRows?: number; ballByBallRows?: number; error?: string }> {
    try {
      const res = await fetch(this.manifestUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'CricketIntelligence/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return { ok: false, error: `HTTP ${res.status}` };
      }
      const json = (await res.json()) as {
        generated_at?: string;
        files?: Record<string, { row_count?: number }>;
      };
      return {
        ok: true,
        generatedAt: json.generated_at,
        matchInfoRows: json.files?.['match_info.parquet']?.row_count,
        ballByBallRows: json.files?.['ball_by_ball.parquet']?.row_count,
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Network error' };
    }
  }
}
