import { IsEnum, IsInt, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { MakerCheckerEntityType } from '../enums/maker-checker.enum';

export class UpsertMakerCheckerConfigDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  groupId: number;

  @ApiProperty({ enum: MakerCheckerEntityType })
  @IsEnum(MakerCheckerEntityType)
  entityType: MakerCheckerEntityType;

  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  reviewerUserId: number;

  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  approverUserId: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currency: string;
}

export class GetMakerCheckerConfigDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  groupId: number;

  @ApiProperty({ enum: MakerCheckerEntityType })
  @IsEnum(MakerCheckerEntityType)
  entityType: MakerCheckerEntityType;
}
