-- Runs started from a chat app's card (lib/chat-run.ts). Two new tables, nothing existing changes.
CREATE TABLE "ChatRun" (
    "id" TEXT NOT NULL,
    "shortId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ChatRun_createdAt_idx" ON "ChatRun"("createdAt");

CREATE TABLE "ChatRunStep" (
    "runId" TEXT NOT NULL,
    "stage" INTEGER NOT NULL,
    "txHash" TEXT,
    "chainId" INTEGER NOT NULL,
    CONSTRAINT "ChatRunStep_pkey" PRIMARY KEY ("runId", "stage")
);
ALTER TABLE "ChatRunStep" ADD CONSTRAINT "ChatRunStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ChatRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
