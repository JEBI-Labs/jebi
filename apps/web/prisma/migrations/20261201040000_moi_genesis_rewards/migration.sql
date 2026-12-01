CREATE TABLE "MoiSeason" (
  "id" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "finalizedAt" TIMESTAMP(3),
  "merkleRoot" TEXT,
  "claimContract" TEXT,
  "claimDeadline" TIMESTAMP(3),
  CONSTRAINT "MoiSeason_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MoiSeasonResult" (
  "seasonId" TEXT NOT NULL,
  "account" TEXT NOT NULL,
  "rank" INTEGER NOT NULL,
  "points" BIGINT NOT NULL,
  "proof" TEXT[] NOT NULL,
  CONSTRAINT "MoiSeasonResult_pkey" PRIMARY KEY ("seasonId", "account"),
  CONSTRAINT "MoiSeasonResult_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "MoiSeason"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "MoiSeasonResult_seasonId_rank_key" ON "MoiSeasonResult"("seasonId", "rank");

INSERT INTO "MoiSeason" ("id", "startsAt") VALUES ('genesis', CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
