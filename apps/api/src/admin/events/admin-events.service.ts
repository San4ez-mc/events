import { Injectable } from "@nestjs/common";
import { PAGINATION } from "@kiro/config";
import type { CursorPage } from "@kiro/types";
import { PrismaService } from "../../prisma/prisma.service";
import { ResourceNotFoundException } from "../../common/exceptions/common-exceptions";
import type { AdminListEventsDto } from "../dto/admin-list-events.dto";

interface EventStats {
  impressions: number;
  views: number;
  saves: number;
  shares: number;
  ticketClicks: number;
  registrations: number;
}
const EMPTY_STATS: EventStats = { impressions: 0, views: 0, saves: 0, shares: 0, ticketClicks: 0, registrations: 0 };

/** §72/§74 — the admin's view of every event, any status/owner. */
@Injectable()
export class AdminEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: AdminListEventsDto): Promise<CursorPage<unknown>> {
    const limit = Math.min(query.limit ?? PAGINATION.defaultLimit, PAGINATION.maxLimit);
    const events = await this.prisma.event.findMany({
      where: {
        status: query.status,
        ...(query.search ? { title: { contains: query.search, mode: "insensitive" } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        media: { orderBy: { sortOrder: "asc" }, take: 1 },
        owner: { select: { id: true, name: true, nickname: true, email: true } },
      },
    });
    const hasMore = events.length > limit;
    const page = hasMore ? events.slice(0, limit) : events;
    const stats = await this.statsFor(page.map((e) => e.id));
    const items = page.map((e) => ({ ...e, stats: stats.get(e.id) ?? EMPTY_STATS }));
    return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null, hasMore };
  }

  /** Counters shown beside each event: card shows, opens, saves, shares, ticket-button clicks and sign-ups. */
  private async statsFor(eventIds: string[]): Promise<Map<string, EventStats>> {
    const result = new Map<string, EventStats>();
    if (!eventIds.length) return result;
    const get = (id: string) => {
      let s = result.get(id);
      if (!s) result.set(id, (s = { ...EMPTY_STATS }));
      return s;
    };
    const [actions, saved, registrations] = await Promise.all([
      this.prisma.eventAnalyticsEvent.groupBy({ by: ["eventId", "action"], where: { eventId: { in: eventIds }, action: { in: ["IMPRESSION", "VIEW", "SHARE", "PAYMENT_LINK_CLICK"] } }, _count: true }),
      this.prisma.savedEvent.groupBy({ by: ["eventId"], where: { eventId: { in: eventIds } }, _count: true }),
      this.prisma.registration.groupBy({ by: ["eventId"], where: { eventId: { in: eventIds }, status: { notIn: ["CANCELLED", "REJECTED"] } }, _count: true }),
    ]);
    for (const row of actions) {
      const s = get(row.eventId);
      if (row.action === "IMPRESSION") s.impressions = row._count;
      else if (row.action === "VIEW") s.views = row._count;
      else if (row.action === "SHARE") s.shares = row._count;
      else if (row.action === "PAYMENT_LINK_CLICK") s.ticketClicks = row._count;
    }
    for (const row of saved) get(row.eventId).saves = row._count;
    for (const row of registrations) get(row.eventId).registrations = row._count;
    return result;
  }

  async getOne(eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: {
        media: { orderBy: { sortOrder: "asc" } },
        category: true,
        city: true,
        district: true,
        owner: { select: { id: true, name: true, nickname: true, email: true } },
      },
    });
    if (!event) throw new ResourceNotFoundException("Event not found");
    return event;
  }
}
