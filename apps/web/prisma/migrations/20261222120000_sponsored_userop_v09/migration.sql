-- EntryPoint v0.9 sponsorship (kind 'userop09' / 'userop09-new'): when the paymaster signature ends and
-- the most it can cost the deposit. Additive; older rows and the v0.8 path leave both empty.
ALTER TABLE "SponsoredCall" ADD COLUMN "validUntil" TIMESTAMP(3);
ALTER TABLE "SponsoredCall" ADD COLUMN "maxCostWei" BIGINT;
