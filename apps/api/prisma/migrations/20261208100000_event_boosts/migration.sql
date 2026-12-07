-- CreateTable
CREATE TABLE "event_boosts" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_boosts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_boosts_endsAt_idx" ON "event_boosts"("endsAt");

-- CreateIndex
CREATE INDEX "event_boosts_eventId_idx" ON "event_boosts"("eventId");

-- CreateIndex
CREATE INDEX "event_boosts_userId_createdAt_idx" ON "event_boosts"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "event_boosts" ADD CONSTRAINT "event_boosts_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_boosts" ADD CONSTRAINT "event_boosts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
