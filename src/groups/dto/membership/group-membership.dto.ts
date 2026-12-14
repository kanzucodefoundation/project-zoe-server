import { MembershipType } from '../../enums/membership-type.enum';
import ComboDto from '../../../shared/dto/combo.dto';

export default class GroupMembershipDto {
  id: number;
  isInferred: boolean;
  group: ComboDto;
  groupId: number;
  contact: ComboDto;
  contactId: number;
  membershipType: MembershipType;
  category?: ComboDto;
  joinedAt?: Date;
  leftAt?: Date;
  isActive?: boolean;
}
