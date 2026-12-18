import { Controller, Get } from '@nestjs/common';
import { IngestionService } from './ingestion.service';

@Controller('data-import')
export class IngestionController {
  constructor(private readonly ingestionService: IngestionService) {}

  @Get('status')
  getStatus() {
    return this.ingestionService.getStatus();
  }
}
