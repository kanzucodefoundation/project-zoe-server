import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import Group from '../../groups/entities/group.entity';
import { FundRequisition } from './fund-requisition.entity';
import { AccountabilityLineItem } from './accountability-line-item.entity';
import { AccountabilityStatus } from '../enums/accountability.enum';

@Entity()
@Index(['tenant', 'requisitionId'], { unique: true })
export class FundAccountability {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @Column()
  requisitionId: number;

  @OneToOne(() => FundRequisition)
  @JoinColumn({ name: 'requisitionId' })
  requisition: FundRequisition;

  @ManyToOne(() => Group, { nullable: false, onDelete: 'RESTRICT' })
  group: Group;

  @Column()
  groupId: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  amountReceived: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  additionalFundsReceived: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  closingBalance: number;

  @Column({
    type: 'enum',
    enum: AccountabilityStatus,
    default: AccountabilityStatus.DRAFT,
  })
  status: AccountabilityStatus;

  @OneToMany(() => AccountabilityLineItem, (item) => item.accountability, {
    cascade: true,
    eager: false,
  })
  lineItems: AccountabilityLineItem[];
}
