import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import type { EnvConfig } from "../../config/env.validation";
import { ApiException } from "../../common/exceptions/api.exception";

/**
 * A read-only key for the analytics export (the shared dashboard that pulls the numbers). It opens only the GET routes
 * of `analytics-export`, never an account or anything that writes. Unset = the export does not exist (404).
 */
@Injectable()
export class AnalyticsKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService<EnvConfig, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get("ANALYTICS_API_KEY", { infer: true });
    if (!expected) throw new ApiException("NOT_FOUND", "Not found", 404);
    const header = context.switchToHttp().getRequest<Request>().headers["x-analytics-key"];
    const provided = Array.isArray(header) ? header[0] : header;
    const a = Buffer.from(provided ?? "");
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ApiException("AUTH_REQUIRED", "Invalid analytics key", 401);
    return true;
  }
}
