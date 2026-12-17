import { INVITE_COOKIE, INVITE_MAX_AGE_SECONDS, deviceOf, inviteCookieDomain, isRobot, normalizeInviteCode } from "@/lib/invite-code";
import { visitorIpHeader } from "@/lib/visitor-ip";
import { ATTRIBUTION_COOKIE, ATTRIBUTION_MAX_AGE_SECONDS, attributionCookieValue, attributionFromCookieHeader, attributionQuery, hasAttribution, parseAttribution } from "@/lib/attribution";

/**
 * The landing page's "download" button points here: kiro.fineko.space/get?ref=<code>.
 * It counts the press for the person who invited this visitor, keeps the code in the cookie shared with the landing page
 * and sends the visitor to Google Play with the code inside the link (Play's "referrer" parameter), which the Android app can
 * read after installing. Without a code it simply goes to Google Play.
 *   ?to=web  -> opens the website instead (iPhone and desktop: there is no iOS app yet), the code travels as ?ref=.
 * The ad tags (utm_source, utm_medium, utm_campaign, utm_content, fbclid) travel the same way: from the address (or the shared
 * kiro_attr cookie the landing page writes) into the Play referrer, so the app can tell the sign-up which ad it came from.
 */
export const dynamic = "force-dynamic";

const API_URL = process.env.API_URL ?? "http://localhost:3100";
const PLAY_URL = process.env.PLAY_STORE_URL ?? "https://play.google.com/store/apps/details?id=space.fineko.kiro";
const SITE_URL = process.env.SITE_URL ?? "https://kiro.fineko.space";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const cookieCode = (request.headers.get("cookie") ?? "").split("; ").find((c) => c.startsWith(`${INVITE_COOKIE}=`))?.split("=")[1];
  const code = normalizeInviteCode(url.searchParams.get("ref")) ?? normalizeInviteCode(cookieCode);
  const toWeb = url.searchParams.get("to") === "web";
  const cookieHeader = request.headers.get("cookie");
  const fromAddress = parseAttribution(url.searchParams);
  const attribution = hasAttribution(fromAddress) ? fromAddress : attributionFromCookieHeader(cookieHeader);

  const robot = isRobot(request.headers.get("user-agent"));
  const target = new URL(toWeb ? SITE_URL : PLAY_URL);
  if (code) {
    // Best effort: a failed count must never stop the visitor reaching the store. Robots (link previews) are not counted.
    if (!robot) await fetch(`${API_URL}/api/v1/invites/click/${code}?kind=download&device=${deviceOf(request.headers.get("user-agent"))}`, { method: "POST", headers: visitorIpHeader(request), signal: AbortSignal.timeout(3000) }).catch(() => undefined);
    if (toWeb) target.searchParams.set("ref", code);
  }
  if (toWeb) {
    for (const [key, value] of new URLSearchParams(attributionQuery(attribution))) target.searchParams.set(key, value);
  } else if (code || hasAttribution(attribution)) {
    // What Google Play hands to the app after the first launch (Install Referrer): the invitation code and the ad tags.
    const referrer = new URLSearchParams();
    if (code) referrer.set("kiro_ref", code);
    const tags = hasAttribution(attribution) ? attribution : { utm_source: "invite", utm_medium: "referral" };
    for (const [key, value] of Object.entries(tags)) referrer.set(key, value);
    target.searchParams.set("referrer", referrer.toString());
  }

  const headers = new Headers({ Location: target.toString() });
  if ((code || hasAttribution(fromAddress)) && !robot) {
    // Behind the reverse proxy request.url is the internal address; the public host is in the forwarded headers.
    const publicHost = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0]!;
    const domain = inviteCookieDomain(publicHost);
    const where = `Path=/; SameSite=Lax${domain ? `; Domain=${domain}; Secure` : ""}`;
    if (code) headers.append("Set-Cookie", `${INVITE_COOKIE}=${code}; Max-Age=${INVITE_MAX_AGE_SECONDS}; ${where}`);
    if (hasAttribution(fromAddress)) headers.append("Set-Cookie", `${ATTRIBUTION_COOKIE}=${attributionCookieValue(fromAddress)}; Max-Age=${ATTRIBUTION_MAX_AGE_SECONDS}; ${where}`);
  }
  return new Response(null, { status: 302, headers });
}
