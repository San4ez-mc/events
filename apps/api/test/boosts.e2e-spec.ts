import { ConfigService } from "@nestjs/config";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/bootstrap";
import { PrismaService } from "../src/prisma/prisma.service";
import type { EnvConfig } from "../src/config/env.validation";

/** "Підняти в ТОП": the paid-plan allowance, and TOP events in the feed and search. */
describe("Boosts (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const testEmailPrefix = "e2e-boosts-";
  let sportCategoryId: string;
  let kyivCityId: string;
  let lvivCityId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(ConfigService<EnvConfig, true>));
    await app.init();
    prisma = app.get(PrismaService);
    sportCategoryId = (await prisma.category.findUniqueOrThrow({ where: { slug: "sport" } })).id;
    kyivCityId = (await prisma.city.findUniqueOrThrow({ where: { slug: "kyiv" } })).id;
    lvivCityId = (await prisma.city.findUniqueOrThrow({ where: { slug: "lviv" } })).id;
  });

  afterAll(async () => {
    await prisma.friendMatch.deleteMany({ where: { event: { owner: { email: { startsWith: testEmailPrefix } } } } });
    await prisma.notification.deleteMany({ where: { user: { email: { startsWith: testEmailPrefix } } } });
    await prisma.savedEvent.deleteMany({ where: { user: { email: { startsWith: testEmailPrefix } } } });
    await prisma.friendship.deleteMany({ where: { requester: { email: { startsWith: testEmailPrefix } } } });
    await prisma.user.updateMany({ where: { email: { startsWith: testEmailPrefix } }, data: { referredById: null } });
    await prisma.eventBoost.deleteMany({ where: { user: { email: { startsWith: testEmailPrefix } } } });
    await prisma.listingCreditLedger.deleteMany({ where: { user: { email: { startsWith: testEmailPrefix } } } });
    await prisma.event.deleteMany({ where: { owner: { email: { startsWith: testEmailPrefix } } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: testEmailPrefix } } });
    await app.close();
  });

  async function registerUser(): Promise<{ token: string; userId: string }> {
    const res = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({
        email: `${testEmailPrefix}${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
        password: "Str0ngPass",
        name: "Boost Tester",
      })
      .expect(201);
    return { token: res.body.accessToken, userId: res.body.user.id };
  }

  async function createPublishedEvent(
    token: string,
    overrides: {
      title?: string;
      categoryId?: string;
      cityId?: string;
      startsAt?: string;
      priceType?: "FREE" | "PAID";
      price?: number;
      format?: "OFFLINE" | "ONLINE";
      onlineUrl?: string;
    } = {},
  ): Promise<string> {
    await request(app.getHttpServer())
      .post("/api/v1/credits/claim-free")
      .set("Authorization", `Bearer ${token}`);

    const created = await request(app.getHttpServer())
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${token}`)
      .send({ title: overrides.title ?? "Boost Fixture Event" })
      .expect(201);
    const eventId = created.body.id;

    const format = overrides.format ?? "OFFLINE";
    await request(app.getHttpServer())
      .patch(`/api/v1/events/${eventId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        description: "A perfectly normal description.",
        categoryId: overrides.categoryId ?? sportCategoryId,
        format,
        cityId: format === "OFFLINE" ? (overrides.cityId ?? kyivCityId) : undefined,
        onlineUrl: format === "ONLINE" ? (overrides.onlineUrl ?? "https://example.com/stream") : undefined,
        startsAt: overrides.startsAt ?? new Date(Date.now() + 7 * 86_400_000).toISOString(),
        priceType: overrides.priceType ?? "FREE",
        price: overrides.priceType === "PAID" ? (overrides.price ?? 100) : undefined,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/events/${eventId}/publish`)
      .set("Authorization", `Bearer ${token}`)
      .expect(201);

    return eventId;
  }

  it("without a plan the first lift is free, the next one needs a plan", async () => {
    const { token, userId } = await registerUser();
    const eventId = await createPublishedEvent(token);
    const second = await createPublishedEvent(token);
    const mine = await request(app.getHttpServer()).get("/api/v1/boosts/mine").set("Authorization", `Bearer ${token}`).expect(200);
    expect(mine.body).toMatchObject({ tier: null, limit: 0, used: 0, remaining: 0, firstFree: true, boosts: [] });

    const lifted = await request(app.getHttpServer()).post(`/api/v1/boosts/${eventId}`).set("Authorization", `Bearer ${token}`).expect(201);
    expect(lifted.body).toMatchObject({ firstFree: false, used: 0, bonus: { used: 0 } });
    expect(lifted.body.boosts[0]).toMatchObject({ eventId, active: true });
    const res = await request(app.getHttpServer()).post(`/api/v1/boosts/${second}`).set("Authorization", `Bearer ${token}`).expect(403);
    expect(res.body.error.code).toBe("SUBSCRIPTION_REQUIRED");

    // Subscribing the same month still gives the plan's whole allowance.
    await prisma.user.update({ where: { id: userId }, data: { subscriptionTier: "STARTER", subscriptionExpiresAt: null } });
    const paid = await request(app.getHttpServer()).post(`/api/v1/boosts/${second}`).set("Authorization", `Bearer ${token}`).expect(201);
    expect(paid.body).toMatchObject({ limit: 1, used: 1, remaining: 0, firstFree: false });
  });

  it("Starter lifts one event a month; it leads the feed and search with the TOP mark", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionTier: "STARTER", subscriptionExpiresAt: null } });
    const title = `Boosted pottery ${Date.now()}`;
    const lifted = await createPublishedEvent(token, { title, startsAt: new Date(Date.now() + 30 * 86_400_000).toISOString() });
    const other = await createPublishedEvent(token, { title: "Not lifted" });

    const res = await request(app.getHttpServer()).post(`/api/v1/boosts/${lifted}`).set("Authorization", `Bearer ${token}`).expect(201);
    expect(res.body).toMatchObject({ tier: "STARTER", limit: 1, used: 1, remaining: 0, firstFree: false });
    expect(res.body.boosts[0]).toMatchObject({ eventId: lifted, active: true });
    const hours = (new Date(res.body.boosts[0].endsAt).getTime() - new Date(res.body.boosts[0].startsAt).getTime()) / 3_600_000;
    expect(Math.round(hours)).toBe(72);

    const again = await request(app.getHttpServer()).post(`/api/v1/boosts/${lifted}`).set("Authorization", `Bearer ${token}`).expect(409);
    expect(again.body.error.code).toBe("EVENT_ALREADY_BOOSTED");
    const second = await request(app.getHttpServer()).post(`/api/v1/boosts/${other}`).set("Authorization", `Bearer ${token}`).expect(403);
    expect(second.body.error.code).toBe("BOOST_LIMIT_REACHED");

    const feed = await request(app.getHttpServer()).get("/api/v1/discovery").query({ cityIds: kyivCityId }).expect(200);
    // In a TOP slot (1st, 4th, 7th...; other TOP events in the database may take turns with it).
    const at = feed.body.items.findIndex((e: { id: string }) => e.id === lifted);
    expect(at % 3).toBe(0);
    expect(feed.body.items[at]).toMatchObject({ id: lifted, isTop: true });
    expect(feed.body.items.find((e: { id: string }) => e.id === other)?.isTop).toBe(false);

    const search = await request(app.getHttpServer()).get("/api/v1/search").query({ q: title }).expect(200);
    expect(search.body.items[0]).toMatchObject({ id: lifted, isTop: true });
  });

  it("a TOP event from another city is not put in a viewer's TOP slots", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionTier: "PRO", subscriptionExpiresAt: null } });
    const lvivEvent = await createPublishedEvent(token, { cityId: lvivCityId, categoryId: sportCategoryId });
    await request(app.getHttpServer()).post(`/api/v1/boosts/${lvivEvent}`).set("Authorization", `Bearer ${token}`).expect(201);

    // A viewer whose city is Kyiv (no city filter) still sees it, but as an ordinary card.
    const viewer = await registerUser();
    await prisma.userPreferences.updateMany({ where: { userId: viewer.userId }, data: { preferredCityId: kyivCityId } });
    const kyivFeed = await request(app.getHttpServer()).get("/api/v1/discovery").query({ limit: 50 }).set("Authorization", `Bearer ${viewer.token}`).expect(200);
    const seen = kyivFeed.body.items.find((e: { id: string }) => e.id === lvivEvent);
    if (seen) expect(seen.isTop).toBe(false);
    const lvivFeed = await request(app.getHttpServer()).get("/api/v1/discovery").query({ cityIds: lvivCityId }).expect(200);
    const lvivAt = lvivFeed.body.items.findIndex((e: { id: string }) => e.id === lvivEvent);
    expect(lvivAt % 3).toBe(0);
    expect(lvivFeed.body.items[lvivAt]).toMatchObject({ id: lvivEvent, isTop: true });
  });

  it("only the owner can lift an event", async () => {
    const owner = await registerUser();
    const eventId = await createPublishedEvent(owner.token);
    const stranger = await registerUser();
    await prisma.user.update({ where: { id: stranger.userId }, data: { subscriptionTier: "PRO", subscriptionExpiresAt: null } });
    await request(app.getHttpServer()).post(`/api/v1/boosts/${eventId}`).set("Authorization", `Bearer ${stranger.token}`).expect(404);
  });

  it("three invited organizers earn a bonus lift that needs no plan", async () => {
    const inviter = await registerUser();
    const event = await createPublishedEvent(inviter.token);
    const before = await request(app.getHttpServer()).get("/api/v1/boosts/mine").set("Authorization", `Bearer ${inviter.token}`).expect(200);
    expect(before.body.bonus).toMatchObject({ invitedOrganizers: 0, earned: 0, left: 0, toNext: 3 });

    for (let i = 0; i < 3; i++) {
      const invited = await registerUser();
      await prisma.user.update({ where: { id: invited.userId }, data: { referredById: inviter.userId } });
      await createPublishedEvent(invited.token);
    }
    const mine = await request(app.getHttpServer()).get("/api/v1/boosts/mine").set("Authorization", `Bearer ${inviter.token}`).expect(200);
    expect(mine.body).toMatchObject({ tier: null, limit: 0, bonus: { invitedOrganizers: 3, earned: 1, left: 1, toNext: 3 } });

    // The free first lift goes before the earned one.
    const free = await request(app.getHttpServer()).post(`/api/v1/boosts/${await createPublishedEvent(inviter.token)}`).set("Authorization", `Bearer ${inviter.token}`).expect(201);
    expect(free.body.bonus).toMatchObject({ used: 0, left: 1 });
    const lifted = await request(app.getHttpServer()).post(`/api/v1/boosts/${event}`).set("Authorization", `Bearer ${inviter.token}`).expect(201);
    expect(lifted.body.bonus).toMatchObject({ used: 1, left: 0 });
    expect(lifted.body.used).toBe(0);
    const other = await createPublishedEvent(inviter.token);
    const res = await request(app.getHttpServer()).post(`/api/v1/boosts/${other}`).set("Authorization", `Bearer ${inviter.token}`).expect(403);
    expect(res.body.error.code).toBe("SUBSCRIPTION_REQUIRED");
  });

  it("two friends who both save an event are told once that it's a match", async () => {
    const organizer = await registerUser();
    const eventId = await createPublishedEvent(organizer.token, { title: "Match night" });
    const a = await registerUser();
    const b = await registerUser();
    await prisma.friendship.create({ data: { requesterId: a.userId, addresseeId: b.userId, status: "ACCEPTED" } });

    await request(app.getHttpServer()).post(`/api/v1/discovery/${eventId}/save`).set("Authorization", `Bearer ${a.token}`).expect(204);
    await request(app.getHttpServer()).post(`/api/v1/discovery/${eventId}/save`).set("Authorization", `Bearer ${b.token}`).expect(204);
    const matchesFor = async (userId: string) => {
      for (let i = 0; i < 20; i++) {
        const rows = await prisma.notification.findMany({ where: { userId, type: "FRIEND_MATCH" } });
        if (rows.length > 0) return rows;
        await new Promise((r) => setTimeout(r, 100));
      }
      return [];
    };
    const forA = await matchesFor(a.userId);
    const forB = await matchesFor(b.userId);
    expect(forA).toHaveLength(1);
    expect(forB).toHaveLength(1);
    expect(forA[0]!.body).toContain("Match night");
    expect(forA[0]!.payloadJson).toMatchObject({ eventId, friendId: b.userId });

    // Saving again (or pressing "Я піду" afterwards) does not repeat it.
    await request(app.getHttpServer()).post(`/api/v1/discovery/${eventId}/save`).set("Authorization", `Bearer ${b.token}`).expect(204);
    await new Promise((r) => setTimeout(r, 500));
    expect(await prisma.notification.count({ where: { userId: a.userId, type: "FRIEND_MATCH" } })).toBe(1);
  });

  it("draws the plans story image for someone with plans, and says so when there are none", async () => {
    const organizer = await registerUser();
    const eventId = await createPublishedEvent(organizer.token, { title: "Plans fixture" });
    const viewer = await registerUser();
    const none = await request(app.getHttpServer()).get("/api/v1/plans/image").set("Authorization", `Bearer ${viewer.token}`).expect(400);
    expect(none.body.error.code).toBe("NO_PLANS");
    await request(app.getHttpServer()).post(`/api/v1/discovery/${eventId}/save`).set("Authorization", `Bearer ${viewer.token}`).expect(204);
    const image = await request(app.getHttpServer()).get("/api/v1/plans/image").set("Authorization", `Bearer ${viewer.token}`).expect(200);
    expect(image.headers["content-type"]).toContain("image/jpeg");
    expect(image.body.length).toBeGreaterThan(10_000);
  });
});
