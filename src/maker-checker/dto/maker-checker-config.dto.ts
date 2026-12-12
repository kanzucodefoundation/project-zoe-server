import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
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

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  seniorApproverUserId?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  seniorApproverMinAmount?: number;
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
