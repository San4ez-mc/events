import { Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { clientIp } from "../common/utils/client-ip";
import { ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Public } from "../common/decorators/public.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { RateLimit } from "../common/throttle";
import type { AuthenticatedUser } from "../auth/types/authenticated-user";
import { InvitesService } from "./invites.service";

@ApiTags("invites")
@Controller()
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  /** My personal link, and who joined through it (and who of them became an organizer). */
  @Get("users/me/invites")
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.invites.mine(user.id);
  }

  /** Called by the website's /r/<code> redirect each time an invitation link is opened. */
  @Public()
  @RateLimit(60)
  @Post("invites/click/:code")
  @HttpCode(204)
  async click(@Req() req: Request, @Param("code") code: string, @Query("kind") kind?: string, @Query("device") device?: string): Promise<void> {
    await this.invites.registerClick(code, kind === "download" ? "download" : "visit", device, clientIp(req));
  }

  /** Admin: who invited whom. */
  @Roles("ADMIN", "SUPER_ADMIN")
  @Get("admin/invites")
  overview() {
    return this.invites.overview();
  }

  /** Admin: the list behind each number of one person (opens, download presses, people who signed up). */
  @Roles("ADMIN", "SUPER_ADMIN")
  @Get("admin/invites/:userId")
  async details(@Param("userId") userId: string) {
    const details = await this.invites.details(userId);
    if (!details) throw new NotFoundException("User not found");
    return details;
  }
}
