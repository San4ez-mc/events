import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { DISCOVERY_RANKING_WEIGHTS, EVENT_BOOST, PAGINATION } from "@kiro/config";
import { SYSTEM_SETTING_DEFAULTS, SystemSettingKey } from "@kiro/types";
import type { CursorPage, CursorPageQuery } from "@kiro/types";
import { PrismaService } from "../prisma/prisma.service";
import { ResourceNotFoundException } from "../common/exceptions/common-exceptions";
import { ApiException } from "../common/exceptions/api.exception";
import { NotificationsService } from "../notifications/notifications.service";
import { FriendMatchService } from "../notifications/friend-match.service";
import { BoostsService, isBoosted } from "../boosts/boosts.service";
import { decodeFeedCursor, encodeFeedCursor, takeFeedPage, visitRandom } from "./top-slots";
import { ageOn } from "../common/utils/age";
import { buildPublicEventWhere } from "../common/utils/public-event-filters";
import { EVENT_CARD_INCLUDE, type EventCard } from "../common/utils/event-card-include";
import { AnalyticsService } from "../analytics/analytics.service";
import { SocialProofService, type SocialProof } from "../common/social-proof/social-proof.service";
import type { DiscoveryQueryDto } from "./dto/discovery-query.dto";
import type { RecordInteractionDto } from "./dto/record-interaction.dto";
import type { UpdateDiscoveryPreferencesDto } from "./dto/update-discovery-preferences.dto";

/**
 * A day in milliseconds, used throughout the ranking/cooldown math below.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Safety valve on how many published events are pulled into memory to be
 * scored per request (§58 — deterministic rule-based ranking, computed in
 * application code, not stored). Fine at Kiro's current single-city-cluster
 * MVP scale; a later phase would need to push scoring into SQL (or a search
 * index) once the candidate set regularly exceeds this.
 */
const DISCOVERY_CANDIDATE_CAP = 500;

