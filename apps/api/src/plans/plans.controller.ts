import { Controller, Get, Header, StreamableFile } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/types/authenticated-user";
import { RateLimit } from "../common/throttle";
import { PlansService } from "./plans.service";

@ApiTags("plans")
@Controller("plans")
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  /** The "Мої плани" story image (JPEG), with the person's own invitation link on it. */
  @RateLimit(20)
  @Get("image")
  @Header("Cache-Control", "private, no-store")
  async image(@CurrentUser() user: AuthenticatedUser) {
    // The type goes on the file itself, so an error ("no plans yet") still comes back as JSON.
    return new StreamableFile(await this.plans.image(user.id), { type: "image/jpeg" });
  }
}
