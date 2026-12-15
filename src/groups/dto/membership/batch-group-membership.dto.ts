import {
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
} from 'class-validator';
import { MembershipType } from '../../enums/membership-type.enum';

export default class BatchGroupMembershipDto {
  @IsNotEmpty()
  @IsNumber()
  groupId: number;

  @IsArray()
  @ArrayNotEmpty()
  @IsInt({ each: true })
  members: number[];

  @IsEnum(MembershipType)
  role?: MembershipType;
}
