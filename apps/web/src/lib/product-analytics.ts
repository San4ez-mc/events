"use client";

/**
 * Website analytics: PostHog (visitors, pages, funnels — what the admin traffic dashboard reads) and Google Analytics 4.
 * Both are opt-in via env (NEXT_PUBLIC_POSTHOG_KEY / NEXT_PUBLIC_GA_ID) — with neither set this module does nothing.
 * The Meta (Facebook) pixel measures whether our ads bring people to the site (page views and sign-ups).
 *
 * Consent: until a visitor accepts, PostHog runs in memory-only mode (no cookies/localStorage, nothing persisted) and
 * Google Analytics and the Meta pixel aren't even loaded. Accepting stores the choice and turns on persistence + GA + the pixel.
 */
import type { PostHog } from "posthog-js";

export type ConsentChoice = "granted" | "denied";
const CONSENT_KEY = "kiro-analytics-consent";

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://eu.i.posthog.com";
const GA_ID = process.env.NEXT_PUBLIC_GA_ID;

/** The pixel's id is public (it is in every page that carries the pixel); the same one as on the landing page. */
const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "29600978716178858";

export const analyticsConfigured = Boolean(POSTHOG_KEY || GA_ID || META_PIXEL_ID);

type Gtag = (...args: unknown[]) => void;
type Fbq = (...args: unknown[]) => void;

let posthog: PostHog | null = null;
let initPromise: Promise<void> | null = null;
let gaLoaded = false;
let pixelLoaded = false;
let skipNextPixelView = false;

export function getStoredConsent(): ConsentChoice | null {
  try {
    const v = window.localStorage.getItem(CONSENT_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

function loadGoogleAnalytics(): void {
  if (!GA_ID || gaLoaded) return;
  gaLoaded = true;
  const w = window as unknown as { dataLayer: unknown[]; gtag: Gtag };
  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag() {
    // gtag.js requires the real `arguments` object, not a rest array.
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer.push(arguments);
  };
  w.gtag("js", new Date());
  w.gtag("config", GA_ID, { send_page_view: false, anonymize_ip: true });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(script);
}

/** The standard Meta pixel snippet, loaded only after consent. Sends the first PageView itself; later ones go through `capturePageview`. */
function loadMetaPixel(atStart = false): void {
  if (!META_PIXEL_ID || pixelLoaded) return;
  pixelLoaded = true;
  // At start the page's own first view is reported right after (`capturePageview`); that one must not count twice.
  skipNextPixelView = atStart;
  interface FbqFunction {
    (...args: unknown[]): void;
    callMethod?: (...args: unknown[]) => void;
    queue: unknown[];
    loaded: boolean;
    version: string;
    push: unknown;
  }
  const w = window as unknown as { fbq?: FbqFunction; _fbq?: unknown };
  if (!w.fbq) {
    const fbq: FbqFunction = Object.assign(
      (...args: unknown[]) => {
        if (fbq.callMethod) fbq.callMethod(...args);
        else fbq.queue.push(args);
      },
      { queue: [] as unknown[], loaded: true, version: "2.0", push: undefined as unknown },
    );
    fbq.push = fbq;
    w.fbq = fbq;
    w._fbq = fbq;
  }
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);
  w.fbq("init", META_PIXEL_ID);
  w.fbq("track", "PageView");
}

function metaTrack(event: string): void {
  if (pixelLoaded) (window as unknown as { fbq: Fbq }).fbq("track", event);
}

export function storeConsent(choice: ConsentChoice): void {
  try {
    window.localStorage.setItem(CONSENT_KEY, choice);
  } catch {
    // Private mode etc. — the choice just won't persist.
  }
  if (choice === "granted") {
    loadGoogleAnalytics();
    loadMetaPixel();
    posthog?.set_config({ persistence: "localStorage+cookie" });
  } else {
    posthog?.set_config({ persistence: "memory" });
  }
}

function initPosthog(): Promise<void> {
  if (!POSTHOG_KEY) return Promise.resolve();
  if (!initPromise) {
    initPromise = import("posthog-js").then(({ default: ph }) => {
      ph.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        capture_pageview: false, // we send $pageview ourselves on every client-side route change
        capture_pageleave: true, // sends $pageleave with $prev_pageview_duration = time spent on the page
        persistence: getStoredConsent() === "granted" ? "localStorage+cookie" : "memory",
        person_profiles: "identified_only",
      });
      ph.register({ platform: "web" });
      posthog = ph;
    });
  }
  return initPromise;
}

export async function startAnalytics(): Promise<void> {
  await initPosthog();
  if (getStoredConsent() === "granted") {
    loadGoogleAnalytics();
    loadMetaPixel(true);
  }
}

export function capturePageview(url: string): void {
  posthog?.capture("$pageview", { $current_url: url });
  if (gaLoaded) (window as unknown as { gtag: Gtag }).gtag("event", "page_view", { page_location: url });
  // The first PageView was sent when the pixel loaded; later route changes are reported here.
  if (pixelLoaded) {
    if (skipNextPixelView) skipNextPixelView = false;
    else metaTrack("PageView");
  }
}

/** Named product events (sign-up, registration, publish...). Never include emails or other personal data in `props`. */
export function captureEvent(name: string, props?: Record<string, unknown>): void {
  posthog?.capture(name, props);
  if (gaLoaded) (window as unknown as { gtag: Gtag }).gtag("event", name, props);
  if (name === "sign_up") metaTrack("CompleteRegistration");
}

/**
 * Staff, the Google Play review account and our own listing profiles: their visits are marked `internal` so the admin
 * dashboards can leave them out (they used to show up as top pages, e.g. /admin with 120 views from one person).
 */
export function isInternalAccount(user: { role: string; email: string } | null): boolean {
  if (!user) return false;
  return user.role !== "USER" || user.email.endsWith("@kiro.fineko.space") || user.email.endsWith("@listings.kiro.invalid");
}

export function identifyUser(userId: string | null, internal = false): void {
  // Without consent PostHog runs memory-only and mints a new anonymous id on every page load — identifying then would
  // merge a fresh id into the person each time. Stay anonymous until the visitor accepts.
  if (!posthog || getStoredConsent() !== "granted") return;
  if (userId) {
    posthog.identify(userId);
    // Super property: attached to every later event of this browser until logout (reset() below clears it).
    if (internal) posthog.register({ internal: true });
    else posthog.unregister("internal");
  } else posthog.reset();
}
