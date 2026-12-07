-- Keyed hash of the visitor's IP on invitation-link opens, for crediting sign-ups whose code got lost on the way.
ALTER TABLE "invite_events" ADD COLUMN "ipHash" TEXT;
CREATE INDEX "invite_events_ipHash_createdAt_idx" ON "invite_events"("ipHash", "createdAt");
