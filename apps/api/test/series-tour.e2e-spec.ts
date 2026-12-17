import { ConfigService } from "@nestjs/config";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/bootstrap";
import { PrismaService } from "../src/prisma/prisma.service";
import type { EnvConfig } from "../src/config/env.validation";

/** One series across several cities (a tour): the feed shows one card, and for a viewer it is the date in their own city. */
describe("Series across cities (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const prefix = "e2e-tour-";

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(ConfigService<EnvConfig, true>));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.event.deleteMany({ where: { owner: { email: { startsWith: prefix } } } });
    await prisma.eventSeries.deleteMany({ where: { owner: { email: { startsWith: prefix } } } });
    await prisma.listingCreditLedger.deleteMany({ where: { user: { email: { startsWith: prefix } } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
    await app.close();
  });

  it("keeps the earliest date overall and the viewer's city date when they filter by it", async () => {
    const owner = await prisma.user.create({ data: { email: `${prefix}${Date.now()}@example.com`, passwordHash: "x", name: "Tour Owner" } });
    const category = await prisma.category.findUniqueOrThrow({ where: { slug: "sport" } });
    const [kyiv, lviv] = await Promise.all(["kyiv", "lviv"].map((slug) => prisma.city.findUniqueOrThrow({ where: { slug } })));
    const series = await prisma.eventSeries.create({ data: { ownerId: owner.id, recurrenceType: "WEEKLY", recurrenceRuleJson: { interval: 1 } } });
    const day = 86_400_000;
    const make = (city: { id: string }, title: string, inDays: number) =>
      prisma.event.create({
        data: {
          ownerId: owner.id, seriesId: series.id, title, slug: `${prefix}${title.toLowerCase().replace(/\s/g, "-")}-${Date.now()}`, description: "A tour date.",
          categoryId: category.id, cityId: city.id, format: "OFFLINE", visibility: "PUBLIC", status: "PUBLISHED", publishedAt: new Date(),
          startsAt: new Date(Date.now() + inDays * day), priceType: "FREE",
        },
      });
    const kyivDate = await make(kyiv, "Tour Kyiv", 5);
    const lvivDate = await make(lviv, "Tour Lviv", 9);

    const all = await request(app.getHttpServer()).get("/api/v1/discovery").query({ limit: 50 }).expect(200);
    const ids = all.body.items.map((e: { id: string }) => e.id);
    expect(ids.filter((id: string) => id === kyivDate.id || id === lvivDate.id)).toEqual([kyivDate.id]);

    const inLviv = await request(app.getHttpServer()).get("/api/v1/discovery").query({ cityIds: lviv.id, limit: 50 }).expect(200);
    expect(inLviv.body.items.map((e: { id: string }) => e.id)).toContain(lvivDate.id);
    expect(inLviv.body.items.map((e: { id: string }) => e.id)).not.toContain(kyivDate.id);
  });
});
