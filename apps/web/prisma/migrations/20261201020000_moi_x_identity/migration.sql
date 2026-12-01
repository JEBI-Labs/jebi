CREATE TABLE "WalletXIdentity" (
  "account" TEXT NOT NULL,
  "xUserId" TEXT NOT NULL,
  "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WalletXIdentity_pkey" PRIMARY KEY ("account")
);

CREATE TABLE "XLinkFlow" (
  "key" TEXT NOT NULL,
  "account" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "invite" TEXT,
  "state" TEXT,
  "codeVerifier" TEXT,
  CONSTRAINT "XLinkFlow_pkey" PRIMARY KEY ("key")
);

CREATE UNIQUE INDEX "WalletXIdentity_xUserId_key" ON "WalletXIdentity"("xUserId");
CREATE INDEX "XLinkFlow_expiresAt_idx" ON "XLinkFlow"("expiresAt");
