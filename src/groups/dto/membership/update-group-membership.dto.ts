import { IsEnum, IsNotEmpty, IsNumber } from 'class-validator';
import { MembershipType } from '../../enums/membership-type.enum';

export default class UpdateGroupMembershipDto {
  @IsNumber()
  id: number;

  @IsNumber()
  groupId: number;

  @IsNotEmpty()
  @IsEnum(MembershipType)
  role: MembershipType;
}
