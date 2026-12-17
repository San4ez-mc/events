/**
 * Where a visitor came from: the UTM tags of the link they opened (ads, posts, invitations) and the ad click id.
 * Kept for 30 days in a cookie shared by the whole *.fineko.space (the landing page writes the same cookie), mirrored in
 * localStorage, and sent once with the sign-up so the admin analytics can group sign-ups by source and campaign.
 * The cookie value is a URL-encoded query string, e.g. `utm_source%3Dfacebook%26utm_campaign%3Dtest1`.
 */
export const ATTRIBUTION_COOKIE = "kiro_attr";
export const ATTRIBUTION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "fbclid"] as const;
const VALUE_MAX = 100;

export type Attribution = Partial<Record<(typeof KEYS)[number], string>>;

/** The tags found in a query string (or search params); empty when the link had none. */
export function parseAttribution(query: string | URLSearchParams | null | undefined): Attribution {
  const params = typeof query === "string" ? new URLSearchParams(query) : (query ?? new URLSearchParams());
  const result: Attribution = {};
  for (const key of KEYS) {
    // eslint-disable-next-line no-control-regex
    const value = (params.get(key) ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, VALUE_MAX);
    if (value) result[key] = value;
  }
  return result;
}

export const hasAttribution = (a: Attribution): boolean => Object.keys(a).length > 0;

/** `utm_source=a&utm_campaign=b` */
export function attributionQuery(a: Attribution): string {
  const params = new URLSearchParams();
  for (const key of KEYS) if (a[key]) params.set(key, a[key]!);
  return params.toString();
}

/** The Set-Cookie value the server routes (`/get`, `/r/<code>`) write. */
export function attributionCookieValue(a: Attribution): string {
  return encodeURIComponent(attributionQuery(a));
}

function parseCookieValue(raw: string | undefined | null): Attribution {
  if (!raw) return {};
  try {
    return parseAttribution(decodeURIComponent(raw));
  } catch {
    return {};
  }
}

/** Reads the attribution from a Cookie header (server side). */
export function attributionFromCookieHeader(header: string | null): Attribution {
  const raw = (header ?? "").split("; ").find((c) => c.startsWith(`${ATTRIBUTION_COOKIE}=`))?.slice(ATTRIBUTION_COOKIE.length + 1);
  return parseCookieValue(raw);
}

function domainFor(host: string): string | null {
  return /(^|\.)fineko\.space$/.test(host) ? ".fineko.space" : null;
}

/** Called once when the app opens: remembers the tags from the address, if there are any (the latest tagged visit wins). */
export function captureAttribution(): void {
  if (typeof window === "undefined") return;
  const found = parseAttribution(new URLSearchParams(window.location.search));
  if (!hasAttribution(found)) return;
  const value = attributionCookieValue(found);
  try {
    window.localStorage.setItem(ATTRIBUTION_COOKIE, value);
  } catch {
    // Storage blocked: the cookie below still carries it.
  }
  const domain = domainFor(window.location.hostname);
  document.cookie = `${ATTRIBUTION_COOKIE}=${value}; Max-Age=${ATTRIBUTION_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${domain ? `; Domain=${domain}` : ""}${window.location.protocol === "https:" ? "; Secure" : ""}`;
}

/** What the sign-up request carries: the tags (if any) and the platform. */
export function readAttribution(): { utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string; clickId?: string; platform: "web" } {
  const out = { platform: "web" as const };
  if (typeof window === "undefined") return out;
  const fromCookie = document.cookie.split("; ").find((c) => c.startsWith(`${ATTRIBUTION_COOKIE}=`))?.slice(ATTRIBUTION_COOKIE.length + 1);
  let fromStorage: string | null = null;
  try {
    fromStorage = window.localStorage.getItem(ATTRIBUTION_COOKIE);
  } catch {
    // ignore
  }
  const a = hasAttribution(parseCookieValue(fromCookie)) ? parseCookieValue(fromCookie) : parseCookieValue(fromStorage);
  return {
    ...out,
    ...(a.utm_source ? { utmSource: a.utm_source } : {}),
    ...(a.utm_medium ? { utmMedium: a.utm_medium } : {}),
    ...(a.utm_campaign ? { utmCampaign: a.utm_campaign } : {}),
    ...(a.utm_content ? { utmContent: a.utm_content } : {}),
    ...(a.fbclid ? { clickId: a.fbclid } : {}),
  };
}

/** The tags have done their job once the person signed up: the next person on this device must not inherit them. */
export function clearAttribution(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ATTRIBUTION_COOKIE);
  } catch {
    // ignore
  }
  const domain = domainFor(window.location.hostname);
  document.cookie = `${ATTRIBUTION_COOKIE}=; Max-Age=0; Path=/${domain ? `; Domain=${domain}` : ""}`;
}
