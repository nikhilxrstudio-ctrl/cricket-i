import { Module } from '@nestjs/common';
import { BowlingController } from './bowling.controller';
import { BowlingService } from './bowling.service';

@Module({
  controllers: [BowlingController],
  providers: [BowlingService],
  exports: [BowlingService],
})
export class BowlingModule {}
