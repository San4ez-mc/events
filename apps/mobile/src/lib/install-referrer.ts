import * as Application from "expo-application";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { API_URL } from "./api-client";

/**
 * A personal invitation code that came with the install: the landing page's "download" button sends people through
 * kiro.fineko.space/get?ref=<code>, which opens Google Play with `referrer=kiro_ref=<code>…`. Google hands that string to
 * the app once, after the first launch (Play Install Referrer). It is kept until the person signs up, then sent with the
 * registration so the admin can see who invited whom. Android only; people who typed the code by hand are unaffected.
 */
const CODE_KEY = "kiro_invite_code";
const ATTRIBUTION_KEY = "kiro_attribution";
const CHECKED_KEY = "kiro_install_referrer_checked";
const CODE_LENGTH = 8;

/** What the sign-up carries about where the install came from (the API's `attribution`). */
export interface InstallAttribution {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  clickId?: string;
  platform: "android";
}

export function normalizeInviteCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return code.length === CODE_LENGTH ? code : null;
}

/** Reads the Play install referrer once per install (the answer never changes) and remembers a valid code. */
export async function captureInstallReferrer(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    if (await SecureStore.getItemAsync(CHECKED_KEY)) return;
    const referrer = await Application.getInstallReferrerAsync();
    await SecureStore.setItemAsync(CHECKED_KEY, "1");
    const match = /(?:^|[&?])kiro_ref=([A-Za-z0-9-]+)/.exec(referrer ?? "");
    const code = normalizeInviteCode(match?.[1]);
    if (code) await SecureStore.setItemAsync(CODE_KEY, code);
    // The ad tags that came with the install (utm_source, utm_medium, utm_campaign, utm_content, fbclid). Without a link Google
    // still reports its own tags (e.g. utm_source=google-play, utm_medium=organic), which is how organic installs show up.
    const params = new URLSearchParams(referrer ?? "");
    const tags: InstallAttribution = { platform: "android" };
    const take = (key: string) => (params.get(key) ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) || undefined;
    tags.utmSource = take("utm_source");
    tags.utmMedium = take("utm_medium");
    tags.utmCampaign = take("utm_campaign");
    tags.utmContent = take("utm_content");
    tags.clickId = take("fbclid");
    await SecureStore.setItemAsync(ATTRIBUTION_KEY, JSON.stringify(tags));
    // Tell the server this install happened (once), so installs can be counted per ad. Best effort: it never blocks the app.
    const installId = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
    await fetch(`${API_URL}/api/v1/installs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ installId, attribution: tags, appVersion: Application.nativeApplicationVersion ?? undefined }),
    }).catch(() => undefined);
  } catch {
    // No Play Store referrer (sideloaded build, emulator, old Play services): nothing to remember.
  }
}

export async function readStoredInviteCode(): Promise<string | null> {
  try {
    return normalizeInviteCode(await SecureStore.getItemAsync(CODE_KEY));
  } catch {
    return null;
  }
}

/** The tags saved at the first launch; just the platform when there are none (an old install, a sideloaded build). */
export async function readStoredAttribution(): Promise<InstallAttribution> {
  try {
    const raw = await SecureStore.getItemAsync(ATTRIBUTION_KEY);
    const parsed = raw ? (JSON.parse(raw) as InstallAttribution) : null;
    return { ...parsed, platform: "android" };
  } catch {
    return { platform: "android" };
  }
}

/** After a successful sign-up the code has done its job. */
export async function clearStoredInviteCode(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(ATTRIBUTION_KEY);
    await SecureStore.deleteItemAsync(CODE_KEY);
  } catch {
    // ignore
  }
}
