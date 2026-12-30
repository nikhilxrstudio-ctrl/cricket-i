import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AiIntelligenceModule } from '../ai-intelligence/ai-intelligence.module';
import { WeatherModule } from '../weather/weather.module';
import { CricketIntelligenceController } from './cricket-intelligence.controller';
import { IntelligenceSchedulerService } from './intelligence-scheduler.service';
import { MatchLifecycleCollectorService } from './match-lifecycle-collector.service';
import { PlayerIntelligenceService } from './player-intelligence.service';
import { PromotionService } from './promotion.service';
import { ResearchJobsService } from './research-jobs.service';
import { RssConnectorService } from './rss-connector.service';
import { SourceRegistryService } from './source-registry.service';
import { ValidationDedupService } from './validation-dedup.service';

@Module({
  imports: [PrismaModule, AiIntelligenceModule, WeatherModule],
  controllers: [CricketIntelligenceController],
  providers: [
    SourceRegistryService,
    ValidationDedupService,
    ResearchJobsService,
    PromotionService,
    RssConnectorService,
    MatchLifecycleCollectorService,
    PlayerIntelligenceService,
    IntelligenceSchedulerService,
  ],
  exports: [
    SourceRegistryService,
    ValidationDedupService,
    ResearchJobsService,
    PromotionService,
    RssConnectorService,
    MatchLifecycleCollectorService,
    PlayerIntelligenceService,
    IntelligenceSchedulerService,
  ],
})
export class CricketIntelligenceModule {}
