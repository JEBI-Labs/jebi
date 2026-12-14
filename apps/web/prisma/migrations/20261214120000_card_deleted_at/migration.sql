-- Creator-deleted cards (DELETE /api/blinks/{shortId}): a soft delete, the row stays.
ALTER TABLE "Blink" ADD COLUMN "deletedAt" TIMESTAMP(3);
