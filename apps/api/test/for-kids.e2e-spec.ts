import { ConfigService } from "@nestjs/config";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/bootstrap";
import { PrismaService } from "../src/prisma/prisma.service";
import type { EnvConfig } from "../src/config/env.validation";

/** The "Для дітей" mark: set by the organizer, and the filter on the feed and in search. */
describe("For kids (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const prefix = "e2e-forkids-";

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(ConfigService<EnvConfig, true>));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    const mine = { email: { startsWith: prefix } };
    await prisma.notification.deleteMany({ where: { user: mine } });
    await prisma.listingCreditLedger.deleteMany({ where: { user: mine } });
    await prisma.event.deleteMany({ where: { owner: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  async function organizer(): Promise<string> {
    const res = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: `${prefix}${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, password: "Str0ngPass", name: "Kids Organizer" })
      .expect(201);
    await request(app.getHttpServer()).post("/api/v1/credits/claim-free").set("Authorization", `Bearer ${res.body.accessToken}`);
    return res.body.accessToken;
  }

  async function publish(token: string, title: string, extra: Record<string, unknown>, categorySlug = "sport"): Promise<string> {
    const auth = { Authorization: `Bearer ${token}` };
    const created = await request(app.getHttpServer()).post("/api/v1/events").set(auth).send({ title }).expect(201);
    const category = await prisma.category.findUniqueOrThrow({ where: { slug: categorySlug } });
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: "kyiv" } });
    await request(app.getHttpServer())
      .patch(`/api/v1/events/${created.body.id}`)
      .set(auth)
      .send({ description: "A perfectly normal description.", categoryId: category.id, format: "OFFLINE", cityId: city.id, startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), priceType: "FREE", ...extra })
      .expect(200);
    await request(app.getHttpServer()).post(`/api/v1/events/${created.body.id}/publish`).set(auth).expect(201);
    return created.body.id;
  }

  it("the filter takes events marked for kids and events in the kids category, and nothing else", async () => {
    const token = await organizer();
    const marked = await publish(token, "Marked for kids", { forKids: true });
    const inCategory = await publish(token, "Kids category event", {}, "kids");
    const ordinary = await publish(token, "Ordinary evening", {});
    const kyiv = (await prisma.city.findUniqueOrThrow({ where: { slug: "kyiv" } })).id;

    const feed = await request(app.getHttpServer()).get("/api/v1/discovery").query({ forKids: "true", cityIds: kyiv, limit: 50 }).expect(200);
    const ids = feed.body.items.map((e: { id: string }) => e.id);
    expect(ids).toContain(marked);
    expect(ids).toContain(inCategory);
    expect(ids).not.toContain(ordinary);

    const all = await request(app.getHttpServer()).get("/api/v1/discovery").query({ cityIds: kyiv, limit: 50 }).expect(200);
    expect(all.body.items.map((e: { id: string }) => e.id)).toContain(ordinary);

    const search = await request(app.getHttpServer()).get("/api/v1/search").query({ q: "evening", forKids: "true" }).expect(200);
    expect(search.body.items.map((e: { id: string }) => e.id)).not.toContain(ordinary);
    const searchKids = await request(app.getHttpServer()).get("/api/v1/search").query({ q: "Marked for kids", forKids: "true" }).expect(200);
    expect(searchKids.body.items.map((e: { id: string }) => e.id)).toContain(marked);
  });

  it("is stored on the event, and 18+ turns it off", async () => {
    const token = await organizer();
    const auth = { Authorization: `Bearer ${token}` };
    const id = await publish(token, "Kids then adults", { forKids: true });
    const saved = await request(app.getHttpServer()).get(`/api/v1/events/${id}`).set(auth).expect(200);
    expect(saved.body.forKids).toBe(true);

    await request(app.getHttpServer()).patch(`/api/v1/events/${id}`).set(auth).send({ ageRestriction: 18 }).expect(200);
    const after = await request(app.getHttpServer()).get(`/api/v1/events/${id}`).set(auth).expect(200);
    expect(after.body).toMatchObject({ forKids: false, ageRestriction: 18 });
  });
});
