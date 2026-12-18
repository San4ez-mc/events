import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../../common/decorators/public.decorator";
import { AnalyticsKeyGuard } from "./analytics-key.guard";
import { AcquisitionService } from "./acquisition.service";
import { GrowthService } from "./growth.service";
import { TrafficService } from "./traffic.service";
import { resolveRange } from "./date-range";

/**
 * The shared analytics export: the same numbers as the admin pages, for a dashboard that pulls them with a read-only key
 * (header `x-analytics-key`). Not a user session; only GET, nothing here can change data. Period: `from`/`to`
 * (YYYY-MM-DD, Kyiv days, both included) or the last `days`.
 */
@ApiTags("analytics-export")
@Public()
@UseGuards(AnalyticsKeyGuard)
@Controller("analytics-export")
export class AnalyticsExportController {
  constructor(
    private readonly acquisition: AcquisitionService,
    private readonly growth: GrowthService,
    private readonly traffic: TrafficService,
  ) {}

  /** Headline numbers right now: users, organizers, events, sign-ups to events, lifts to the TOP, active people. */
  @Get("overview")
  overview() {
    return this.acquisition.getOverview();
  }

  /** One number per day: new users, organizers, registrations on events, published events, views, saves, ticket clicks, shares, TOP lifts. */
  @Get("daily")
  daily(@Query("days") days?: string, @Query("from") from?: string, @Query("to") to?: string) {
    return this.growth.getDaily(resolveRange({ days, from, to }));
  }

  /** Period totals: new users, event registrations, attendance, sources of events, the organizer funnel. */
  @Get("growth")
  growthReport(@Query("days") days?: string, @Query("from") from?: string, @Query("to") to?: string) {
    return this.growth.getReport(resolveRange({ days, from, to }));
  }

  /** Where sign-ups come from: by UTM source / medium / campaign / content, with ad click ids, organizers and registrations; plus by day and platform. */
  @Get("acquisition")
  acquisitionReport(@Query("days") days?: string, @Query("from") from?: string, @Query("to") to?: string) {
    return this.acquisition.getReport(resolveRange({ days, from, to }));
  }

  /**
   * Per ad: for every day and utm_source / utm_medium / utm_campaign / utm_content: installs, registrations, organizers and events
   * published, paid subscriptions and their money (UAH). "(none)" is organic. Counters only, no personal data.
   */
  @Get("ads")
  ads(@Query("days") days?: string, @Query("from") from?: string, @Query("to") to?: string) {
    return this.acquisition.getAds(resolveRange({ days, from, to }));
  }

  /** Visitors and page views of the website and the app (PostHog), with the UTM sources of the visits. */
  @Get("traffic")
  trafficReport(@Query("days") days?: string, @Query("from") from?: string, @Query("to") to?: string) {
    return this.traffic.getReport(resolveRange({ days, from, to }));
  }
}
