import { Module } from '@nestjs/common';
import { BattingController } from './batting.controller';
import { BattingService } from './batting.service';

@Module({
  controllers: [BattingController],
  providers: [BattingService],
  exports: [BattingService],
})
export class BattingModule {}
