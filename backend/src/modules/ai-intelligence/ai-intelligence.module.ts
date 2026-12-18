import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PlayersModule } from '../players/players.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { BattingModule } from '../batting/batting.module';
import { BowlingModule } from '../bowling/bowling.module';
import { MatchesModule } from '../matches/matches.module';
import { VenuesModule } from '../venues/venues.module';
import { WeatherModule } from '../weather/weather.module';
import { AiProviderService } from './ai-provider.service';
import { AiIntelligenceService } from './ai-intelligence.service';
import { AiIntelligenceController } from './ai-intelligence.controller';

@Module({
  imports: [PrismaModule, PlayersModule, AnalyticsModule, BattingModule, BowlingModule, MatchesModule, VenuesModule, WeatherModule],
  controllers: [AiIntelligenceController],
  providers: [AiProviderService, AiIntelligenceService],
  exports: [AiIntelligenceService, AiProviderService],
})
export class AiIntelligenceModule {}
