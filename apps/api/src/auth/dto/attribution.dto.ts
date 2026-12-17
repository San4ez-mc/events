import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

/**
 * Where a sign-up came from: the UTM tags of the link (ads, posts, invitations), the ad click id and the platform.
 * The clients keep it from the first visit / install until the person signs up and send it once, with the sign-up.
 */
export class AttributionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmSource?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmMedium?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmCampaign?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmContent?: string;
  @ApiPropertyOptional({ description: "Ad click id (fbclid)" }) @IsOptional() @IsString() @MaxLength(500) clickId?: string;
  @ApiPropertyOptional({ enum: ["web", "android"] }) @IsOptional() @IsIn(["web", "android"]) platform?: "web" | "android";
}

const FIELD_MAX = 120;
/** Trims, drops control characters and cuts to a sane length; an empty value becomes null. */
function clean(value: string | undefined, lower = false): string | null {
  // eslint-disable-next-line no-control-regex
  const text = (value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, FIELD_MAX);
  if (!text) return null;
  return lower ? text.toLowerCase() : text;
}

/** The user columns for an attribution (all null when the person came without any tags). Source and medium are lower-cased so the groups match. */
export function attributionColumns(a: AttributionDto | undefined): {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  adClickId: string | null;
  signupPlatform: string | null;
} {
  return {
    utmSource: clean(a?.utmSource, true),
    utmMedium: clean(a?.utmMedium, true),
    utmCampaign: clean(a?.utmCampaign),
    utmContent: clean(a?.utmContent),
    adClickId: a?.clickId ? (clean(a.clickId) ? a.clickId.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 300) : null) : null,
    signupPlatform: a?.platform ?? null,
  };
}
