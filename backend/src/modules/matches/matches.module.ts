import { Module } from '@nestjs/common';
import { BallByBallController } from './ball-by-ball.controller';
import { BallByBallService } from './ball-by-ball.service';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';
import { UpcomingFixturesService } from './upcoming-fixtures.service';

@Module({
  controllers: [MatchesController, BallByBallController],
  providers: [MatchesService, UpcomingFixturesService, BallByBallService],
  exports: [MatchesService, UpcomingFixturesService, BallByBallService],
})
export class MatchesModule {}
