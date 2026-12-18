import { Module } from '@nestjs/common';
import { LiveMatchesModule } from '../live-matches/live-matches.module';
import { OpenCricketAdapter } from './adapters/opencricket.adapter';
import { TigzigAdapter } from './adapters/tigzig.adapter';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';

@Module({
  imports: [LiveMatchesModule],
  controllers: [ProvidersController],
  providers: [ProvidersService, TigzigAdapter, OpenCricketAdapter],
  exports: [ProvidersService, TigzigAdapter, OpenCricketAdapter],
})
export class ProvidersModule {}
