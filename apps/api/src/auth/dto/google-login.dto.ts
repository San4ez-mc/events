import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsOptional, IsString, MaxLength, MinLength, ValidateNested } from "class-validator";
import { AttributionDto } from "./attribution.dto";

export class GoogleLoginDto {
  @ApiProperty({ description: "Google ID token (JWT) obtained by the client from Google Sign-In" })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  idToken!: string;

  @ApiPropertyOptional({ description: "Personal invitation code, used only when this sign-in creates a new account" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  referralCode?: string;

  @ApiPropertyOptional({ type: AttributionDto, description: "Where the person came from; used only when this sign-in creates a new account" })
  @IsOptional()
  @ValidateNested()
  @Type(() => AttributionDto)
  attribution?: AttributionDto;
}
