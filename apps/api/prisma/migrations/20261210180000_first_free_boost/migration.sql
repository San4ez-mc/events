-- The first lift to the TOP is free for an organizer without a plan.
ALTER TABLE "event_boosts" ADD COLUMN "firstFree" BOOLEAN NOT NULL DEFAULT false;
