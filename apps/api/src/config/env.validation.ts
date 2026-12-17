import { z } from "zod";

/**
 * Validates process.env at boot. The app refuses to start rather than run
 * with a missing secret (§107: required env vars).
 */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3100),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 chars"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 chars"),
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

  APP_URL: z.string().url(),
  API_URL: z.string().url(),

  CORS_ORIGINS: z.string().default(""),

  GOOGLE_MAPS_API_KEY: z.string().optional(),
  /** Comma-separated OAuth client IDs (web, Android, iOS) accepted as the audience of Google ID tokens (§9, §96). */
  GOOGLE_CLIENT_IDS: z.string().optional(),

  /** Admin traffic dashboard (PostHog Query API). All three must be set, otherwise the dashboard shows a setup hint. */
  POSTHOG_HOST: z.string().url().default("https://eu.posthog.com"),
  POSTHOG_PROJECT_ID: z.string().optional(),
  POSTHOG_PERSONAL_API_KEY: z.string().optional(),

  // Web Push (VAPID) for people who installed the site as an app; both keys unset = web push disabled.
  WEB_PUSH_PUBLIC_KEY: z.string().optional(),
  WEB_PUSH_PRIVATE_KEY: z.string().optional(),
  WEB_PUSH_SUBJECT: z.string().optional(),

  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_PUBLIC_URL: z.string().optional(),

  /** Shared secret for the FINEKO Flows "organizer onboarding" funnel (POST /integrations/bot/event-draft). Unset = endpoint disabled. */
  BOT_INTEGRATION_KEY: z.string().min(24).optional(),

  /** Read-only key for the shared analytics export (GET /analytics-export/*, header x-analytics-key). Unset = the export is off. */
  ANALYTICS_API_KEY: z.string().min(32).optional(),

  INITIAL_SUPERADMIN_EMAIL: z.string().email().optional(),

  // Optional — falls back to logging emails instead of sending (dev/staging default).
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default("Kiro <no-reply@kiro.local>"),
  /** In-app "report a problem / idea" goes to the FINEKO "Правки" platform when both are set, else to FEEDBACK_TO by email. */
  EDITS_INGEST_URL: z.string().default("https://edits.fineko.space/api/edits"),
  EDITS_INGEST_TOKEN: z.string().optional(),
  FEEDBACK_TO: z.string().default("kiro@fineko.space"),

  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  // §51 — payment provider credentials. Each is optional (dev/staging
  // default): with no credentials set, an adapter still produces a
  // correctly-signed checkout URL/webhook flow against a dev secret, so the
  // whole order lifecycle stays testable end-to-end without a live merchant
  // account — the same "works for real once credentials are added" posture
  // as MailService's SMTP fallback.
  WAYFORPAY_MERCHANT_ACCOUNT: z.string().default("kiro_dev_merchant"),
  WAYFORPAY_MERCHANT_SECRET: z.string().default("dev-wayforpay-secret"),
  WAYFORPAY_MERCHANT_DOMAIN: z.string().default("kiro.local"),

  MONO_TOKEN: z.string().optional(),
  // Overrides the live GET https://api.monobank.ua/api/merchant/pubkey fetch
  // — set in tests/dev so webhook-signature verification never needs network
  // access; in production, leave unset and the real key is fetched + cached.
  MONO_PUBLIC_KEY_BASE64: z.string().optional(),

  MANUAL_IBAN: z.string().default("UA000000000000000000000000000"),
  MANUAL_IBAN_RECIPIENT: z.string().default("Kiro TOV"),

  // Organizer subscriptions (Google Play Billing) — verifying a purchase/renewal calls the Android
  // Publisher API as this service account. Unset in dev/tests: verification then throws a clear
  // config error rather than attempting a call that can only fail (same pattern as Mono's token).
  GOOGLE_PLAY_PACKAGE_NAME: z.string().default("space.fineko.kiro"),
  // The service account's JSON key file, as a single-line JSON string (not a file path — matches how
  // this app already keeps every other secret in .env rather than a separate file on disk).
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: z.string().optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  // dotenv turns `FOO=` into an empty string, not "unset" — treat empty
  // strings as absent so `.optional()` fields behave as documented instead
  // of failing coercion (e.g. Number("") === 0, which then fails .positive()).
  const normalized = Object.fromEntries(
    Object.entries(config).map(([key, value]) => [key, value === "" ? undefined : value]),
  );
  const parsed = envSchema.safeParse(normalized);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    // Fail fast and loud — a misconfigured prod deploy should never boot.
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
