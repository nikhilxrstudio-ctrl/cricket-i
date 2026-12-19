import { Controller, Get, Post } from '@nestjs/common';
import { DataSourcesService } from './data-sources.service';

@Controller('data-sources')
export class DataSourcesController {
  constructor(private readonly dataSourcesService: DataSourcesService) {}

  @Get()
  findAll() {
    return this.dataSourcesService.findAll();
  }

  @Get('status')
  getStatus() {
    return this.dataSourcesService.findAll();
  }

  @Get('live-agent')
  getLiveAgentState() {
    return this.dataSourcesService.getLiveAgentState();
  }

  @Post('live-agent/run')
  triggerLiveAgentRun() {
    return this.dataSourcesService.triggerLiveAgentRun();
  }
}
