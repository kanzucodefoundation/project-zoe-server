import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BudgetLineItemUnitType, BudgetStatus } from '../enums/budget.enum';

export interface BudgetLineItemDisplay {
  id: number;
  accountCode: string;
  accountName: string | null;
  description: string;
  unitType: BudgetLineItemUnitType;
  quantity: number | null;
  unitCost: number | null;
  budgetedAmount: number;
  previousYearExpenditure: number | null;
  assumptions: string | null;
  expectedMonth: number | null;
  sortOrder: number;
}

export interface BudgetSection {
  lineItems: BudgetLineItemDisplay[];
  subtotal: number;
}

export interface BudgetDisplayResponse {
  id: number;
  groupId: number;
  groupName: string | null;
  fiscalYear: number;
  fiscalYearStartMonth: number;
  currency: string;
  status: BudgetStatus;
  income: BudgetSection;
  expenditure: {
    operational: BudgetSection;
    capitalExpenditure: BudgetSection;
    total: number;
  };
  net: number;
}

export class CreateBudgetLineItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  accountCode: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiProperty({ enum: BudgetLineItemUnitType })
  @IsEnum(BudgetLineItemUnitType)
  unitType: BudgetLineItemUnitType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  unitCost?: number;

  @ApiProperty()
  @IsNumber()
  budgetedAmount: number;

  @ApiPropertyOptional({
    description: "Previous fiscal year's expenditure (reference only)",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  previousYearExpenditure?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assumptions?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  expectedMonth?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateBudgetLineItemDto extends CreateBudgetLineItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  id?: number;
}

export class CreateBudgetDto {
  @ApiProperty()
  @IsInt()
  groupId: number;

  @ApiProperty()
  @IsInt()
  fiscalYear: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(12)
  fiscalYearStartMonth: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currency: string;

  @ApiPropertyOptional({ type: [CreateBudgetLineItemDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CreateBudgetLineItemDto)
  lineItems?: CreateBudgetLineItemDto[];
}

export class UpdateBudgetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ type: [UpdateBudgetLineItemDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => UpdateBudgetLineItemDto)
  lineItems?: UpdateBudgetLineItemDto[];
}

export class BudgetActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class SearchBudgetDto {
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;
}

export class BudgetSheetTemplateQueryDto {
  @ApiPropertyOptional({
    description: 'Fiscal year being budgeted for. Defaults to current year.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  fiscalYear?: number;
}

export class BudgetGapsQueryDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  fiscalYear: number;
}

export interface BudgetGapEntry {
  groupId: number;
  groupName: string;
}
