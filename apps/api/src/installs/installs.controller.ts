import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from "class-validator";
import { Public } from "../common/decorators/public.decorator";
import { RateLimit } from "../common/throttle";
import { PrismaService } from "../prisma/prisma.service";
import { AttributionDto, attributionColumns } from "../auth/dto/attribution.dto";

export class ReportInstallDto {
  @ApiProperty({ description: "Random id the app made at its first launch" })
  @IsUUID()
  installId!: string;

  @ApiPropertyOptional({ type: AttributionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AttributionDto)
  attribution?: AttributionDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  appVersion?: string;
}

/** The app reports its first launch once, with the Google Play install tags, so installs can be counted per ad. */
@ApiTags("installs")
@Controller("installs")
export class InstallsController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @RateLimit(30)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post()
  async report(@Body() dto: ReportInstallDto): Promise<void> {
    const { utmSource, utmMedium, utmCampaign, utmContent, adClickId, signupPlatform } = attributionColumns(dto.attribution);
    // The same install reported twice (a retry) is counted once.
    await this.prisma.appInstall.upsert({
      where: { installId: dto.installId },
      update: {},
      create: { installId: dto.installId, utmSource, utmMedium, utmCampaign, utmContent, adClickId, platform: signupPlatform, appVersion: dto.appVersion ?? null },
    });
  }
}
