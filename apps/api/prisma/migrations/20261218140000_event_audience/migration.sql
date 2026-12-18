-- Events meant only for women or only for men.
ALTER TABLE "events" ADD COLUMN "womenOnly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "menOnly" BOOLEAN NOT NULL DEFAULT false;
