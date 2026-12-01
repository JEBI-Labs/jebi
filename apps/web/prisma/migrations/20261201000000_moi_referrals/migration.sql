CREATE TABLE "ReferralCode" (
  "account" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReferralCode_pkey" PRIMARY KEY ("account")
);

CREATE TABLE "Referral" (
  "invitee" TEXT NOT NULL,
  "inviter" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "qualifiedAt" TIMESTAMP(3),
  "qualifyingTxHash" TEXT,
  "inviterPoints" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "Referral_pkey" PRIMARY KEY ("invitee"),
  CONSTRAINT "Referral_distinct_wallets" CHECK ("invitee" <> "inviter"),
  CONSTRAINT "Referral_inviter_fkey" FOREIGN KEY ("inviter") REFERENCES "ReferralCode"("account") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ReferralCode_code_key" ON "ReferralCode"("code");
CREATE UNIQUE INDEX "Referral_qualifyingTxHash_key" ON "Referral"("qualifyingTxHash");
CREATE INDEX "Referral_inviter_qualifiedAt_idx" ON "Referral"("inviter", "qualifiedAt");
