-- The organizer's "for kids" mark on an event.
ALTER TABLE "events" ADD COLUMN "forKids" BOOLEAN NOT NULL DEFAULT false;
