import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { User } from '../../users/entities/user.entity';
import { Role } from './role.entity';
import Group from '../../groups/entities/group.entity';

@Entity()
@Index(['tenantId', 'userId'])
@Index(['tenantId', 'groupId'])
export class RoleAssignment {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @Column()
  tenantId: number;

  @ManyToOne(() => User, { nullable: false })
  user: User;

  @Column()
  userId: number;

  @ManyToOne(() => Role, { nullable: false, onDelete: 'CASCADE' })
  role: Role;

  @Column()
  roleId: number;

  @ManyToOne(() => Group, { nullable: false })
  group: Group;

  @Column()
  groupId: number;

  @Column({ nullable: true })
  assignedById: number | null;

  @CreateDateColumn()
  assignedAt: Date;

  @Column({ nullable: true })
  revokedById: number | null;

  @Column({ type: 'timestamp', nullable: true })
  revokedAt: Date | null;
}
