import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { DataExtractionService } from './data-extraction.service';

@Controller('extraction')
export class DataExtractionController {
  constructor(private readonly extractionService: DataExtractionService) {}

  @Get('sources')
  listSources() {
    return this.extractionService.listSources();
  }

  @Post('sources/:code/sync')
  syncSource(@Param('code') code: string) {
    return this.extractionService.syncSource(code);
  }

  @Post('sources/:code/toggle')
  toggleSource(@Param('code') code: string, @Body() body: { enabled: boolean }) {
    return this.extractionService.toggleSource(code, Boolean(body?.enabled));
  }
}
