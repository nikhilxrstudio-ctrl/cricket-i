import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ScorerGuard } from './scorer.guard';
import { ScoringController } from './scoring.controller';
import { ScoringService } from './scoring.service';

@Module({
  imports: [PrismaModule],
  controllers: [ScoringController],
  providers: [ScoringService, ScorerGuard],
  exports: [ScoringService],
})
export class ScoringModule {}
