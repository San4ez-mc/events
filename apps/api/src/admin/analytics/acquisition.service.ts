import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { SUBSCRIPTION_TIERS } from "@kiro/config";
import type { DateRange } from "./date-range";

const LISTING_DOMAIN = "@listings.kiro.invalid";
/** Events an organizer made themselves (in the app or through the bot), not the imported ones. */
const OWN_EVENT = Prisma.sql`(e.source IS NULL OR e.source IN ('app', 'telegram_bot')) AND e."isTest" = false AND e.status::text IN ('PUBLISHED', 'COMPLETED')`;

export interface AcquisitionReport {
  from: string;
  to: string;
  days: number;
  totalSignups: number;
  /** Sign-ups with no tags at all (typed the address, store search, an old link). */
  untagged: number;
  /** Sign-ups by source / medium / campaign / content (ad creative): how many, how many came with an ad click id, became organizers, registered for an event. */
  groups: { source: string; medium: string; campaign: string; content: string; signups: number; withClickId: number; organizers: number; registeredForEvent: number }[];
  /** The same by day (Kyiv days), source and campaign. */
  daily: { date: string; source: string; campaign: string; signups: number }[];
  platforms: { platform: string; signups: number }[];
}

/** One row per day and ad (utm_source / medium / campaign / content); an empty tag shows as "(none)" = organic. Counters only. */
export interface AdsRow {
  date: string;
  source: string;
  medium: string;
  campaign: string;
  content: string;
  installs: number;
  registrations: number;
  /** People with this tag whose first own event was published that day. */
  organizersFirstPublished: number;
  /** Events published that day by people with this tag (own events, not imported). */
  eventsPublished: number;
  /** New paid subscriptions that day (web payments, and Google Play purchases). */
  subscriptionsPaid: number;
  /** Money for them, UAH: web payments as charged, Google Play purchases at the plan's list price. */
  subscriptionRevenue: number;
  currency: "UAH";
}

export interface Overview {
  generatedAt: string;
  users: { active: number; signupsLast7d: number; signupsLast30d: number };
  organizers: { withPublishedEvent: number; withUpcomingEvent: number };
  events: { upcomingByOrganizers: number; upcomingImported: number };
  registrations: { total: number; people: number };
  boosts: { total: number; last30d: number };
  /** Distinct signed-in people with any action on an event in the last 7 days. */
  activeUsersLast7d: number;
}

