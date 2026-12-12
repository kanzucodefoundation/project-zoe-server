import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CoaType } from '../enums/coa-type.enum';

export class CreateChartOfAccountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  description?: string;

  @IsEnum(CoaType)
  type: CoaType;

  @IsString()
  @IsOptional()
  @MaxLength(20)
  parentCode?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateChartOfAccountDto {
  @IsNumber()
  id: number;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  description?: string;

  @IsEnum(CoaType)
  @IsOptional()
  type?: CoaType;

  @IsString()
  @IsOptional()
  @MaxLength(20)
  parentCode?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class SearchChartOfAccountDto {
  @IsString()
  @IsOptional()
  query?: string;

  @IsEnum(CoaType)
  @IsOptional()
  type?: CoaType;

  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsString()
  @IsOptional()
  parentCode?: string;
}
