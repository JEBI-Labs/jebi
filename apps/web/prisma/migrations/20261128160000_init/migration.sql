-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Blink" (
    "id" TEXT NOT NULL,
    "shortId" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "creator" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "params" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Blink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PointEvent" (
    "id" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "txHash" TEXT,
    "shortId" TEXT,
    "stage" INTEGER,
    "chainId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PointEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Blink_shortId_key" ON "Blink"("shortId");

-- CreateIndex
CREATE INDEX "Blink_createdAt_idx" ON "Blink"("createdAt");

-- CreateIndex
CREATE INDEX "Blink_creator_idx" ON "Blink"("creator");

-- CreateIndex
CREATE INDEX "PointEvent_account_createdAt_idx" ON "PointEvent"("account", "createdAt");

-- CreateIndex
CREATE INDEX "PointEvent_shortId_reason_idx" ON "PointEvent"("shortId", "reason");

-- CreateIndex
CREATE UNIQUE INDEX "PointEvent_txHash_account_reason_key" ON "PointEvent"("txHash", "account", "reason");

