-- The free-step cap counts free steps one by one, so a batch that mixes a paid step with free
-- ones records the points its free steps earned. Earlier claims were all free or all paid.
ALTER TABLE "PointClaim" ADD COLUMN "freePoints" INTEGER NOT NULL DEFAULT 0;
UPDATE "PointClaim" SET "freePoints" = "executorPoints" WHERE "free" = true;
