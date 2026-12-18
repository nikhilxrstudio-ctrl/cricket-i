import { Module } from '@nestjs/common';
import { LiveMatchesModule } from '../live-matches/live-matches.module';
import { MatchesModule } from '../matches/matches.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [LiveMatchesModule, MatchesModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
