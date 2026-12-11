/**
 * Non-secret constants shared across apps. Anything that a non-developer
 * might reasonably want to tune (prices, ranking weights, reminder timing)
 * belongs in the DB (`system_settings` / `credit_packages`) per §95 & §50,
 * not here — this file is for structural constants that require a deploy to
 * change either way (API shape, hard technical limits).
 */

export const API_PREFIX = "/api/v1";

/** §22 — hard cap on event media, enforced server-side regardless of config. */
export const MAX_EVENT_MEDIA_FILES = 10;

/** §88 — initial defaults; overridable via system_settings without a deploy. */
export const DEFAULT_MEDIA_LIMITS = {
  imageMaxBytes: 15 * 1024 * 1024,
  videoMaxBytes: 200 * 1024 * 1024,
  allowedImageMimeTypes: ["image/jpeg", "image/png", "image/webp"] as const,
  allowedVideoMimeTypes: ["video/mp4", "video/quicktime"] as const,
};

/** §57 — default/max page size for cursor-paginated list endpoints. */
export const PAGINATION = {
  defaultLimit: 20,
  maxLimit: 50,
};

/** §16 — categories are at most 2 levels deep (parent -> child). */
export const MAX_CATEGORY_DEPTH = 2;

/** §59 — passed events resurface after this many days by default. */
export const DEFAULT_FEED_PASS_COOLDOWN_DAYS = 30;

/** §58 — deterministic discovery ranking weights (rule-based, no ML). */
export const DISCOVERY_RANKING_WEIGHTS = {
  /**
   * Random 0..shuffleMax added to every event, new on each visit, so the feed doesn't open on the same card every time.
   * Kept below preferredCity: the viewer's own city still comes first.
   */
  shuffleMax: 80,
  preferredCity: 100,
  preferredDistrict: 60,
  preferredCategory: 50,
  dateProximityMax: 20,
  freshEventMax: 15,
  popularEventMax: 15,
  availabilityBonus: 5,
  friendsGoingPerFriend: 12,
  friendsGoingMax: 36,
  budgetFit: 8,
  /** Flat score bonus for a PRO subscriber's event — feed priority is one of the plan's perks. */
  proSubscriberBoost: 40,
  /**
   * What early users actually open (14-day swipe data): free and cheap, participatory events — not big ticketed shows
   * (≈45% opens vs ≈25%, and ~0 for 500+ UAH concerts). Small nudges within a city, never enough to bury anything.
   */
  freeEntry: 12,
  internalRegistration: 6,
  expensiveExternalPenalty: -22,
  /** Price from which an externally-ticketed event counts as "expensive". */
  expensiveExternalFromPrice: 500,
};

/**
 * Organizer subscription plans (Google Play Billing). Prices are UAH/month, matching the Play
 * Console subscription products' base price — change both together if the price ever moves.
 * `monthlyCredits` is granted once per billing period (see PlatformSubscriptionsService).
 */
export const SUBSCRIPTION_TIERS = {
  STARTER: { monthlyCredits: 5, monthlyBoosts: 1, price: 199, productId: "organizer_starter_monthly" },
  PRO: { monthlyCredits: 15, monthlyBoosts: 4, price: 499, productId: "organizer_pro_monthly" },
} as const;

/**
 * "Підняти в ТОП" (a paid-plan perk, `monthlyBoosts` per calendar month in Kyiv, unused ones don't carry over):
 * a lifted event stays in the TOP for `hours`, never past its own start, and the feed serves TOP events as every
 * `feedEvery`-th card (1st, 4th, 7th...) while there are any for the viewer's city and filters.
 * Every `organizersPerBonus` people someone invited who publish an event earn them one bonus lift: no plan needed, never expires.
 */
export const EVENT_BOOST = {
  hours: 72,
  feedEvery: 3,
  organizersPerBonus: 3,
} as const;
