import { Module } from "@nestjs/common";
import { EventsModule } from "../events/events.module";
import { UsersModule } from "../users/users.module";
import { CategoriesModule } from "../categories/categories.module";
import { GeographyModule } from "../geography/geography.module";
import { CreditsModule } from "../credits/credits.module";
import { PaymentsModule } from "../payments/payments.module";
import { ReportsModule } from "../reports/reports.module";
import { ReferralsModule } from "../referrals/referrals.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { PlatformSubscriptionsModule } from "../platform-subscriptions/platform-subscriptions.module";
import { RegistrationsModule } from "../registrations/registrations.module";
import { AdminRegistrationsController } from "./registrations/admin-registrations.controller";
import { AdminUsersController } from "./users/admin-users.controller";
import { AdminEventsController } from "./events/admin-events.controller";
import { AdminEventsService } from "./events/admin-events.service";
import { AdminModerationController } from "./moderation/admin-moderation.controller";
import { AdminModerationService } from "./moderation/admin-moderation.service";
import { AdminReportsController } from "./reports/admin-reports.controller";
import { AdminReferralsController } from "./referrals/admin-referrals.controller";
import { AdminFeedbackController } from "./feedback/admin-feedback.controller";
import { AdminCategoriesController } from "./categories/admin-categories.controller";
import { AdminDistrictsController } from "./districts/admin-districts.controller";
import { AdminCreditsController } from "./credits/admin-credits.controller";
import { AdminPaymentsController } from "./payments/admin-payments.controller";
import { AdminAuditController } from "./audit/admin-audit.controller";
import { AdminAnalyticsController } from "./analytics/admin-analytics.controller";
import { AdminReviewsController } from "./reviews/admin-reviews.controller";
import { AdminAnalyticsService } from "./analytics/admin-analytics.service";
import { TrafficService } from "./analytics/traffic.service";
import { InsightsService } from "./analytics/insights.service";
import { GrowthService } from "./analytics/growth.service";
import { AcquisitionService } from "./analytics/acquisition.service";
import { AnalyticsExportController } from "./analytics/analytics-export.controller";
import { AnalyticsKeyGuard } from "./analytics/analytics-key.guard";
import { AdminNotificationsController } from "./notifications/admin-notifications.controller";
import { AdminSubscriptionsController } from "./subscriptions/admin-subscriptions.controller";

/** §72/§73/§115 Phase 10 — every `/admin/*` route. Access is gated per-controller via `@Roles`, not here. */
@Module({
  imports: [
    EventsModule,
    UsersModule,
    CategoriesModule,
    GeographyModule,
    CreditsModule,
    PaymentsModule,
    ReportsModule,
    ReferralsModule,
    NotificationsModule,
    PlatformSubscriptionsModule,
    RegistrationsModule,
  ],
  controllers: [
    AdminUsersController,
    AdminEventsController,
    AdminModerationController,
    AdminReportsController,
    AdminReferralsController,
    AdminFeedbackController,
    AdminCategoriesController,
    AdminDistrictsController,
    AdminCreditsController,
    AdminPaymentsController,
    AdminAuditController,
    AdminAnalyticsController,
    AnalyticsExportController,
    AdminReviewsController,
    AdminNotificationsController,
    AdminSubscriptionsController,
    AdminRegistrationsController,
  ],
  providers: [AdminEventsService, AdminModerationService, AdminAnalyticsService, TrafficService, InsightsService, GrowthService, AcquisitionService, AnalyticsKeyGuard],
})
export class AdminModule {}
