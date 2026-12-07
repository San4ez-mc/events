import { Controller, Get, Param, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/types/authenticated-user";
import { RateLimit } from "../common/throttle";
import { BoostsService } from "./boosts.service";

@ApiTags("boosts")
@Controller("boosts")
export class BoostsController {
  constructor(private readonly boosts: BoostsService) {}

  /** The organizer's TOP allowance this month and their current / recent lifts with numbers. */
  @Get("mine")
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.boosts.getMine(user.id);
  }

  @RateLimit(10)
  @Post(":eventId")
  boost(@CurrentUser() user: AuthenticatedUser, @Param("eventId") eventId: string) {
    return this.boosts.boost(user.id, eventId);
  }
}