@Injectable()
export class DiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly socialProof: SocialProofService,
    private readonly analytics: AnalyticsService,
    private readonly notifications: NotificationsService,
    private readonly boosts: BoostsService,
    private readonly friendMatch: FriendMatchService,
  ) {}

  /** §57/§58 — ranked, filtered, cursor-paginated discovery feed. */
  async getFeed(userId: string | undefined, query: DiscoveryQueryDto): Promise<CursorPage<EventCard & { social: SocialProof; isTop: boolean }>> {
    const limit = Math.min(query.limit ?? PAGINATION.defaultLimit, PAGINATION.maxLimit);
    const cursor = query.cursor ? decodeFeedCursor(query.cursor) : null;

    const [excludedEventIds, preferences] = await Promise.all([
      this.getRecentlyPassedEventIds(userId),
      userId ? this.prisma.userPreferences.findUnique({ where: { userId } }) : null,
    ]);

    // Reuse the `now` the cursor was minted with (rather than a fresh Date()) for every page after
    // the first: score's freshness/date-proximity terms drift continuously with wall-clock time
    // (see scoreEvent below), so scoring page 2 against a different `now` than page 1 can flip a
    // boundary item across the cursor and silently duplicate or skip it. A brand-new request (no
    // cursor) still gets a fresh `now`, which then propagates to every later page it mints.
    const now = cursor?.now != null ? new Date(cursor.now) : new Date();
    const viewer = userId ? await this.prisma.user.findUnique({ where: { id: userId }, select: { birthDate: true } }) : null;
    const isMinor = !!viewer?.birthDate && ageOn(viewer.birthDate, now) < 18;
    const blockedOwnerIds = await this.getBlockedUserIds(userId);
    const candidates = await this.prisma.event.findMany({
      where: {
        ...this.buildFeedWhere(query, excludedEventIds, now),
        ...(isMinor ? { OR: [{ ageRestriction: null }, { ageRestriction: { lt: 18 } }] } : {}),
        ...(blockedOwnerIds.length ? { ownerId: { notIn: blockedOwnerIds } } : {}),
      },
      orderBy: { startsAt: "asc" },
      take: DISCOVERY_CANDIDATE_CAP,
      include: EVENT_CARD_INCLUDE,
    });

    const inWindow = candidates.filter((event) => this.startsInHourWindow(event.startsAt, query.hourFrom, query.hourTo, event.timezone));
    // A recurring event's occurrences are separate PUBLISHED rows sharing one seriesId — without this,
    // every future occurrence would show up as its own card. `inWindow` is still startsAt-ascending
    // here (inherited from the `candidates` query), so keeping the first row per key keeps the
    // soonest occurrence. Non-recurring events (seriesId null) key on their own id so they never
    // collide with each other — Postgres DISTINCT would otherwise treat all those NULLs as equal.
    // (A tour is one series across several cities: the viewer sees the date in their own city when there is one.)
    const viewerCityIds = query.cityIds?.length ? query.cityIds : preferences?.preferredCityId ? [preferences.preferredCityId] : null;
    const deduped = this.dedupeSeriesOccurrences(inWindow, viewerCityIds);
    const [signals, proOwnerIds, boostedKeys] = await Promise.all([
      this.loadRankingSignals(deduped.map((e) => e.id), userId),
      this.loadProOwnerIds(deduped.map((e) => e.ownerId)),
      this.boosts.activeKeys(deduped, now),
    ]);
    const available = deduped.filter((event) => !query.availableOnly || event.capacity == null || (signals.get(event.id)?.registered ?? 0) < event.capacity);

    // TOP events go to the TOP slots only for viewers in their city (or anywhere, for online ones); elsewhere they rank as usual.
    const topHere = (event: (typeof available)[number]) =>
      isBoosted(event, boostedKeys) && (event.format === "ONLINE" || !viewerCityIds || (event.cityId != null && viewerCityIds.includes(event.cityId)));
    // Every visit deals the cards afresh. `now` travels in the cursor, so later pages of this visit keep the same order.
    const visit = `${now.getTime()}:${userId ?? ""}`;
    const byScore = (a: { score: number; id: string }, b: { score: number; id: string }) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id));
    const tops = available
      .filter(topHere)
      .map((event) => ({ ...event, score: visitRandom(event.id, visit) }))
      .sort(byScore);
    const rest = available
      .filter((event) => !topHere(event))
      .map((event) => ({
        ...event,
        score: this.scoreEvent(event, preferences, now, signals.get(event.id), proOwnerIds.has(event.ownerId)) + visitRandom(event.id, visit) * DISCOVERY_RANKING_WEIGHTS.shuffleMax,
      }))
      .sort(byScore);

    // A TOP event is one of every three cards, but not always the first: with a single one it opened every visit.
    const topOffset = Math.floor(visitRandom("top-slot", visit) * EVENT_BOOST.feedEvery);
    const result = takeFeedPage(tops, rest, cursor, limit, EVENT_BOOST.feedEvery, topOffset);
    const items = await this.socialProof.attach(
      result.page.map(({ score: _score, ...event }) => event),
      userId,
    );

    return {
      items,
      nextCursor: result.hasMore ? encodeFeedCursor({ now: now.getTime(), served: result.served, top: result.top, rest: result.rest }) : null,
      hasMore: result.hasMore,
    };
  }

  /**
   * Keeps one occurrence per `seriesId` (see call site for why): the earliest one, or, when the series runs in several cities
   * (a tour), the earliest one in the viewer's city if there is such a date.
   */
  private dedupeSeriesOccurrences<T extends { id: string; seriesId: string | null; cityId: string | null }>(events: T[], viewerCityIds: string[] | null): T[] {
    const inViewerCity = (event: T) => event.cityId != null && !!viewerCityIds?.includes(event.cityId);
    const chosen = new Map<string, T>();
    for (const event of events) {
      const key = event.seriesId ?? event.id;
      const current = chosen.get(key);
      if (!current || (!inViewerCity(current) && inViewerCity(event))) chosen.set(key, event);
    }
    // `events` is startsAt-ascending: keep that order for the rows that survived.
    return events.filter((event) => chosen.get(event.seriesId ?? event.id) === event);
  }

  /** §59 — records a swipe-left (PASS) or swipe-right/tap (OPEN). */
  async recordInteraction(userId: string, eventId: string, dto: RecordInteractionDto): Promise<void> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!event) throw new ResourceNotFoundException("Event not found");

    await this.prisma.eventInteraction.create({
      data: { userId, eventId, interaction: dto.interaction },
    });
  }

  /** "Look again": forgets the viewer's PASS swipes so skipped events return to the feed (saved/opened ones are untouched). */
  async resetPasses(userId: string): Promise<void> {
    await this.prisma.eventInteraction.deleteMany({ where: { userId, interaction: "PASS" } });
  }

  /** UX §5 — save is not a registration. Idempotent: saving twice is a no-op. */
  async saveEvent(userId: string, eventId: string): Promise<void> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!event) throw new ResourceNotFoundException("Event not found");

    await this.prisma.savedEvent.upsert({
      where: { userId_eventId: { userId, eventId } },
      create: { userId, eventId },
      update: {},
    });
    this.analytics.record({ eventId, userId, action: "SAVE" });
    void this.friendMatch.onInterest(userId, eventId).catch(() => undefined);
  }

  async markGoing(userId: string, eventId: string): Promise<void> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, status: true, registrationMode: true, ownerId: true } });
    if (!event) throw new ResourceNotFoundException("Event not found");
    if (event.status !== "PUBLISHED") throw new ApiException("VALIDATION_ERROR", "This event isn't open", 400);
    // Events registered on Kiro have their own registration (it already means "going").
    if (event.registrationMode !== "EXTERNAL") throw new ApiException("VALIDATION_ERROR", "Register for this event instead", 400);

    const existing = await this.prisma.eventIntent.findUnique({ where: { userId_eventId: { userId, eventId } }, select: { id: true } });
    if (existing) return;
    await this.prisma.eventIntent.create({ data: { userId, eventId } });
    this.analytics.record({ eventId, userId, action: "SAVE" });
    // The match first, so a friend who wants the same event hears "It's a match!" instead of also "friend is going".
    void this.friendMatch
      .onInterest(userId, eventId)
      .catch(() => undefined)
      .then(() => this.notifications.notifyFriendsOfGoing(userId, eventId))
      .catch(() => undefined);
  }

  async unmarkGoing(userId: string, eventId: string): Promise<void> {
    await this.prisma.eventIntent.deleteMany({ where: { userId, eventId } });
  }

  async unsaveEvent(userId: string, eventId: string): Promise<void> {
    await this.prisma.savedEvent.deleteMany({ where: { userId, eventId } });
    this.analytics.record({ eventId, userId, action: "UNSAVE" });
  }

  /** "Мої → Збережені" (UX §5). */
  async listSaved(userId: string, query: CursorPageQuery): Promise<CursorPage<EventCard & { social: SocialProof }>> {
    const limit = Math.min(query.limit ?? PAGINATION.defaultLimit, PAGINATION.maxLimit);

    const saved = await this.prisma.savedEvent.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: { event: { include: EVENT_CARD_INCLUDE } },
    });

    const hasMore = saved.length > limit;
    const page = hasMore ? saved.slice(0, limit) : saved;

    return {
      items: await this.socialProof.attach(
        page.map((s) => s.event),
        userId,
      ),
      nextCursor: hasMore ? page[page.length - 1]!.id : null,
      hasMore,
    };
  }

  async getPreferences(userId: string) {
    const preferences = await this.prisma.userPreferences.findUnique({ where: { userId } });
    if (!preferences) throw new ResourceNotFoundException("Preferences not found");
    return preferences;
  }

  async updatePreferences(userId: string, dto: UpdateDiscoveryPreferencesDto) {
    return this.prisma.userPreferences.update({ where: { userId }, data: dto });
  }

  /** §7 "Час": ranges like morning/day/evening/night. Evaluated in the event timezone; from > to wraps past midnight. */
  private startsInHourWindow(startsAt: Date | null, from: number | undefined, to: number | undefined, timezone: string): boolean {
    if (from == null || to == null || !startsAt) return true;
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: timezone || "Europe/Kyiv" }).format(startsAt),
    );
    return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
  }

  private buildFeedWhere(
    query: DiscoveryQueryDto,
    excludedEventIds: string[],
    now: Date,
  ): Prisma.EventWhereInput {
    return {
      ...buildPublicEventWhere(query, now),
      id: excludedEventIds.length ? { notIn: excludedEventIds } : undefined,
    };
  }

  /**
   * §58 — deterministic rule-based score, weights from `@kiro/config`
   * (never hardcoded ML). "preferred X" bonuses come from the user's saved
   * defaults (`UserPreferences`), not from the request's own filter params —
   * a hard filter already guarantees 100% of results match it, so scoring
   * against the *same* params would be a no-op; scoring against the user's
   * standing profile preferences lets an unfiltered feed still be relevant.
   *
   * Popularity and availability (§58) need registration counts, which don't
   * exist until Phase 4 (registrations) — both contribute 0 for now.
   */
  private scoreEvent(
    event: Pick<EventCard, "cityId" | "districtId" | "categoryId" | "startsAt" | "createdAt" | "capacity" | "priceType" | "price"> & { registrationMode?: string },
    preferences: {
      preferredCityId: string | null;
      preferredDistrictIds: string[];
      preferredCategoryIds: string[];
      maxBudget?: Prisma.Decimal | null;
      freeOnly?: boolean;
    } | null,
    now: Date,
    signal?: { registered: number; friends: number },
    isProOwner = false,
  ): number {
    let score = 0;
    // Feed priority is a paid-tier perk — flat bonus, not stacked with any other signal.
    if (isProOwner) score += DISCOVERY_RANKING_WEIGHTS.proSubscriberBoost;

    // §58 popularity (log-scaled so a handful of sign-ups matters, hundreds don't dominate) and remaining spots.
    const registered = signal?.registered ?? 0;
    score += Math.min(DISCOVERY_RANKING_WEIGHTS.popularEventMax, Math.log2(1 + registered) * 3);
    if (event.capacity != null && registered < event.capacity) score += DISCOVERY_RANKING_WEIGHTS.availabilityBonus;
    // §34 social signal: each friend going adds a bonus, capped.
    score += Math.min(DISCOVERY_RANKING_WEIGHTS.friendsGoingMax, (signal?.friends ?? 0) * DISCOVERY_RANKING_WEIGHTS.friendsGoingPerFriend);
    // Budget fit: free events always fit; paid ones fit within the user's stated max budget.
    // A DONATION event costs nothing to attend, so it fits a budget / "free only" preference like a free one.
    const entryIsFree = event.priceType === "FREE" || event.priceType === "DONATION";
    // Taste signal from real swipes: free / registered-on-Kiro events up, expensive externally-ticketed shows down.
    if (entryIsFree) score += DISCOVERY_RANKING_WEIGHTS.freeEntry;
    if (event.registrationMode === "INTERNAL") score += DISCOVERY_RANKING_WEIGHTS.internalRegistration;
    if (event.registrationMode === "EXTERNAL" && !entryIsFree && event.price != null && Number(event.price) >= DISCOVERY_RANKING_WEIGHTS.expensiveExternalFromPrice) {
      score += DISCOVERY_RANKING_WEIGHTS.expensiveExternalPenalty;
    }
    if (preferences?.freeOnly ? entryIsFree : preferences?.maxBudget != null && (entryIsFree || (event.price != null && Number(event.price) <= Number(preferences.maxBudget)))) {
      score += DISCOVERY_RANKING_WEIGHTS.budgetFit;
    }

    if (preferences?.preferredCityId && event.cityId === preferences.preferredCityId) {
      score += DISCOVERY_RANKING_WEIGHTS.preferredCity;
    }
    if (event.districtId && preferences?.preferredDistrictIds.includes(event.districtId)) {
      score += DISCOVERY_RANKING_WEIGHTS.preferredDistrict;
    }
    if (event.categoryId && preferences?.preferredCategoryIds.includes(event.categoryId)) {
      score += DISCOVERY_RANKING_WEIGHTS.preferredCategory;
    }
    if (event.startsAt) {
      const daysUntil = Math.max(0, (event.startsAt.getTime() - now.getTime()) / DAY_MS);
      score += Math.max(0, DISCOVERY_RANKING_WEIGHTS.dateProximityMax - daysUntil);
    }
    const daysSinceCreated = Math.max(0, (now.getTime() - event.createdAt.getTime()) / DAY_MS);
    score += Math.max(0, DISCOVERY_RANKING_WEIGHTS.freshEventMax - daysSinceCreated);

    return score;
  }

  /** Events by people the viewer blocked, or who blocked the viewer, never surface in the feed. */
  private async getBlockedUserIds(userId: string | undefined): Promise<string[]> {
    if (!userId) return [];
    const rows = await this.prisma.userBlock.findMany({
      where: { OR: [{ blockerId: userId }, { blockedUserId: userId }] },
      select: { blockerId: true, blockedUserId: true },
    });
    return rows.map((r) => (r.blockerId === userId ? r.blockedUserId : r.blockerId));
  }

  /** Active-registration counts and how many of the viewer's friends are going, for every candidate in two queries. */
  private async loadRankingSignals(eventIds: string[], userId: string | undefined): Promise<Map<string, { registered: number; friends: number }>> {
    const result = new Map<string, { registered: number; friends: number }>();
    if (eventIds.length === 0) return result;
    const counts = await this.prisma.registration.groupBy({
      by: ["eventId"],
      where: { eventId: { in: eventIds }, status: { in: ["REGISTERED", "PAYMENT_PENDING", "CONFIRMED"] } },
      _count: { _all: true },
    });
    for (const row of counts) result.set(row.eventId, { registered: row._count._all, friends: 0 });
    const presets = await this.prisma.event.findMany({ where: { id: { in: eventIds }, presetParticipants: { gt: 0 } }, select: { id: true, presetParticipants: true } });
    for (const p of presets) {
      const entry = result.get(p.id) ?? { registered: 0, friends: 0 };
      entry.registered += p.presetParticipants;
      result.set(p.id, entry);
    }

    if (userId) {
      const friendships = await this.prisma.friendship.findMany({
        where: { status: "ACCEPTED", OR: [{ requesterId: userId }, { addresseeId: userId }] },
        select: { requesterId: true, addresseeId: true },
      });
      const friendIds = friendships.map((f) => (f.requesterId === userId ? f.addresseeId : f.requesterId));
      if (friendIds.length > 0) {
        const friendRows = await this.prisma.registration.groupBy({
          by: ["eventId"],
          where: { eventId: { in: eventIds }, userId: { in: friendIds }, status: { in: ["REGISTERED", "PAYMENT_PENDING", "CONFIRMED"] } },
          _count: { _all: true },
        });
        for (const row of friendRows) {
          const entry = result.get(row.eventId) ?? { registered: 0, friends: 0 };
          entry.friends = row._count._all;
          result.set(row.eventId, entry);
        }
      }
    }
    return result;
  }

  /** Which of these event owners currently hold a PRO subscription (feed-priority perk). */
  private async loadProOwnerIds(ownerIds: string[]): Promise<Set<string>> {
    if (ownerIds.length === 0) return new Set();
    const owners = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ownerIds)] }, subscriptionTier: "PRO" },
      select: { id: true },
    });
    return new Set(owners.map((o) => o.id));
  }

  private async getRecentlyPassedEventIds(userId: string | undefined): Promise<string[]> {
    if (!userId) return [];

    const cooldownDays = await this.getFeedPassCooldownDays();
    const cutoff = new Date(Date.now() - cooldownDays * DAY_MS);

    const passes = await this.prisma.eventInteraction.findMany({
      where: { userId, interaction: "PASS", createdAt: { gte: cutoff } },
      select: { eventId: true },
      distinct: ["eventId"],
    });
    return passes.map((p) => p.eventId);
  }

  private async getFeedPassCooldownDays(): Promise<number> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { key: SystemSettingKey.FEED_PASS_COOLDOWN_DAYS },
    });
    const value = setting?.valueJson;
    return typeof value === "number"
      ? value
      : (SYSTEM_SETTING_DEFAULTS[SystemSettingKey.FEED_PASS_COOLDOWN_DAYS] as number);
  }
}
