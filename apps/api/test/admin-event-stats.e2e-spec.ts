import { ConfigService } from "@nestjs/config";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/bootstrap";
import { PrismaService } from "../src/prisma/prisma.service";
import type { EnvConfig } from "../src/config/env.validation";

/** The admin events list carries each event's counters: impressions, opens, saves, shares, ticket clicks, sign-ups. */
describe("Admin event stats (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const prefix = "e2e-evstats-";

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(ConfigService<EnvConfig, true>));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    const mine = { email: { startsWith: prefix } };
    await prisma.eventAnalyticsEvent.deleteMany({ where: { event: { owner: mine } } });
    await prisma.savedEvent.deleteMany({ where: { user: mine } });
    await prisma.event.deleteMany({ where: { owner: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  it("counts what happened to each event, and zeros for an event nobody touched", async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const admin = await prisma.user.create({ data: { email: `${prefix}admin-${stamp}@example.com`, passwordHash: "x", name: "Admin", role: "ADMIN" } });
    const login = await request(app.getHttpServer()).post("/api/v1/auth/register").send({ email: `${prefix}org-${stamp}@example.com`, password: "Str0ngPass", name: "Org" }).expect(201);
    const organizerId = login.body.user.id as string;
    await prisma.user.update({ where: { id: organizerId }, data: { role: "ADMIN" } });
    const category = await prisma.category.findUniqueOrThrow({ where: { slug: "sport" } });
    const base = { ownerId: organizerId, description: "A fixture.", categoryId: category.id, format: "OFFLINE" as const, visibility: "PUBLIC" as const, status: "PUBLISHED" as const, priceType: "FREE" as const, startsAt: new Date(Date.now() + 5 * 86_400_000) };
    const busy = await prisma.event.create({ data: { ...base, title: `Busy ${stamp}`, slug: `${prefix}busy-${stamp}` } });
    const quiet = await prisma.event.create({ data: { ...base, title: `Quiet ${stamp}`, slug: `${prefix}quiet-${stamp}` } });
    const actions = ["IMPRESSION", "IMPRESSION", "IMPRESSION", "VIEW", "VIEW", "SHARE", "PAYMENT_LINK_CLICK"] as const;
    await prisma.eventAnalyticsEvent.createMany({ data: actions.map((action) => ({ eventId: busy.id, action })) });
    await prisma.savedEvent.create({ data: { userId: admin.id, eventId: busy.id } });

    const res = await request(app.getHttpServer()).get("/api/v1/admin/events").set("Authorization", `Bearer ${login.body.accessToken}`).query({ limit: 50 }).expect(200);
    const byId = new Map<string, { stats: Record<string, number> }>(res.body.items.map((e: { id: string; stats: Record<string, number> }) => [e.id, e]));
    expect(byId.get(busy.id)!.stats).toEqual({ impressions: 3, views: 2, saves: 1, shares: 1, ticketClicks: 1, registrations: 0 });
    expect(byId.get(quiet.id)!.stats).toEqual({ impressions: 0, views: 0, saves: 0, shares: 0, ticketClicks: 0, registrations: 0 });
  });
});
