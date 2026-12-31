-- KProof requests, each for one wallet (lib/kproof.ts). One new table, nothing existing changes.
CREATE TABLE "ProofRequest" (
    "id" TEXT NOT NULL,
    "relayId" TEXT NOT NULL,
    "gate" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProofRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProofRequest_relayId_key" ON "ProofRequest"("relayId");
CREATE INDEX "ProofRequest_createdAt_idx" ON "ProofRequest"("createdAt");
