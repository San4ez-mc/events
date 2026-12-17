-- Where a sign-up came from (UTM tags of the link, ad click id, platform).
ALTER TABLE "users" ADD COLUMN "utmSource" TEXT,
ADD COLUMN "utmMedium" TEXT,
ADD COLUMN "utmCampaign" TEXT,
ADD COLUMN "utmContent" TEXT,
ADD COLUMN "adClickId" TEXT,
ADD COLUMN "signupPlatform" TEXT;
