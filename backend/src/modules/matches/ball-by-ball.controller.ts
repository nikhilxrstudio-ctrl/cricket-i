import { BadRequestException, Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { BallByBallService } from './ball-by-ball.service';
import { QueryDeliveriesDto } from './dto/query-ball-by-ball.dto';

@Controller()
export class BallByBallController {
  constructor(private readonly ballByBallService: BallByBallService) {}

  @Get('matches/:matchId/innings/:inningsId/deliveries')
  getDeliveries(
    @Param('matchId', ParseIntPipe) matchId: number,
    @Param('inningsId', ParseIntPipe) inningsId: number,
    @Query() query: QueryDeliveriesDto,
  ) {
    return this.ballByBallService.getDeliveries(matchId, inningsId, query);
  }

  @Get('matches/:matchId/innings/:inningsId/deliveries/:deliveryId')
  getSingleDelivery(
    @Param('matchId', ParseIntPipe) matchId: number,
    @Param('inningsId', ParseIntPipe) inningsId: number,
    @Param('deliveryId') deliveryId: string,
  ) {
    return this.ballByBallService.getSingleDelivery(matchId, inningsId, deliveryId);
  }

  @Get('matches/:matchId/innings/:inningsId/overs/:overNumber/deliveries')
  getOverDeliveries(
    @Param('matchId', ParseIntPipe) matchId: number,
    @Param('inningsId', ParseIntPipe) inningsId: number,
    @Param('overNumber', ParseIntPipe) overNumber: number,
  ) {
    return this.ballByBallService.getOverDeliveries(matchId, inningsId, overNumber);
  }

  @Get('analytics/ball-by-ball/summary')
  getInningsSummary(@Query('matchId') matchId: string, @Query('inningsId') inningsId: string) {
    if (!matchId || !inningsId) throw new BadRequestException('matchId and inningsId are required');
    return this.ballByBallService.getInningsSummary(Number(matchId), Number(inningsId));
  }

  @Get('analytics/ball-by-ball/filters')
  getFilterOptions(@Query('matchId') matchId: string, @Query('inningsId') inningsId: string) {
    if (!matchId || !inningsId) throw new BadRequestException('matchId and inningsId are required');
    return this.ballByBallService.getFilterOptions(Number(matchId), Number(inningsId));
  }
}
