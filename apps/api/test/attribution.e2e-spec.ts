import { ConfigService } from "@nestjs/config";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/bootstrap";
import { PrismaService } from "../src/prisma/prisma.service";
import type { EnvConfig } from "../src/config/env.validation";

/** Where sign-ups come from: tags saved at registration, and the read-only analytics export that groups by them. */
describe("Sign-up attribution and analytics export (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const prefix = "e2e-attr-";
  const key = "k".repeat(40);

  beforeAll(async () => {
    process.env.ANALYTICS_API_KEY = key;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, app.get(ConfigService<EnvConfig, true>));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
    await app.close();
    delete process.env.ANALYTICS_API_KEY;
  });

  const signUp = (label: string, attribution?: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: `${prefix}${label}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, password: "Str0ngPass", name: label, ...(attribution ? { attribution } : {}) });

  it("saves the tags (cleaned, source and medium lower-cased) and leaves them empty without any", async () => {
    const tagged = await signUp("tagged", { utmSource: " Facebook\u0007 ", utmMedium: "PAID", utmCampaign: "Test_1", utmContent: "video-a", clickId: "IwAR123", platform: "android" }).expect(201);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: tagged.body.user.id } });
    expect(row).toMatchObject({ utmSource: "facebook", utmMedium: "paid", utmCampaign: "Test_1", utmContent: "video-a", adClickId: "IwAR123", signupPlatform: "android" });

    const plain = await signUp("plain").expect(201);
    const none = await prisma.user.findUniqueOrThrow({ where: { id: plain.body.user.id } });
    expect([none.utmSource, none.utmMedium, none.utmCampaign, none.utmContent, none.adClickId, none.signupPlatform]).toEqual([null, null, null, null, null, null]);

    await signUp("bad", { platform: "ios" }).expect(400);
  });

  it("the export needs the key, and groups sign-ups by source and campaign", async () => {
    await signUp("grp1", { utmSource: "facebook", utmMedium: "paid", utmCampaign: "grouptest", utmContent: "a", platform: "web" }).expect(201);
    await signUp("grp2", { utmSource: "facebook", utmMedium: "paid", utmCampaign: "grouptest", utmContent: "b", platform: "web" }).expect(201);

    await request(app.getHttpServer()).get("/api/v1/analytics-export/overview").expect(401);
    await request(app.getHttpServer()).get("/api/v1/analytics-export/overview").set("x-analytics-key", "wrong".repeat(10)).expect(401);

    const report = await request(app.getHttpServer()).get("/api/v1/analytics-export/acquisition").query({ days: 1 }).set("x-analytics-key", key).expect(200);
    const group = report.body.groups.filter((g: { campaign: string }) => g.campaign === "grouptest");
    expect(group.map((g: { content: string; signups: number }) => [g.content, g.signups]).sort()).toEqual([["a", 1], ["b", 1]]);
    expect(report.body.platforms.find((p: { platform: string }) => p.platform === "web").signups).toBeGreaterThanOrEqual(2);
    expect(report.body.daily.some((d: { campaign: string; signups: number }) => d.campaign === "grouptest" && d.signups === 2)).toBe(true);

    const overview = await request(app.getHttpServer()).get("/api/v1/analytics-export/overview").set("x-analytics-key", key).expect(200);
    expect(overview.body.users.active).toBeGreaterThan(0);
    expect(overview.body).toHaveProperty("boosts.total");

    const daily = await request(app.getHttpServer()).get("/api/v1/analytics-export/daily").query({ days: 3 }).set("x-analytics-key", key).expect(200);
    expect(daily.body.series.newOrganizers).toHaveLength(3);
    expect(daily.body.series.boosts).toHaveLength(3);
  });

  it("counts installs once, and the per-ad export has installs, registrations, events and paid subscriptions", async () => {
    const campaign = `ads-${Date.now()}`;
    const installId = "11111111-1111-4111-8111-111111111111";
    const tags = { utmSource: "facebook", utmMedium: "paid_social", utmCampaign: campaign, utmContent: "k1-1", platform: "android" };
    await request(app.getHttpServer()).post("/api/v1/installs").send({ installId, attribution: tags, appVersion: "1.2.3" }).expect(204);
    await request(app.getHttpServer()).post("/api/v1/installs").send({ installId, attribution: tags }).expect(204);
    await request(app.getHttpServer()).post("/api/v1/installs").send({ installId: "not-a-uuid" }).expect(400);

    const buyer = await signUp("buyer", { ...tags, platform: "android" }).expect(201);
    await prisma.platformPaymentOrder.create({ data: { userId: buyer.body.user.id, subscriptionTier: "STARTER", provider: "WAYFORPAY", amount: 199, currency: "UAH", status: "PAID", paidAt: new Date() } });
    await prisma.platformSubscription.create({ data: { userId: buyer.body.user.id, tier: "PRO", provider: "GOOGLE_PLAY", purchaseToken: `${prefix}${campaign}`, startedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86_400_000) } });

    const res = await request(app.getHttpServer()).get("/api/v1/analytics-export/ads").query({ days: 1 }).set("x-analytics-key", key).expect(200);
    const mine = res.body.rows.filter((r: { campaign: string }) => r.campaign === campaign);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ source: "facebook", medium: "paid_social", content: "k1-1", installs: 1, registrations: 1, subscriptionsPaid: 2, subscriptionRevenue: 698, currency: "UAH" });
    await prisma.platformSubscription.deleteMany({ where: { purchaseToken: `${prefix}${campaign}` } });
    await prisma.platformPaymentOrder.deleteMany({ where: { userId: buyer.body.user.id } });
    await prisma.appInstall.deleteMany({ where: { installId } });
  });

  it("a normal user token does not open the export, and the key does not open admin pages", async () => {
    const user = await signUp("nokey").expect(201);
    await request(app.getHttpServer()).get("/api/v1/analytics-export/overview").set("Authorization", `Bearer ${user.body.accessToken}`).expect(401);
    await request(app.getHttpServer()).get("/api/v1/admin/analytics/daily").set("x-analytics-key", key).expect(401);
  });
});
