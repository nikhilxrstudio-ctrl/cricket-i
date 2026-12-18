import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { LiveMatchesModule } from '../live-matches/live-matches.module';
import { DataExtractionController } from './data-extraction.controller';
import { DataExtractionService } from './data-extraction.service';
import { TheSportsDbExtractor } from './extractors/thesportsdb.extractor';
import { TigzigExtractor } from './extractors/tigzig.extractor';

@Module({
  imports: [PrismaModule, LiveMatchesModule],
  controllers: [DataExtractionController],
  providers: [DataExtractionService, TheSportsDbExtractor, TigzigExtractor],
  exports: [DataExtractionService],
})
export class DataExtractionModule {}
