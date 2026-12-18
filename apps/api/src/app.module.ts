import { randomUUID } from "node:crypto";
import { ChatModule } from "./chat/chat.module";
import { FlagsModule } from "./flags/flags.module";
import { WaitlistModule } from "./waitlist/waitlist.module";
import { InquiriesModule } from "./inquiries/inquiries.module";
import { FeedbackModule } from "./feedback/feedback.module";
import { ClientErrorsModule } from "./client-errors/client-errors.module";
import { AnalyticsModule } from "./analytics/analytics.module";
import { PlacesModule } from "./places/places.module";
import { SocialProofModule } from "./common/social-proof/social-proof.module";
import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { ScheduleModule } from "@nestjs/schedule";
import { LoggerModule } from "nestjs-pino";
import { validateEnv } from "./config/env.validation";
import { ApiExceptionFilter } from "./common/filters/api-exception.filter";
import { RequestIdMiddleware } from "./common/middleware/request-id.middleware";
import { PrismaModule } from "./prisma/prisma.module";
import { EditsReporterModule } from "./edits-reporter/edits-reporter.module";
import { MailModule } from "./mail/mail.module";
import { StorageModule } from "./storage/storage.module";
import { AuthModule } from "./auth/auth.module";
import { JwtAuthGuard } from "./auth/guards/jwt-auth.guard";
import { RolesGuard } from "./auth/guards/roles.guard";
import { UsersModule } from "./users/users.module";
import { HealthModule } from "./health/health.module";
import { GeographyModule } from "./geography/geography.module";
import { CategoriesModule } from "./categories/categories.module";
import { EventsModule } from "./events/events.module";
import { EventMediaModule } from "./event-media/event-media.module";
import { CreditsModule } from "./credits/credits.module";
import { ModerationModule } from "./moderation/moderation.module";
import { DiscoveryModule } from "./discovery/discovery.module";
import { SearchModule } from "./search/search.module";
import { RegistrationsModule } from "./registrations/registrations.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { FriendsModule } from "./friends/friends.module";
import { SubscriptionsModule } from "./subscriptions/subscriptions.module";
import { NotesModule } from "./notes/notes.module";
import { OrganizerModule } from "./organizer/organizer.module";
import { CollaboratorsModule } from "./collaborators/collaborators.module";
import { EventSeriesModule } from "./event-series/event-series.module";
import { InvitationsModule } from "./invitations/invitations.module";
import { ReviewsModule } from "./reviews/reviews.module";
import { PaymentsModule } from "./payments/payments.module";
import { PlatformSubscriptionsModule } from "./platform-subscriptions/platform-subscriptions.module";
import { BoostsModule } from "./boosts/boosts.module";
import { PlansModule } from "./plans/plans.module";
import { AuditModule } from "./audit/audit.module";
import { ReportsModule } from "./reports/reports.module";
import { ReferralsModule } from "./referrals/referrals.module";
import { InvitesModule } from "./invites/invites.module";
import { InstallsModule } from "./installs/installs.module";
import { AdminModule } from "./admin/admin.module";
import { IntegrationsModule } from "./integrations/integrations.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    EditsReporterModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? "info",
        genReqId: (req) =>
          typeof req.headers["x-request-id"] === "string"
            ? req.headers["x-request-id"]
            : randomUUID(),
        // Never log secrets (§90).
        redact: ["req.headers.authorization", "req.headers.cookie"],
        transport:
          process.env.NODE_ENV === "development" ? { target: "pino-pretty" } : undefined,
      },
    }),
    // §87 — global default; individual auth endpoints layer stricter @Throttle() limits.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: process.env.NODE_ENV === "test" ? 10_000 : 120 }]),
    // §42 — powers EventLifecycleScheduler (reminders, auto-completion, under-subscribed warnings).
    ScheduleModule.forRoot(),
    PrismaModule,
    SocialProofModule,
    PlacesModule,
    FlagsModule,
    FeedbackModule,
    WaitlistModule,
    InquiriesModule,
    ClientErrorsModule,
    ChatModule,
    AnalyticsModule,
    MailModule,
    StorageModule,
    AuthModule,
    UsersModule,
    HealthModule,
    GeographyModule,
    CategoriesModule,
    EventsModule,
    EventMediaModule,
    CreditsModule,
    ModerationModule,
    DiscoveryModule,
    SearchModule,
    RegistrationsModule,
    NotificationsModule,
    FriendsModule,
    SubscriptionsModule,
    NotesModule,
    OrganizerModule,
    CollaboratorsModule,
    EventSeriesModule,
    InvitationsModule,
    ReviewsModule,
    PaymentsModule,
    PlatformSubscriptionsModule,
    BoostsModule,
    PlansModule,
    AuditModule,
    ReportsModule,
    ReferralsModule,
    InvitesModule,
    InstallsModule,
    AdminModule,
    IntegrationsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Auth-by-default: every route requires a valid JWT unless annotated @Public() (§63).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Nest 11 / path-to-regexp v7 wants named wildcard params, not bare "*".
    consumer.apply(RequestIdMiddleware).forRoutes("*path");
  }
}
