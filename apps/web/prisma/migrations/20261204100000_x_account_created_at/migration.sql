-- When the linked X account itself was created, so points can wait until it is old enough.
ALTER TABLE "WalletXIdentity" ADD COLUMN "xCreatedAt" TIMESTAMP(3);

-- Existing links: an X id is a snowflake whose bits above the low 22 are milliseconds since the X
-- epoch (1288834974657). Ids shorter than 16 digits predate snowflake user ids and stay NULL.
UPDATE "WalletXIdentity"
SET "xCreatedAt" = to_timestamp((trunc("xUserId"::numeric / 4194304) + 1288834974657) / 1000.0) AT TIME ZONE 'UTC'
WHERE "xUserId" ~ '^[1-9][0-9]{15,31}$';
