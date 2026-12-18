-- First launch of the app on a device, with the Google Play install tags (utm_*), for installs per ad.
CREATE TABLE "app_installs" (
    "id" UUID NOT NULL,
    "installId" TEXT NOT NULL,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmContent" TEXT,
    "adClickId" TEXT,
    "platform" TEXT,
    "appVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_installs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "app_installs_installId_key" ON "app_installs"("installId");
CREATE INDEX "app_installs_createdAt_idx" ON "app_installs"("createdAt");
