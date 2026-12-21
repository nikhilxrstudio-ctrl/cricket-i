import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AiIntelligenceModule } from './modules/ai-intelligence/ai-intelligence.module';
import { AuthModule } from './modules/auth/auth.module';
import { BattingModule } from './modules/batting/batting.module';
import { BowlingModule } from './modules/bowling/bowling.module';
import { T20Module } from './modules/t20/t20.module';
import { ScoringModule } from './modules/scoring/scoring.module';
import { DataExtractionModule } from './modules/data-extraction/data-extraction.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { DataSourcesModule } from './modules/data-sources/data-sources.module';
import { IngestionModule } from './modules/ingestion/ingestion.module';
import { LiveMatchesModule } from './modules/live-matches/live-matches.module';
import { MatchesModule } from './modules/matches/matches.module';
import { PlayersModule } from './modules/players/players.module';
import { PredictionsModule } from './modules/predictions/predictions.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { TeamsModule } from './modules/teams/teams.module';
import { VenuesModule } from './modules/venues/venues.module';
import { WeatherModule } from './modules/weather/weather.module';
import { CricketIntelligenceModule } from './modules/cricket-intelligence/cricket-intelligence.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    MatchesModule,
    PlayersModule,
    BowlingModule,
    BattingModule,
    TeamsModule,
    VenuesModule,
    WeatherModule,
    PredictionsModule,
    AnalyticsModule,
    DataSourcesModule,
    IngestionModule,
    LiveMatchesModule,
    ProvidersModule,
    AiIntelligenceModule,
    CricketIntelligenceModule,
    T20Module,
    ScoringModule,
    DataExtractionModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
