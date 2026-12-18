-- AlterTable
ALTER TABLE "match_lineups" ADD COLUMN     "is_captain" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_squad_only" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_wicketkeeper" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "lineup_status" TEXT,
ADD COLUMN     "referee" TEXT,
ADD COLUMN     "round" TEXT,
ADD COLUMN     "start_datetime" TIMESTAMP(3),
ADD COLUMN     "umpires" TEXT;

-- AlterTable
ALTER TABLE "players" ADD COLUMN     "date_of_birth" DATE,
ADD COLUMN     "image_source" TEXT,
ADD COLUMN     "image_url" TEXT,
ADD COLUMN     "role" TEXT;

-- AlterTable
ALTER TABLE "teams" ADD COLUMN     "image_source" TEXT,
ADD COLUMN     "logo_url" TEXT;

