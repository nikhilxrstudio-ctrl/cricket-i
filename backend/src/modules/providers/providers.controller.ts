import { Controller, Get } from '@nestjs/common';
import { TigzigAdapter } from './adapters/tigzig.adapter';
import { ProvidersService } from './providers.service';

@Controller('providers')
export class ProvidersController {
  constructor(
    private readonly providersService: ProvidersService,
    private readonly tigzig: TigzigAdapter,
  ) {}

  @Get('capabilities')
  getCapabilities() {
    return this.providersService.getCapabilitiesSummary();
  }

  @Get('tigzig/manifest')
  checkTigzigManifest() {
    return this.tigzig.checkManifest();
  }
}
