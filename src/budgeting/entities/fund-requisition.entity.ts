import {
  Column,
  Entity,
  Index,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import Group from '../../groups/entities/group.entity';
import { RequisitionStatus } from '../enums/requisition.enum';
import { RequisitionLineItem } from './requisition-line-item.entity';
import { Budget } from './budget.entity';

@Entity()
@Index(['tenant', 'groupId', 'fiscalYear', 'requisitionNumber'], {
  unique: true,
})
export class FundRequisition {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @ManyToOne(() => Budget, { nullable: true })
  budget: Budget;

  @Column({ nullable: true })
  budgetId: number;

  @ManyToOne(() => Group, { nullable: false, onDelete: 'RESTRICT' })
  group: Group;

  @Column()
  groupId: number;

  @Column()
  fiscalYear: number;

  @Column({ length: 20 })
  requisitionNumber: string;

  @Column({ type: 'date' })
  requisitionDate: string;

  @Column({ type: 'date', nullable: true })
  periodStart: string;

  @Column({ type: 'date', nullable: true })
  periodEnd: string;

  @Column({
    type: 'enum',
    enum: RequisitionStatus,
    default: RequisitionStatus.DRAFT,
  })
  status: RequisitionStatus;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  totalRequested: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  surplusFromPrevious: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  amountDue: number;

  @Column({ nullable: true })
  disbursedFromAccountId: number;

  @Column({ length: 10, default: 'UGX' })
  currency: string;

  @OneToMany(() => RequisitionLineItem, (item) => item.requisition, {
    cascade: true,
    eager: false,
  })
  lineItems: RequisitionLineItem[];
}
