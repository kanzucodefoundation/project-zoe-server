import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  Unique,
} from 'typeorm';
import Group from './group.entity';

import { MembershipType } from '../enums/membership-type.enum';
import Contact from '../../crm/entities/contact.entity';

@Entity()
@Unique(['contactId', 'groupId'])
@Index(['groupId', 'isActive', 'contactId'])
export default class GroupMembership {
  @PrimaryGeneratedColumn()
  id: number;

  @JoinColumn()
  @ManyToOne((type) => Group, (it) => it.members)
  group: Group;
  @Column()
  groupId: number;

  @JoinColumn()
  @ManyToOne((type) => Contact, (it) => it.groupMemberships)
  contact: Contact;

  @Column()
  contactId: number;

  @Column({
    type: 'enum',
    enum: MembershipType,
    nullable: true,
  })
  membershipType: MembershipType;

  @CreateDateColumn({ type: 'timestamp' })
  joinedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  leftAt?: Date | null;

  @Column({ default: true })
  isActive: boolean;
}
