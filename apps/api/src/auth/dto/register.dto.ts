import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { AttributionDto } from "./attribution.dto";
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";

export class RegisterDto {
  @ApiProperty({ example: "user@example.com" })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8, example: "Str0ngPass" })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/\p{L}/u, { message: "Password must contain at least one letter" })
  @Matches(/[0-9]/, { message: "Password must contain at least one digit" })
  password!: string;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterDto) => !o.nickname)
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterDto) => !o.name)
  @IsString()
  @MinLength(2)
  @MaxLength(30)
  nickname?: string;

  @ApiPropertyOptional({ enum: ["uk", "en"], default: "uk" })
  @IsOptional()
  @IsIn(["uk", "en"])
  locale?: "uk" | "en";

  @ApiPropertyOptional({ description: "Personal invitation code of the person who invited this one (the /r/<code> link)" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  referralCode?: string;

  @ApiPropertyOptional({ type: AttributionDto, description: "Where the person came from (UTM tags, ad click id, platform)" })
  @IsOptional()
  @ValidateNested()
  @Type(() => AttributionDto)
  attribution?: AttributionDto;
}
