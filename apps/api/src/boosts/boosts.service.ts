import { Injectable } from "@nestjs/common";
import { EVENT_BOOST, SUBSCRIPTION_TIERS } from "@kiro/config";
import type { SubscriptionTier } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ApiException } from "../common/exceptions/api.exception";
import { ResourceNotFoundException } from "../common/exceptions/common-exceptions";
import { startOfKyivMonth, startOfNextKyivMonth } from "./kyiv-month";

const HOUR_MS = 60 * 60 * 1000;

export interface BoostRow {
  eventId: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  /** Distinct people who saw / opened the event while it was in the TOP. */
  peopleSeen: number;
  peopleOpened: number;
}

export interface MyBoosts {
  tier: SubscriptionTier | null;
  /** Lifts allowed this calendar month (Kyiv) by the current plan; 0 without a plan. */
  limit: number;
  used: number;
  remaining: number;
  /** When `used` goes back to 0. */
  resetsAt: string;
  /** The latest lift of each event, newest first (current ones and those from the last 30 days). */
  boosts: BoostRow[];
}

/** Whether an event is (or belongs to a recurring series that is) in the TOP right now. */
export function isBoosted(event: { id: string; seriesId: string | null }, keys: Set<string>): boolean {
  return keys.has(event.id) || (event.seriesId != null && keys.has(event.seriesId));
}

/**
 * "Підняти в ТОП" — a paid-plan perk: `SUBSCRIPTION_TIERS[tier].monthlyBoosts` lifts per Kyiv calendar month, each keeping one
 * published public upcoming event in the TOP for `EVENT_BOOST.hours` (never past its start). The feed and search read the
 * active lifts through `activeKeys`.
 */
@Injectable()
export class BoostsService {
  constructor(private readonly prisma: PrismaService) {}

  async getMine(userId: string, now = new Date()): Promise<MyBoosts> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { subscriptionTier: true, subscriptionExpiresAt: true } });
    const tier = currentTier(user, now);
    const limit = tier ? SUBSCRIPTION_TIERS[tier].monthlyBoosts : 0;
    const used = await this.prisma.eventBoost.count({ where: { userId, createdAt: { gte: startOfKyivMonth(now) } } });

    const rows = await this.prisma.eventBoost.findMany({
      where: { userId, endsAt: { gte: new Date(now.getTime() - 30 * 24 * HOUR_MS) } },
      orderBy: { startsAt: "desc" },
      select: { eventId: true, startsAt: true, endsAt: true },
    });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!latest.has(row.eventId)) latest.set(row.eventId, row);
    const boosts = [...latest.values()];

    const stats = await Promise.all(
      boosts.map((b) =>
        this.prisma.$queryRaw<{ seen: bigint; opened: bigint }[]>`
          SELECT COUNT(DISTINCT COALESCE("userId"::text, "sessionId")) FILTER (WHERE action = 'IMPRESSION') AS seen,
                 COUNT(DISTINCT COALESCE("userId"::text, "sessionId")) FILTER (WHERE action = 'VIEW') AS opened
          FROM event_analytics_events
          WHERE "eventId" = ${b.eventId}::uuid AND "createdAt" >= ${b.startsAt} AND "createdAt" < ${b.endsAt}`,
      ),
    );

    return {
      tier,
      limit,
      used,
      remaining: Math.max(0, limit - used),
      resetsAt: startOfNextKyivMonth(now).toISOString(),
      boosts: boosts.map((b, i) => ({
        eventId: b.eventId,
        startsAt: b.startsAt.toISOString(),
        endsAt: b.endsAt.toISOString(),
        active: b.startsAt <= now && b.endsAt > now,
        peopleSeen: Number(stats[i]?.[0]?.seen ?? 0),
        peopleOpened: Number(stats[i]?.[0]?.opened ?? 0),
      })),
    };
  }

  async boost(userId: string, eventId: string, now = new Date()): Promise<MyBoosts> {
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) throw new ResourceNotFoundException("Event not found");
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { ownerId: true, status: true, visibility: true, startsAt: true },
    });
    if (!event || event.ownerId !== userId) throw new ResourceNotFoundException("Event not found");
    if (event.status !== "PUBLISHED" || event.visibility !== "PUBLIC") {
      throw new ApiException("EVENT_NOT_BOOSTABLE", "Only a published public event can be lifted to the TOP", 400);
    }
    if (!event.startsAt || event.startsAt.getTime() - now.getTime() < HOUR_MS) {
      throw new ApiException("EVENT_NOT_BOOSTABLE", "The event has already started or starts within the hour", 400);
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { subscriptionTier: true, subscriptionExpiresAt: true } });
    const tier = currentTier(user, now);
    if (!tier) throw new ApiException("SUBSCRIPTION_REQUIRED", "Lifting to the TOP comes with a paid plan", 403);
    const limit = SUBSCRIPTION_TIERS[tier].monthlyBoosts;

    await this.prisma.$transaction(async (tx) => {
      // One lift at a time per organizer, so two quick presses can't both pass the allowance check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`boost:${userId}`}))`;
      const active = await tx.eventBoost.findFirst({ where: { eventId, startsAt: { lte: now }, endsAt: { gt: now } }, select: { id: true } });
      if (active) throw new ApiException("EVENT_ALREADY_BOOSTED", "This event is already in the TOP", 409);
      const used = await tx.eventBoost.count({ where: { userId, createdAt: { gte: startOfKyivMonth(now) } } });
      if (used >= limit) throw new ApiException("BOOST_LIMIT_REACHED", "No lifts left this month", 403);
      const endsAt = new Date(Math.min(now.getTime() + EVENT_BOOST.hours * HOUR_MS, event.startsAt!.getTime()));
      await tx.eventBoost.create({ data: { eventId, userId, startsAt: now, endsAt, createdAt: now } });
    });

    return this.getMine(userId, now);
  }

  /** Ids (and series ids) of these events that are in the TOP right now. */
  async activeKeys(events: { id: string; seriesId: string | null }[], now = new Date()): Promise<Set<string>> {
    const keys = new Set<string>();
    if (events.length === 0) return keys;
    const ids = events.map((e) => e.id);
    const seriesIds = [...new Set(events.map((e) => e.seriesId).filter((s): s is string => s != null))];
    const rows = await this.prisma.eventBoost.findMany({
      where: {
        startsAt: { lte: now },
        endsAt: { gt: now },
        event: { OR: [{ id: { in: ids } }, ...(seriesIds.length ? [{ seriesId: { in: seriesIds } }] : [])] },
      },
      select: { event: { select: { id: true, seriesId: true } } },
    });
    for (const row of rows) {
      keys.add(row.event.id);
      if (row.event.seriesId) keys.add(row.event.seriesId);
    }
    return keys;
  }
}

/** The plan in force: the cached tier, unless its expiry has already passed. */
function currentTier(user: { subscriptionTier: SubscriptionTier | null; subscriptionExpiresAt: Date | null } | null, now: Date): SubscriptionTier | null {
  if (!user?.subscriptionTier) return null;
  if (user.subscriptionExpiresAt && user.subscriptionExpiresAt <= now) return null;
  return user.subscriptionTier;
}
