import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { T20Category, T20Service, T20Tab } from './t20.service';

@Controller('t20')
export class T20Controller {
  constructor(private readonly t20Service: T20Service) {}

  @Get('summary')
  getSummary() {
    return this.t20Service.getSummary();
  }

  @Get('matches')
  getMatches(
    @Query('tab') tab?: T20Tab,
    @Query('category') category?: T20Category,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.t20Service.getMatches({
      tab,
      category,
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 18,
    });
  }

  @Get('matches/:id/center')
  getMatchCenter(@Param('id', ParseIntPipe) id: number) {
    return this.t20Service.getMatchCenter(id);
  }

  @Get('matches/:id/predict')
  predictMatch(
    @Param('id', ParseIntPipe) id: number,
    @Query('inningsNumber') inningsNumber?: string,
    @Query('overNumber') overNumber?: string,
  ) {
    return this.t20Service.predictMatch(
      id,
      inningsNumber !== undefined && inningsNumber !== '' ? Number(inningsNumber) : undefined,
      overNumber !== undefined && overNumber !== '' ? Number(overNumber) : undefined,
    );
  }
}
