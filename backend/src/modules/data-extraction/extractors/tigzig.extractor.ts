import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class TigzigExtractor {
  private readonly manifestUrl: string;

  constructor(private readonly config: ConfigService) {
    this.manifestUrl =
      this.config.get<string>('TIGZIG_MANIFEST_URL') ??
      'https://api.tigzig.com/cricket/v1/downloads/manifest';
  }

  async fetchManifest(): Promise<{
    httpStatus: number;
    generatedAt: string | null;
    matchInfoRows: number;
    ballByBallRows: number;
    license: string;
  }> {
    const res = await fetch(this.manifestUrl, {
      headers: { 'User-Agent': 'CricketIntelligence/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      throw new Error(`TIGZIG manifest returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      generated_at?: string;
      license?: string;
      files?: Record<string, { row_count?: number }>;
    };
    return {
      httpStatus: res.status,
      generatedAt: json.generated_at ?? null,
      matchInfoRows: json.files?.['match_info.parquet']?.row_count ?? 0,
      ballByBallRows: json.files?.['ball_by_ball.parquet']?.row_count ?? 0,
      license: json.license ?? 'ODC-BY-1.0',
    };
  }
}