/** Where sign-ups come from (UTM tags / ad click id saved at registration) and the headline numbers, for the shared analytics. */
@Injectable()
export class AcquisitionService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(range: DateRange): Promise<AcquisitionReport> {
    const { start, end } = range;
    const notListing = Prisma.sql`u.email NOT LIKE ${`%${LISTING_DOMAIN}`}`;
    const [groups, daily, platforms] = await Promise.all([
      this.prisma.$queryRaw<{ source: string; medium: string; campaign: string; content: string; signups: number; withClickId: number; organizers: number; registeredForEvent: number }[]>(Prisma.sql`
        SELECT coalesce(u."utmSource", '(none)') AS source, coalesce(u."utmMedium", '(none)') AS medium,
               coalesce(u."utmCampaign", '(none)') AS campaign, coalesce(u."utmContent", '(none)') AS content,
               count(*)::int AS signups,
               (count(*) FILTER (WHERE u."adClickId" IS NOT NULL))::int AS "withClickId",
               (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM events e WHERE e."ownerId" = u.id AND ${OWN_EVENT})))::int AS organizers,
               (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM event_registrations r WHERE r."userId" = u.id AND r.status::text NOT IN ('CANCELLED', 'REJECTED'))))::int AS "registeredForEvent"
        FROM users u
        WHERE u."createdAt" >= ${start} AND u."createdAt" < ${end} AND ${notListing}
        GROUP BY 1, 2, 3, 4 ORDER BY signups DESC, 1, 2, 3, 4`),
      this.prisma.$queryRaw<{ date: string; source: string; campaign: string; signups: number }[]>(Prisma.sql`
        SELECT to_char(u."createdAt" AT TIME ZONE 'Europe/Kyiv', 'YYYY-MM-DD') AS date,
               coalesce(u."utmSource", '(none)') AS source, coalesce(u."utmCampaign", '(none)') AS campaign, count(*)::int AS signups
        FROM users u
        WHERE u."createdAt" >= ${start} AND u."createdAt" < ${end} AND ${notListing}
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`),
      this.prisma.$queryRaw<{ platform: string; signups: number }[]>(Prisma.sql`
        SELECT coalesce(u."signupPlatform", '(unknown)') AS platform, count(*)::int AS signups
        FROM users u
        WHERE u."createdAt" >= ${start} AND u."createdAt" < ${end} AND ${notListing}
        GROUP BY 1 ORDER BY 2 DESC`),
    ]);
    const totalSignups = groups.reduce((sum, g) => sum + g.signups, 0);
    const untagged = groups.filter((g) => g.source === "(none)" && g.medium === "(none)" && g.campaign === "(none)").reduce((sum, g) => sum + g.signups, 0);
    return { from: range.from, to: range.to, days: range.days, totalSignups, untagged, groups, daily, platforms };
  }

  /**
   * Per ad and day: installs (first launch of the app), registrations, organizers and events published, paid subscriptions and
   * their money. Registrations/events/subscriptions take the tags of the person's sign-up. Renewals of a Google Play
   * subscription are not charges Kiro sees (only the expiry moves), so only the first purchase is counted for it.
   */
  async getAds(range: DateRange): Promise<{ from: string; to: string; days: number; rows: AdsRow[] }> {
    const { start, end } = range;
    const day = (col: Prisma.Sql) => Prisma.sql`to_char(${col} AT TIME ZONE 'Europe/Kyiv', 'YYYY-MM-DD')`;
    const tags = (t: string) => Prisma.raw(`coalesce(${t}."utmSource", '(none)') AS source, coalesce(${t}."utmMedium", '(none)') AS medium, coalesce(${t}."utmCampaign", '(none)') AS campaign, coalesce(${t}."utmContent", '(none)') AS content`);
    type Tagged = { date: string; source: string; medium: string; campaign: string; content: string };
    type Counted = Tagged & { n: number };
    const starterPrice = SUBSCRIPTION_TIERS.STARTER.price;
    const proPrice = SUBSCRIPTION_TIERS.PRO.price;
    const [installs, signups, firsts, events, paid, play] = await Promise.all([
      this.prisma.$queryRaw<Counted[]>(Prisma.sql`SELECT ${day(Prisma.sql`a."createdAt"`)} AS date, ${tags("a")}, count(*)::int AS n FROM app_installs a WHERE a."createdAt" >= ${start} AND a."createdAt" < ${end} GROUP BY 1, 2, 3, 4, 5`),
      this.prisma.$queryRaw<Counted[]>(Prisma.sql`SELECT ${day(Prisma.sql`u."createdAt"`)} AS date, ${tags("u")}, count(*)::int AS n FROM users u WHERE u."createdAt" >= ${start} AND u."createdAt" < ${end} AND u.email NOT LIKE ${`%${LISTING_DOMAIN}`} GROUP BY 1, 2, 3, 4, 5`),
      this.prisma.$queryRaw<Counted[]>(Prisma.sql`
        SELECT ${day(Prisma.sql`f.first`)} AS date, ${tags("u")}, count(*)::int AS n
        FROM (SELECT e."ownerId", min(e."publishedAt") AS first FROM events e WHERE ${OWN_EVENT} AND e."publishedAt" IS NOT NULL GROUP BY e."ownerId") f
        JOIN users u ON u.id = f."ownerId"
        WHERE f.first >= ${start} AND f.first < ${end} GROUP BY 1, 2, 3, 4, 5`),
      this.prisma.$queryRaw<Counted[]>(Prisma.sql`
        SELECT ${day(Prisma.sql`e."publishedAt"`)} AS date, ${tags("u")}, count(*)::int AS n
        FROM events e JOIN users u ON u.id = e."ownerId"
        WHERE ${OWN_EVENT} AND e."publishedAt" >= ${start} AND e."publishedAt" < ${end} GROUP BY 1, 2, 3, 4, 5`),
      this.prisma.$queryRaw<(Counted & { amount: number })[]>(Prisma.sql`
        SELECT ${day(Prisma.sql`o."paidAt"`)} AS date, ${tags("u")}, count(*)::int AS n, coalesce(sum(o.amount), 0)::float AS amount
        FROM platform_payment_orders o JOIN users u ON u.id = o."userId"
        WHERE o.status::text = 'PAID' AND o."subscriptionTier" IS NOT NULL AND o."paidAt" >= ${start} AND o."paidAt" < ${end} GROUP BY 1, 2, 3, 4, 5`),
      this.prisma.$queryRaw<(Counted & { amount: number })[]>(Prisma.sql`
        SELECT ${day(Prisma.sql`s."startedAt"`)} AS date, ${tags("u")}, count(*)::int AS n,
               coalesce(sum(CASE s.tier::text WHEN 'PRO' THEN ${proPrice}::int ELSE ${starterPrice}::int END), 0)::float AS amount
        FROM platform_subscriptions s JOIN users u ON u.id = s."userId"
        WHERE s.provider::text = 'GOOGLE_PLAY' AND s."startedAt" >= ${start} AND s."startedAt" < ${end} GROUP BY 1, 2, 3, 4, 5`),
    ]);
    const rows = new Map<string, AdsRow>();
    const row = (t: Tagged): AdsRow => {
      const key = `${t.date}|${t.source}|${t.medium}|${t.campaign}|${t.content}`;
      let r = rows.get(key);
      if (!r) rows.set(key, (r = { date: t.date, source: t.source, medium: t.medium, campaign: t.campaign, content: t.content, installs: 0, registrations: 0, organizersFirstPublished: 0, eventsPublished: 0, subscriptionsPaid: 0, subscriptionRevenue: 0, currency: "UAH" }));
      return r;
    };
    for (const x of installs) row(x).installs += x.n;
    for (const x of signups) row(x).registrations += x.n;
    for (const x of firsts) row(x).organizersFirstPublished += x.n;
    for (const x of events) row(x).eventsPublished += x.n;
    for (const x of [...paid, ...play]) {
      const r = row(x);
      r.subscriptionsPaid += x.n;
      r.subscriptionRevenue = Math.round((r.subscriptionRevenue + x.amount) * 100) / 100;
    }
    const sorted = [...rows.values()].sort((a, b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source) || a.campaign.localeCompare(b.campaign) || a.content.localeCompare(b.content));
    return { from: range.from, to: range.to, days: range.days, rows: sorted };
  }

  async getOverview(): Promise<Overview> {
    const now = new Date();
    const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const real = { NOT: { email: { endsWith: LISTING_DOMAIN } } } satisfies Prisma.UserWhereInput;
    const [active, last7, last30, withPublished, withUpcoming, upcomingOwn, upcomingImported, registrations, people, boostsTotal, boosts30, activeUsers] = await Promise.all([
      this.prisma.user.count({ where: { status: "ACTIVE", ...real } }),
      this.prisma.user.count({ where: { createdAt: { gte: daysAgo(7) }, ...real } }),
      this.prisma.user.count({ where: { createdAt: { gte: daysAgo(30) }, ...real } }),
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(DISTINCT e."ownerId")::int AS n FROM events e WHERE ${OWN_EVENT}`),
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(DISTINCT e."ownerId")::int AS n FROM events e WHERE ${OWN_EVENT} AND e.status::text = 'PUBLISHED' AND e."startsAt" > now()`),
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM events e WHERE ${OWN_EVENT} AND e.status::text = 'PUBLISHED' AND e."startsAt" > now()`),
      this.prisma.event.count({ where: { status: "PUBLISHED", source: { notIn: ["app", "telegram_bot"] }, NOT: { source: null }, startsAt: { gt: now } } }),
      this.prisma.registration.count({ where: { status: { notIn: ["CANCELLED", "REJECTED"] }, event: { isTest: false } } }),
      this.prisma.registration.groupBy({ by: ["userId"], where: { status: { notIn: ["CANCELLED", "REJECTED"] }, event: { isTest: false } } }),
      this.prisma.eventBoost.count(),
      this.prisma.eventBoost.count({ where: { createdAt: { gte: daysAgo(30) } } }),
      this.prisma.eventAnalyticsEvent.groupBy({ by: ["userId"], where: { createdAt: { gte: daysAgo(7) }, userId: { not: null } } }),
    ]);
    return {
      generatedAt: now.toISOString(),
      users: { active, signupsLast7d: last7, signupsLast30d: last30 },
      organizers: { withPublishedEvent: withPublished[0]?.n ?? 0, withUpcomingEvent: withUpcoming[0]?.n ?? 0 },
      events: { upcomingByOrganizers: upcomingOwn[0]?.n ?? 0, upcomingImported },
      registrations: { total: registrations, people: people.length },
      boosts: { total: boostsTotal, last30d: boosts30 },
      activeUsersLast7d: activeUsers.length,
    };
  }
}
