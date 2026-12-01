CREATE TABLE "MoiSeasonDraw" (
  "seasonId" TEXT NOT NULL,
  "candidates" TEXT[] NOT NULL,
  "rosterHash" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "committedAt" TIMESTAMP(3) NOT NULL,
  "randomness" TEXT,
  "signature" TEXT,
  CONSTRAINT "MoiSeasonDraw_pkey" PRIMARY KEY ("seasonId"),
  CONSTRAINT "MoiSeasonDraw_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "MoiSeason"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TYPE "MoiSeasonAwardKind" AS ENUM ('ranked', 'draw');

CREATE TABLE "MoiSeasonAward" (
  "seasonId" TEXT NOT NULL,
  "account" TEXT NOT NULL,
  "kind" "MoiSeasonAwardKind" NOT NULL,
  "position" INTEGER NOT NULL,
  "awardedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MoiSeasonAward_pkey" PRIMARY KEY ("seasonId", "account"),
  CONSTRAINT "MoiSeasonAward_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "MoiSeason"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "MoiSeasonAward_seasonId_kind_position_key"
  ON "MoiSeasonAward"("seasonId", "kind", "position");

INSERT INTO "MoiSeasonAward" ("seasonId", "account", "kind", "position", "awardedAt")
  SELECT r."seasonId", r.account, 'ranked', r.rank, s."finalizedAt"
  FROM "MoiSeasonResult" r JOIN "MoiSeason" s ON s.id = r."seasonId"
  WHERE s."finalizedAt" IS NOT NULL AND r.rank <= 1000;
