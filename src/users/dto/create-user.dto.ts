import { IsNotEmpty, IsNumber, IsOptional, IsEnum } from 'class-validator';
import { MembershipType } from '../../groups/enums/membership-type.enum';

export class CreateUserDto {
  @IsNotEmpty()
  @IsNumber()
  contactId: number;

  @IsOptional()
  username?: string;
  @IsNotEmpty()
  password: string;
  @IsNotEmpty()
  roles: string[];
  @IsNotEmpty()
  isActive: boolean;

  @IsOptional()
  @IsNumber()
  groupId?: number;

  @IsOptional()
  @IsEnum(MembershipType)
  groupRole?: MembershipType;
}
