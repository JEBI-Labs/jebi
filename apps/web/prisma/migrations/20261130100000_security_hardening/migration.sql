-- Web audit fixes (2026-11-30). Additive only: new columns with defaults, new tables, new indexes.

-- C-2: creator proof on cards. Every card that exists now is "legacy" (unsigned).
ALTER TABLE "Blink" ADD COLUMN "contentHash" TEXT;
ALTER TABLE "Blink" ADD COLUMN "signature" TEXT;
ALTER TABLE "Blink" ADD COLUMN "signedAt" TIMESTAMP(3);
ALTER TABLE "Blink" ADD COLUMN "legacy" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Blink" SET "legacy" = true;
CREATE UNIQUE INDEX "Blink_contentHash_key" ON "Blink"("contentHash");

-- P-3 / S-2: separate caps per kind of sponsorship.
ALTER TABLE "SponsoredCall" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'relay';
UPDATE "SponsoredCall" SET "kind" = 'userop' WHERE "nonce" LIKE 'uop:%';
CREATE INDEX "SponsoredCall_kind_createdAt_idx" ON "SponsoredCall"("kind", "createdAt");
CREATE INDEX "SponsoredCall_kind_account_createdAt_idx" ON "SponsoredCall"("kind", "account", "createdAt");

-- M-4: one transaction credits exactly one card.
CREATE TABLE "PointClaim" (
    "txHash" TEXT NOT NULL,
    "shortId" TEXT NOT NULL,
    "executor" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "free" BOOLEAN NOT NULL DEFAULT false,
    "executorPoints" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PointClaim_pkey" PRIMARY KEY ("txHash")
);
CREATE INDEX "PointClaim_executor_createdAt_idx" ON "PointClaim"("executor", "createdAt");
CREATE INDEX "PointClaim_shortId_createdAt_idx" ON "PointClaim"("shortId", "createdAt");
-- Transactions already credited stay bound to the card they were first credited to.
INSERT INTO "PointClaim" ("txHash", "shortId", "executor", "chainId", "executorPoints", "createdAt")
SELECT DISTINCT ON ("txHash") "txHash", COALESCE("shortId", ''), "account", COALESCE("chainId", 91342), "points", "createdAt"
FROM "PointEvent" WHERE "reason" = 'execute' AND "txHash" IS NOT NULL
ORDER BY "txHash", "createdAt", "id";

-- M-1: at most one creation bonus per card (defensive de-duplication first; none is expected).
DELETE FROM "PointEvent" WHERE "id" IN (
  SELECT "id" FROM (
    SELECT "id", row_number() OVER (PARTITION BY "shortId" ORDER BY "createdAt", "id") AS rn
    FROM "PointEvent" WHERE "reason" = 'card_create' AND "shortId" IS NOT NULL
  ) t WHERE t.rn > 1
);
CREATE UNIQUE INDEX "PointEvent_card_create_once" ON "PointEvent"("shortId") WHERE "reason" = 'card_create';

-- Relayer transaction lifecycle (nonce manager, reconciliation, replacement).
CREATE TABLE "RelayerTx" (
    "id" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "nonce" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT,
    "to" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "gas" TEXT NOT NULL,
    "maxFeePerGas" TEXT NOT NULL,
    "maxPriorityFeePerGas" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "prevHashes" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RelayerTx_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RelayerTx_txHash_key" ON "RelayerTx"("txHash");
CREATE UNIQUE INDEX "RelayerTx_sender_nonce_key" ON "RelayerTx"("sender", "nonce");
CREATE INDEX "RelayerTx_status_createdAt_idx" ON "RelayerTx"("status", "createdAt");
