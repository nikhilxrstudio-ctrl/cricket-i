import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CricketProviderDescriptor } from '../interfaces/cricket-provider.interface';

@Injectable()
export class OpenCricketAdapter {
  private readonly apiKey: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = (this.config.get<string>('OPENCRICKET_API_KEY') ?? '').trim();
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  getDescriptor(): CricketProviderDescriptor {
    return {
      code: 'opencricket',
      name: 'OpenCricket API',
      requiresKey: true,
      configured: this.isConfigured(),
      status: this.isConfigured() ? 'CONNECTED' : 'AUTHENTICATION_REQUIRED',
      license: 'API Terms (ESPN live / Cricsheet historical)',
      quotaNotes: 'Free Starter: 1,000 req/mo (10 req/min, last 12m scorecards only; live scores require $14/mo Developer plan).',
      docsUrl: 'https://opencricketapi.com/docs',
      capabilities: {
        historicalData: true,
        liveScores: false, // Free Starter plan excludes live scores
        liveBallByBall: false,
        upcomingFixtures: false,
        scorecards: true,
        playerInfo: true,
      },
      lastCheckedAt: null,
      ...(this.isConfigured() ? {} : { errorMessage: 'OPENCRICKET_API_KEY is not set in backend/.env' }),
    };
  }
}
