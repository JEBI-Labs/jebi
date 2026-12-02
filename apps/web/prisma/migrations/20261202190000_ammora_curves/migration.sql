CREATE TABLE "AmmoraCurve" (
  "curve" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "createdBlock" INTEGER NOT NULL,
  "status" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AmmoraCurve_pkey" PRIMARY KEY ("curve")
);

CREATE TABLE "KvState" (
  "key" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "KvState_pkey" PRIMARY KEY ("key")
);
