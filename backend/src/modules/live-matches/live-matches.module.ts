import { Module } from '@nestjs/common';
import { LiveMatchesController } from './live-matches.controller';
import { LiveMatchesService } from './live-matches.service';
import { CricketDataProvider } from './providers/cricketdata.provider';
import { SportmonksAdapter } from './providers/sportmonks.adapter';
import { SportStatsProvider } from './providers/sportstats.provider';

@Module({
  controllers: [LiveMatchesController],
  providers: [LiveMatchesService, CricketDataProvider, SportStatsProvider, SportmonksAdapter],
  exports: [LiveMatchesService, CricketDataProvider, SportStatsProvider, SportmonksAdapter],
})
export class LiveMatchesModule {}
