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

  it("without a plan there are no lifts", async () => {
    const { token } = await registerUser();
    const eventId = await createPublishedEvent(token);
    const mine = await request(app.getHttpServer()).get("/api/v1/boosts/mine").set("Authorization", `Bearer ${token}`).expect(200);
    expect(mine.body).toMatchObject({ tier: null, limit: 0, used: 0, remaining: 0, boosts: [] });
    const res = await request(app.getHttpServer()).post(`/api/v1/boosts/${eventId}`).set("Authorization", `Bearer ${token}`).expect(403);
    expect(res.body.error.code).toBe("SUBSCRIPTION_REQUIRED");
  });

  it("Starter lifts one event a month; it leads the feed and search with the TOP mark", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionTier: "STARTER", subscriptionExpiresAt: null } });
    const title = `Boosted pottery ${Date.now()}`;
    const lifted = await createPublishedEvent(token, { title, startsAt: new Date(Date.now() + 30 * 86_400_000).toISOString() });
    const other = await createPublishedEvent(token, { title: "Not lifted" });

    const res = await request(app.getHttpServer()).post(`/api/v1/boosts/${lifted}`).set("Authorization", `Bearer ${token}`).expect(201);
    expect(res.body).toMatchObject({ tier: "STARTER", limit: 1, used: 1, remaining: 0 });
    expect(res.body.boosts[0]).toMatchObject({ eventId: lifted, active: true });
    const hours = (new Date(res.body.boosts[0].endsAt).getTime() - new Date(res.body.boosts[0].startsAt).getTime()) / 3_600_000;
    expect(Math.round(hours)).toBe(72);

    const again = await request(app.getHttpServer()).post(`/api/v1/boosts/${lifted}`).set("Authorization", `Bearer ${token}`).expect(409);
    expect(again.body.error.code).toBe("EVENT_ALREADY_BOOSTED");
    const second = await request(app.getHttpServer()).post(`/api/v1/boosts/${other}`).set("Authorization", `Bearer ${token}`).expect(403);
    expect(second.body.error.code).toBe("BOOST_LIMIT_REACHED");

    const feed = await request(app.getHttpServer()).get("/api/v1/discovery").query({ cityIds: kyivCityId }).expect(200);
    expect(feed.body.items[0]).toMatchObject({ id: lifted, isTop: true });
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
    expect(lvivFeed.body.items[0]).toMatchObject({ id: lvivEvent, isTop: true });
  });

  it("only the owner can lift an event", async () => {
    const owner = await registerUser();
    const eventId = await createPublishedEvent(owner.token);
    const stranger = await registerUser();
    await prisma.user.update({ where: { id: stranger.userId }, data: { subscriptionTier: "PRO", subscriptionExpiresAt: null } });
    await request(app.getHttpServer()).post(`/api/v1/boosts/${eventId}`).set("Authorization", `Bearer ${stranger.token}`).expect(404);
  });
});
