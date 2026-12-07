-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'FRIEND_MATCH';

-- AlterTable
ALTER TABLE "event_boosts" ADD COLUMN "bonus" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "friend_matches" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "userAId" UUID NOT NULL,
    "userBId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "friend_matches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "friend_matches_eventId_userAId_userBId_key" ON "friend_matches"("eventId", "userAId", "userBId");

-- CreateIndex
CREATE INDEX "friend_matches_userAId_idx" ON "friend_matches"("userAId");

-- CreateIndex
CREATE INDEX "friend_matches_userBId_idx" ON "friend_matches"("userBId");

-- AddForeignKey
ALTER TABLE "friend_matches" ADD CONSTRAINT "friend_matches_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "friend_matches" ADD CONSTRAINT "friend_matches_userAId_fkey" FOREIGN KEY ("userAId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "friend_matches" ADD CONSTRAINT "friend_matches_userBId_fkey" FOREIGN KEY ("userBId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
