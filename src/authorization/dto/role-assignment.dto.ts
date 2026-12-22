import { IsInt, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateRoleAssignmentDto {
  @IsInt()
  userId: number;

  @IsInt()
  roleId: number;

  @IsInt()
  groupId: number;
}

export class RoleAssignmentQueryDto {
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  userId?: number;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  groupId?: number;
}
