-- AlterTable
ALTER TABLE "match_deliveries" ADD COLUMN     "commentary" TEXT,
ADD COLUMN     "provider_delivery_id" TEXT;

-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "current_innings_number" INTEGER,
ADD COLUMN     "is_live" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "live_note" TEXT,
ADD COLUMN     "match_status" TEXT,
ADD COLUMN     "provider_updated_at" TIMESTAMP(3),
ADD COLUMN     "target_runs" INTEGER;

-- CreateTable
CREATE TABLE "live_fixture_states" (
    "id" SERIAL NOT NULL,
    "match_id" INTEGER NOT NULL,
    "source_code" TEXT NOT NULL,
    "striker_id" INTEGER,
    "non_striker_id" INTEGER,
    "active_bowler_id" INTEGER,
    "stale_after_seconds" INTEGER NOT NULL DEFAULT 120,
    "last_successful_sync_at" TIMESTAMP(3),
    "last_attempted_sync_at" TIMESTAMP(3),
    "last_error" TEXT,
    "raw_provider_payload" JSONB,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_fixture_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_entity_maps" (
    "id" SERIAL NOT NULL,
    "source_code" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "internal_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_entity_maps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "live_fixture_states_match_id_key" ON "live_fixture_states"("match_id");

-- CreateIndex
CREATE INDEX "provider_entity_maps_source_code_entity_type_idx" ON "provider_entity_maps"("source_code", "entity_type");

-- CreateIndex
CREATE UNIQUE INDEX "provider_entity_maps_source_code_entity_type_external_id_key" ON "provider_entity_maps"("source_code", "entity_type", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "match_deliveries_match_id_provider_delivery_id_key" ON "match_deliveries"("match_id", "provider_delivery_id");

-- CreateIndex
CREATE INDEX "matches_is_live_idx" ON "matches"("is_live");

-- AddForeignKey
ALTER TABLE "live_fixture_states" ADD CONSTRAINT "live_fixture_states_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

