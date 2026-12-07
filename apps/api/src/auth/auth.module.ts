import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import type { EnvConfig } from "../config/env.validation";
import { parseDurationToSeconds } from "../common/utils/duration";
import { CreditsModule } from "../credits/credits.module";
import { InvitesModule } from "../invites/invites.module";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { TokenService } from "./token.service";
import { GoogleTokenVerifier } from "./google-token.verifier";
import { JwtStrategy } from "./strategies/jwt.strategy";

@Module({
  imports: [
    CreditsModule,
    InvitesModule,
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => ({
        secret: configService.get("JWT_ACCESS_SECRET", { infer: true }),
        signOptions: {
          expiresIn: parseDurationToSeconds(configService.get("JWT_ACCESS_TTL", { infer: true })),
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, TokenService, JwtStrategy, GoogleTokenVerifier],
  exports: [AuthService, TokenService],
})
export class AuthModule {}
