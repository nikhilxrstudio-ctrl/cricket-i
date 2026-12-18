-- CreateTable
CREATE TABLE "data_sources" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "license_name" TEXT NOT NULL,
    "commercial_allowed" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "coverage_notes" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "competitions" (
    "id" SERIAL NOT NULL,
    "source_id" INTEGER NOT NULL,
    "external_id" TEXT,
    "name" TEXT NOT NULL,
    "short_name" TEXT,
    "country" TEXT,
    "format" TEXT,
    "gender" TEXT NOT NULL DEFAULT 'male',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasons" (
    "id" SERIAL NOT NULL,
    "competition_id" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" SERIAL NOT NULL,
    "source_id" INTEGER NOT NULL,
    "external_id" TEXT,
    "name" TEXT NOT NULL,
    "short_name" TEXT,
    "country" TEXT,
    "gender" TEXT NOT NULL DEFAULT 'male',
    "team_type" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "players" (
    "id" SERIAL NOT NULL,
    "source_id" INTEGER NOT NULL,
    "external_id" TEXT,
    "cricsheet_registry_id" TEXT,
    "name" TEXT NOT NULL,
    "full_name" TEXT,
    "country" TEXT,
    "batting_style" TEXT,
    "bowling_style" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_team_history" (
    "id" SERIAL NOT NULL,
    "player_id" INTEGER NOT NULL,
    "team_id" INTEGER NOT NULL,
    "competition_id" INTEGER,
    "season_id" INTEGER,
    "first_seen_date" DATE,
    "last_seen_date" DATE,

    CONSTRAINT "player_team_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venues" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT,
    "country" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "timezone" TEXT,
    "coordinate_source" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "venues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matches" (
    "id" SERIAL NOT NULL,
    "source_id" INTEGER NOT NULL,
    "external_match_id" TEXT NOT NULL,
    "competition_id" INTEGER,
    "season_id" INTEGER,
    "venue_id" INTEGER,
    "format" TEXT NOT NULL,
    "match_type" TEXT NOT NULL,
    "gender" TEXT NOT NULL DEFAULT 'male',
    "match_date" DATE NOT NULL,
    "end_date" DATE,
    "overs_limit" INTEGER,
    "balls_per_over" INTEGER NOT NULL DEFAULT 6,
    "team1_id" INTEGER NOT NULL,
    "team2_id" INTEGER NOT NULL,
    "toss_winner_id" INTEGER,
    "toss_decision" TEXT,
    "winner_id" INTEGER,
    "result_type" TEXT,
    "win_margin_runs" INTEGER,
    "win_margin_wickets" INTEGER,
    "player_of_match" TEXT,
    "raw_archive_path" TEXT,
    "source_url" TEXT,
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "match_innings" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "innings_number" INTEGER NOT NULL,
    "batting_team_id" INTEGER NOT NULL,
    "bowling_team_id" INTEGER NOT NULL,
    "total_runs" INTEGER NOT NULL DEFAULT 0,
    "total_wickets" INTEGER NOT NULL DEFAULT 0,
    "overs_bowled" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "legal_balls" INTEGER NOT NULL DEFAULT 0,
    "extras_total" INTEGER NOT NULL DEFAULT 0,
    "is_super_over" BOOLEAN NOT NULL DEFAULT false,
    "declared" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "match_innings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "match_deliveries" (
    "id" BIGSERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "innings_id" INTEGER NOT NULL,
    "innings_number" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "delivery_number" INTEGER NOT NULL,
    "legal_ball_number" INTEGER,
    "is_legal_delivery" BOOLEAN NOT NULL DEFAULT true,
    "batter_id" INTEGER NOT NULL,
    "non_striker_id" INTEGER,
    "bowler_id" INTEGER NOT NULL,
    "runs_batter" INTEGER NOT NULL DEFAULT 0,
    "runs_extras" INTEGER NOT NULL DEFAULT 0,
    "runs_total" INTEGER NOT NULL DEFAULT 0,
    "wide_runs" INTEGER NOT NULL DEFAULT 0,
    "noball_runs" INTEGER NOT NULL DEFAULT 0,
    "bye_runs" INTEGER NOT NULL DEFAULT 0,
    "legbye_runs" INTEGER NOT NULL DEFAULT 0,
    "penalty_runs" INTEGER NOT NULL DEFAULT 0,
    "is_wicket" BOOLEAN NOT NULL DEFAULT false,
    "wicket_kind" TEXT,
    "player_out_id" INTEGER,
    "fielder_name" TEXT,

    CONSTRAINT "match_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batting_scorecards" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "innings_id" INTEGER NOT NULL,
    "player_id" INTEGER NOT NULL,
    "batting_position" INTEGER NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "balls_faced" INTEGER NOT NULL DEFAULT 0,
    "fours" INTEGER NOT NULL DEFAULT 0,
    "sixes" INTEGER NOT NULL DEFAULT 0,
    "strike_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "is_out" BOOLEAN NOT NULL DEFAULT false,
    "dismissal_kind" TEXT,
    "bowler_id" INTEGER,
    "fielder_name" TEXT,

    CONSTRAINT "batting_scorecards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bowling_scorecards" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "innings_id" INTEGER NOT NULL,
    "player_id" INTEGER NOT NULL,
    "overs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "legal_balls" INTEGER NOT NULL DEFAULT 0,
    "maidens" INTEGER NOT NULL DEFAULT 0,
    "runs_conceded" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "economy" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "wides" INTEGER NOT NULL DEFAULT 0,
    "noballs" INTEGER NOT NULL DEFAULT 0,
    "dot_balls" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "bowling_scorecards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "match_lineups" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "team_id" INTEGER NOT NULL,
    "player_id" INTEGER NOT NULL,
    "playing_xi_order" INTEGER,

    CONSTRAINT "match_lineups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "match_weather" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "venue_id" INTEGER,
    "weather_date" DATE NOT NULL,
    "source_name" TEXT NOT NULL DEFAULT 'open-meteo',
    "is_external_observation" BOOLEAN NOT NULL DEFAULT true,
    "temperature_c" DOUBLE PRECISION,
    "relative_humidity_pct" DOUBLE PRECISION,
    "precipitation_mm" DOUBLE PRECISION,
    "rain_mm" DOUBLE PRECISION,
    "wind_speed_kmh" DOUBLE PRECISION,
    "wind_direction_deg" DOUBLE PRECISION,
    "retrieved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_weather_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_match_statistics" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "player_id" INTEGER NOT NULL,
    "team_id" INTEGER NOT NULL,
    "runs_scored" INTEGER NOT NULL DEFAULT 0,
    "balls_faced" INTEGER NOT NULL DEFAULT 0,
    "fours" INTEGER NOT NULL DEFAULT 0,
    "sixes" INTEGER NOT NULL DEFAULT 0,
    "wickets_taken" INTEGER NOT NULL DEFAULT 0,
    "runs_conceded" INTEGER NOT NULL DEFAULT 0,
    "balls_bowled" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "player_match_statistics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_match_statistics" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "team_id" INTEGER NOT NULL,
    "total_runs" INTEGER NOT NULL DEFAULT 0,
    "total_wickets" INTEGER NOT NULL DEFAULT 0,
    "extras_conceded" INTEGER NOT NULL DEFAULT 0,
    "run_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "is_winner" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "team_match_statistics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_import_jobs" (
    "id" SERIAL NOT NULL,
    "source_id" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "days_back" INTEGER NOT NULL,
    "matches_discovered" INTEGER NOT NULL DEFAULT 0,
    "matches_in_range" INTEGER NOT NULL DEFAULT 0,
    "matches_imported" INTEGER NOT NULL DEFAULT 0,
    "duplicates_skipped" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "deliveries_imported" INTEGER NOT NULL DEFAULT 0,
    "report_path" TEXT,
    "error_summary" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "data_import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_quality_logs" (
    "id" SERIAL NOT NULL,
    "job_id" INTEGER NOT NULL,
    "match_id" INTEGER,
    "severity" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_quality_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "data_sources_code_key" ON "data_sources"("code");

-- CreateIndex
CREATE INDEX "competitions_name_idx" ON "competitions"("name");

-- CreateIndex
CREATE UNIQUE INDEX "competitions_source_id_name_gender_key" ON "competitions"("source_id", "name", "gender");

-- CreateIndex
CREATE UNIQUE INDEX "seasons_competition_id_label_key" ON "seasons"("competition_id", "label");

-- CreateIndex
CREATE INDEX "teams_name_idx" ON "teams"("name");

-- CreateIndex
CREATE UNIQUE INDEX "teams_name_gender_key" ON "teams"("name", "gender");

-- CreateIndex
CREATE UNIQUE INDEX "players_cricsheet_registry_id_key" ON "players"("cricsheet_registry_id");

-- CreateIndex
CREATE INDEX "players_name_idx" ON "players"("name");

-- CreateIndex
CREATE INDEX "players_cricsheet_registry_id_idx" ON "players"("cricsheet_registry_id");

-- CreateIndex
CREATE INDEX "player_team_history_player_id_idx" ON "player_team_history"("player_id");

-- CreateIndex
CREATE INDEX "player_team_history_team_id_idx" ON "player_team_history"("team_id");

-- CreateIndex
CREATE UNIQUE INDEX "player_team_history_player_id_team_id_competition_id_season_key" ON "player_team_history"("player_id", "team_id", "competition_id", "season_id");

-- CreateIndex
CREATE INDEX "venues_name_idx" ON "venues"("name");

-- CreateIndex
CREATE UNIQUE INDEX "venues_name_city_key" ON "venues"("name", "city");

-- CreateIndex
CREATE INDEX "matches_match_date_idx" ON "matches"("match_date");

-- CreateIndex
CREATE INDEX "matches_format_idx" ON "matches"("format");

-- CreateIndex
CREATE INDEX "matches_competition_id_idx" ON "matches"("competition_id");

-- CreateIndex
CREATE INDEX "matches_venue_id_idx" ON "matches"("venue_id");

-- CreateIndex
CREATE UNIQUE INDEX "matches_source_id_external_match_id_key" ON "matches"("source_id", "external_match_id");

-- CreateIndex
CREATE INDEX "match_innings_match_id_idx" ON "match_innings"("match_id");

-- CreateIndex
CREATE UNIQUE INDEX "match_innings_match_id_innings_number_key" ON "match_innings"("match_id", "innings_number");

-- CreateIndex
CREATE INDEX "match_deliveries_match_id_innings_number_over_number_idx" ON "match_deliveries"("match_id", "innings_number", "over_number");

-- CreateIndex
CREATE INDEX "match_deliveries_batter_id_bowler_id_idx" ON "match_deliveries"("batter_id", "bowler_id");

-- CreateIndex
CREATE INDEX "match_deliveries_bowler_id_idx" ON "match_deliveries"("bowler_id");

-- CreateIndex
CREATE INDEX "match_deliveries_batter_id_idx" ON "match_deliveries"("batter_id");

-- CreateIndex
CREATE UNIQUE INDEX "match_deliveries_match_id_innings_number_over_number_delive_key" ON "match_deliveries"("match_id", "innings_number", "over_number", "delivery_number");

-- CreateIndex
CREATE INDEX "batting_scorecards_player_id_idx" ON "batting_scorecards"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "batting_scorecards_innings_id_player_id_key" ON "batting_scorecards"("innings_id", "player_id");

-- CreateIndex
CREATE INDEX "bowling_scorecards_player_id_idx" ON "bowling_scorecards"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "bowling_scorecards_innings_id_player_id_key" ON "bowling_scorecards"("innings_id", "player_id");

-- CreateIndex
CREATE INDEX "match_lineups_player_id_idx" ON "match_lineups"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "match_lineups_match_id_team_id_player_id_key" ON "match_lineups"("match_id", "team_id", "player_id");

-- CreateIndex
CREATE UNIQUE INDEX "match_weather_match_id_key" ON "match_weather"("match_id");

-- CreateIndex
CREATE INDEX "match_weather_venue_id_weather_date_idx" ON "match_weather"("venue_id", "weather_date");

-- CreateIndex
CREATE INDEX "player_match_statistics_player_id_idx" ON "player_match_statistics"("player_id");

-- CreateIndex
CREATE UNIQUE INDEX "player_match_statistics_match_id_player_id_key" ON "player_match_statistics"("match_id", "player_id");

-- CreateIndex
CREATE INDEX "team_match_statistics_team_id_idx" ON "team_match_statistics"("team_id");

-- CreateIndex
CREATE UNIQUE INDEX "team_match_statistics_match_id_team_id_key" ON "team_match_statistics"("match_id", "team_id");

-- CreateIndex
CREATE INDEX "data_quality_logs_job_id_idx" ON "data_quality_logs"("job_id");

-- AddForeignKey
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_competition_id_fkey" FOREIGN KEY ("competition_id") REFERENCES "competitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_team_history" ADD CONSTRAINT "player_team_history_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_team_history" ADD CONSTRAINT "player_team_history_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_team_history" ADD CONSTRAINT "player_team_history_competition_id_fkey" FOREIGN KEY ("competition_id") REFERENCES "competitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_team_history" ADD CONSTRAINT "player_team_history_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_competition_id_fkey" FOREIGN KEY ("competition_id") REFERENCES "competitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_team1_id_fkey" FOREIGN KEY ("team1_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_team2_id_fkey" FOREIGN KEY ("team2_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_toss_winner_id_fkey" FOREIGN KEY ("toss_winner_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_winner_id_fkey" FOREIGN KEY ("winner_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_innings" ADD CONSTRAINT "match_innings_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_innings" ADD CONSTRAINT "match_innings_batting_team_id_fkey" FOREIGN KEY ("batting_team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_innings" ADD CONSTRAINT "match_innings_bowling_team_id_fkey" FOREIGN KEY ("bowling_team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_deliveries" ADD CONSTRAINT "match_deliveries_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_deliveries" ADD CONSTRAINT "match_deliveries_innings_id_fkey" FOREIGN KEY ("innings_id") REFERENCES "match_innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_deliveries" ADD CONSTRAINT "match_deliveries_batter_id_fkey" FOREIGN KEY ("batter_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_deliveries" ADD CONSTRAINT "match_deliveries_non_striker_id_fkey" FOREIGN KEY ("non_striker_id") REFERENCES "players"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_deliveries" ADD CONSTRAINT "match_deliveries_bowler_id_fkey" FOREIGN KEY ("bowler_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_deliveries" ADD CONSTRAINT "match_deliveries_player_out_id_fkey" FOREIGN KEY ("player_out_id") REFERENCES "players"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batting_scorecards" ADD CONSTRAINT "batting_scorecards_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batting_scorecards" ADD CONSTRAINT "batting_scorecards_innings_id_fkey" FOREIGN KEY ("innings_id") REFERENCES "match_innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batting_scorecards" ADD CONSTRAINT "batting_scorecards_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batting_scorecards" ADD CONSTRAINT "batting_scorecards_bowler_id_fkey" FOREIGN KEY ("bowler_id") REFERENCES "players"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bowling_scorecards" ADD CONSTRAINT "bowling_scorecards_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bowling_scorecards" ADD CONSTRAINT "bowling_scorecards_innings_id_fkey" FOREIGN KEY ("innings_id") REFERENCES "match_innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bowling_scorecards" ADD CONSTRAINT "bowling_scorecards_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_lineups" ADD CONSTRAINT "match_lineups_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_lineups" ADD CONSTRAINT "match_lineups_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_lineups" ADD CONSTRAINT "match_lineups_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_weather" ADD CONSTRAINT "match_weather_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_weather" ADD CONSTRAINT "match_weather_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_match_statistics" ADD CONSTRAINT "player_match_statistics_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_match_statistics" ADD CONSTRAINT "player_match_statistics_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_match_statistics" ADD CONSTRAINT "player_match_statistics_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_match_statistics" ADD CONSTRAINT "team_match_statistics_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_match_statistics" ADD CONSTRAINT "team_match_statistics_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_import_jobs" ADD CONSTRAINT "data_import_jobs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_quality_logs" ADD CONSTRAINT "data_quality_logs_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "data_import_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_quality_logs" ADD CONSTRAINT "data_quality_logs_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
