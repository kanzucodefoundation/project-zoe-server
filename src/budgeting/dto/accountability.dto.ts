import {
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountabilityStatus } from '../enums/accountability.enum';

export class CreateAccountabilityDto {
  @ApiProperty()
  @IsInt()
  requisitionId: number;
}

export class UpdateLineItemExpendedDto {
  @ApiProperty()
  @IsInt()
  id: number;

  @ApiProperty()
  @IsNumber()
  amountExpended: number;
}

export class UpdateAccountabilityDto {
  @ApiPropertyOptional()
  @ValidateIf((o) => o.amountReceived !== undefined)
  @IsNumber()
  amountReceived?: number;

  @ApiPropertyOptional()
  @ValidateIf((o) => o.additionalFundsReceived !== undefined)
  @IsNumber()
  additionalFundsReceived?: number;

  @ApiPropertyOptional({ type: [UpdateLineItemExpendedDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateLineItemExpendedDto)
  lineItems?: UpdateLineItemExpendedDto[];
}

export class AddUnplannedLineItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  accountCode: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiProperty()
  @IsNumber()
  amountExpended: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class AccountabilityActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class SearchAccountabilityDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  groupId?: number;

  @ApiPropertyOptional({ enum: AccountabilityStatus })
  @IsOptional()
  @IsEnum(AccountabilityStatus)
  status?: AccountabilityStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  requisitionId?: number;
}
