import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RequisitionStatus } from '../enums/requisition.enum';

export class CreateRequisitionLineItemDto {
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
  requestedAmount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateRequisitionLineItemDto extends CreateRequisitionLineItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  id?: number;
}

export class CreateRequisitionDto {
  @ApiProperty()
  @IsInt()
  budgetId: number;

  @ApiProperty()
  @IsDateString()
  requisitionDate: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  periodEnd?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currency: string;

  @ApiPropertyOptional({ type: [CreateRequisitionLineItemDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CreateRequisitionLineItemDto)
  lineItems?: CreateRequisitionLineItemDto[];
}

export class UpdateRequisitionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  periodEnd?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ type: [UpdateRequisitionLineItemDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => UpdateRequisitionLineItemDto)
  lineItems?: UpdateRequisitionLineItemDto[];
}

export class RequisitionActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class DisburseRequisitionDto {
  @ApiProperty()
  @IsInt()
  disbursedFromAccountId: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class SearchRequisitionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  groupId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  fiscalYear?: number;

  @ApiPropertyOptional({ enum: RequisitionStatus })
  @IsOptional()
  @IsEnum(RequisitionStatus)
  status?: RequisitionStatus;
}
