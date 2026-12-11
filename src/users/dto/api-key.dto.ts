import { IsOptional, IsString, MaxLength } from 'class-validator';

export class IssueApiKeyDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;
}

export class ApiKeyResponseDto {
  id: number;
  label: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export class IssueApiKeyResponseDto extends ApiKeyResponseDto {
  key: string;
}
