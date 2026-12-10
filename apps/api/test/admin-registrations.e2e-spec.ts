import { ConfigService } from "@nestjs/config";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/bootstrap";
import { PrismaService } from "../src/prisma/prisma.service";
import type { EnvConfig } from "../src/config/env.validation";

/** The admin "Registrations" page: who registered for what, and cancelling a registration. */
describe("Admin registrations (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const prefix = "e2e-adminreg-";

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
    await prisma.auditLog.deleteMany({ where: { actor: mine } });
    await prisma.registration.deleteMany({ where: { user: mine } });
    await prisma.listingCreditLedger.deleteMany({ where: { user: mine } });
    await prisma.event.deleteMany({ where: { owner: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  async function registerUser(name: string): Promise<{ token: string; userId: string; email: string }> {
    const email = `${prefix}${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const res = await request(app.getHttpServer()).post("/api/v1/auth/register").send({ email, password: "Str0ngPass", name }).expect(201);
    return { token: res.body.accessToken, userId: res.body.user.id, email };
  }

  async function publishedEvent(token: string, title: string, capacity: number): Promise<string> {
    const auth = { Authorization: `Bearer ${token}` };
    await request(app.getHttpServer()).post("/api/v1/credits/claim-free").set(auth);
    const created = await request(app.getHttpServer()).post("/api/v1/events").set(auth).send({ title }).expect(201);
    const category = await prisma.category.findUniqueOrThrow({ where: { slug: "sport" } });
    const city = await prisma.city.findUniqueOrThrow({ where: { slug: "kyiv" } });
    await request(app.getHttpServer())
      .patch(`/api/v1/events/${created.body.id}`)
      .set(auth)
      .send({ description: "A perfectly normal description.", categoryId: category.id, format: "OFFLINE", cityId: city.id, startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), priceType: "FREE", capacity, registrationMode: "INTERNAL" })
      .expect(200);
    await request(app.getHttpServer()).post(`/api/v1/events/${created.body.id}/publish`).set(auth).expect(201);
    return created.body.id;
  }

  it("lists who registered, and cancelling frees the seat for the waitlist and tells both sides", async () => {
    const organizer = await registerUser("Organizer");
    const admin = await registerUser("Admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { role: "ADMIN" } });
    const title = `Admin list fixture ${Date.now()}`;
    const eventId = await publishedEvent(organizer.token, title, 1);
    const first = await registerUser("First Guest");
    const second = await registerUser("Second Guest");
    for (const guest of [first, second]) {
      await request(app.getHttpServer()).post(`/api/v1/events/${eventId}/registrations`).set("Authorization", `Bearer ${guest.token}`).send({ joinWaitlist: true }).expect(201);
    }
    const auth = { Authorization: `Bearer ${admin.token}` };

    const list = await request(app.getHttpServer()).get("/api/v1/admin/registrations").query({ q: title }).set(auth).expect(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items[0]).toMatchObject({ status: "WAITLISTED", user: { name: "Second Guest", email: second.email }, event: { id: eventId, title } });
    const firstRow = list.body.items[1];
    expect(firstRow).toMatchObject({ status: "REGISTERED", user: { name: "First Guest" } });

    await request(app.getHttpServer()).patch(`/api/v1/admin/registrations/${firstRow.id}/cancel`).set(auth).expect(200);
    const after = await request(app.getHttpServer()).get("/api/v1/admin/registrations").query({ q: title }).set(auth).expect(200);
    expect(after.body.items.map((r: { status: string }) => r.status)).toEqual(["REGISTERED"]);
    const cancelled = await request(app.getHttpServer()).get("/api/v1/admin/registrations").query({ q: title, filter: "cancelled" }).set(auth).expect(200);
    expect(cancelled.body.items.map((r: { id: string }) => r.id)).toEqual([firstRow.id]);
    expect(await prisma.notification.count({ where: { userId: first.userId, type: "REGISTRATION_REJECTED" } })).toBeGreaterThan(0);
    expect(await prisma.notification.count({ where: { userId: organizer.userId, type: "REGISTRATION_CANCELLED" } })).toBeGreaterThan(0);

    await request(app.getHttpServer()).patch(`/api/v1/admin/registrations/${firstRow.id}/cancel`).set(auth).expect(400);
  });

  it("is closed to ordinary users and moderators", async () => {
    const user = await registerUser("Nobody");
    await request(app.getHttpServer()).get("/api/v1/admin/registrations").set("Authorization", `Bearer ${user.token}`).expect(403);
    await prisma.user.update({ where: { id: user.userId }, data: { role: "MODERATOR" } });
    await request(app.getHttpServer()).get("/api/v1/admin/registrations").set("Authorization", `Bearer ${user.token}`).expect(403);
  });
});
