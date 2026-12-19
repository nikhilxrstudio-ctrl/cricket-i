import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { LiveMatchesModule } from '../live-matches/live-matches.module';
import { AiIntelligenceModule } from '../ai-intelligence/ai-intelligence.module';
import { PredictionsModule } from '../predictions/predictions.module';
import { T20Controller } from './t20.controller';
import { T20Service } from './t20.service';

@Module({
  imports: [PrismaModule, LiveMatchesModule, AiIntelligenceModule, PredictionsModule],
  controllers: [T20Controller],
  providers: [T20Service],
  exports: [T20Service],
})
export class T20Module {}
