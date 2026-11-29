-- CreateTable
CREATE TABLE "SponsoredCall" (
    "id" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "shortId" TEXT NOT NULL,
    "stage" INTEGER NOT NULL,
    "target" TEXT NOT NULL,
    "txHash" TEXT,
    "userOpHash" TEXT,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SponsoredCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SponsoredCall_txHash_key" ON "SponsoredCall"("txHash");

-- CreateIndex
CREATE UNIQUE INDEX "SponsoredCall_userOpHash_key" ON "SponsoredCall"("userOpHash");

-- CreateIndex
CREATE UNIQUE INDEX "SponsoredCall_account_nonce_key" ON "SponsoredCall"("account", "nonce");

-- CreateIndex
CREATE INDEX "SponsoredCall_account_createdAt_idx" ON "SponsoredCall"("account", "createdAt");

-- CreateIndex
CREATE INDEX "SponsoredCall_createdAt_idx" ON "SponsoredCall"("createdAt");
