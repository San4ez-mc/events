import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import { ApiException } from "../common/exceptions/api.exception";
import { InvitesService } from "../invites/invites.service";
import type { EnvConfig } from "../config/env.validation";
import { renderPlansImage, type PlanItem } from "./plans-image.render";

const DAY_MS = 86_400_000;
const ACTIVE_REGISTRATION = ["PENDING", "REGISTERED", "CONFIRMED", "PAYMENT_PENDING", "WAITLISTED"] as const;

/** "Мої плани" story image: the person's next events (registered, "Я піду", saved) plus their invitation link. */
@Injectable()
export class PlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invites: InvitesService,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  /** Up to 6 upcoming published events the person wants, soonest first: the next 2 weeks, or the next ones if none. */
  async upcoming(userId: string, now = new Date()): Promise<PlanItem[]> {
    const where = {
      status: "PUBLISHED" as const,
      startsAt: { gte: now },
      OR: [
        { registrations: { some: { userId, status: { in: [...ACTIVE_REGISTRATION] } } } },
        { intents: { some: { userId } } },
        { savedBy: { some: { userId } } },
      ],
    };
    const select = { title: true, startsAt: true, format: true, city: { select: { nameUk: true } } } as const;
    let events = await this.prisma.event.findMany({ where: { ...where, startsAt: { gte: now, lte: new Date(now.getTime() + 14 * DAY_MS) } }, orderBy: { startsAt: "asc" }, take: 6, select });
    if (events.length === 0) events = await this.prisma.event.findMany({ where, orderBy: { startsAt: "asc" }, take: 6, select });
    return events.map((e) => ({ title: e.title, startsAt: e.startsAt!, place: e.format === "ONLINE" ? "Онлайн" : (e.city?.nameUk ?? null) }));
  }

  async image(userId: string): Promise<Buffer> {
    const items = await this.upcoming(userId);
    if (items.length === 0) throw new ApiException("NO_PLANS", "Save or register for an event first", 400);
    const code = await this.invites.ensureCode(userId);
    const link = `${this.config.get("APP_URL", { infer: true }).replace(/\/$/, "")}/r/${code}`;
    return renderPlansImage(items, link);
  }
}
