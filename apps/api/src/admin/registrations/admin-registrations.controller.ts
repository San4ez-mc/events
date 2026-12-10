import { Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { Type } from "class-transformer";
import type { Request } from "express";
import type { Prisma, RegistrationStatus } from "@prisma/client";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../auth/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditLogService } from "../../audit/audit-log.service";
import { RegistrationsService } from "../../registrations/registrations.service";

const FILTERS = ["active", "cancelled", "all"] as const;
const GONE: RegistrationStatus[] = ["CANCELLED", "REJECTED"];

class ListAdminRegistrationsDto {
  @IsOptional()
  @IsIn(FILTERS)
  filter?: (typeof FILTERS)[number];

  /** Part of the person's name, nickname or email, or of the event title. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** Who registered for what, newest first, and the means to cancel a registration. Admins only: it shows emails. */
@ApiTags("admin")
@Roles("ADMIN", "SUPER_ADMIN")
@Controller("admin/registrations")
export class AdminRegistrationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly registrations: RegistrationsService,
  ) {}

  @Get()
  async list(@Query() query: ListAdminRegistrationsDto) {
    const limit = query.limit ?? 30;
    const filter = query.filter ?? "active";
    const q = query.q?.trim();
    const contains = { contains: q, mode: "insensitive" as const };
    const where: Prisma.RegistrationWhereInput = {
      status: filter === "all" ? undefined : filter === "cancelled" ? { in: GONE } : { notIn: GONE },
      ...(q ? { OR: [{ user: { name: contains } }, { user: { nickname: contains } }, { user: { email: contains } }, { event: { title: contains } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.registration.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          status: true,
          createdAt: true,
          cancelledAt: true,
          user: { select: { id: true, name: true, nickname: true, email: true } },
          event: { select: { id: true, title: true, slug: true, startsAt: true } },
        },
      }),
      this.prisma.registration.count({ where }),
    ]);
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return { items, total, nextCursor: hasMore ? items[items.length - 1]!.id : null };
  }

  @Patch(":id/cancel")
  async cancel(@CurrentUser() user: AuthenticatedUser, @Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    const { before, after } = await this.registrations.cancelByAdmin(id);
    await this.auditLog.record({
      actorUserId: user.id,
      action: "REGISTRATION_CANCELLED_BY_ADMIN",
      entityType: "Registration",
      entityId: id,
      before: { status: before },
      after: { status: after.status },
      ip: req.ip,
    });
    return after;
  }
}
