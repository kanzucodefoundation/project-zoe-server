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
import { BudgetStatus } from '../enums/budget.enum';
import { BudgetLineItem } from './budget-line-item.entity';

@Entity()
@Index(['tenant', 'groupId', 'fiscalYear'], { unique: true })
export class Budget {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @ManyToOne(() => Group, { nullable: false, onDelete: 'RESTRICT' })
  group: Group;

  @Column()
  groupId: number;

  @Column()
  fiscalYear: number;

  @Column({ default: 1 })
  fiscalYearStartMonth: number;

  @Column({ length: 10, default: 'UGX' })
  currency: string;

  @Column({ type: 'enum', enum: BudgetStatus, default: BudgetStatus.DRAFT })
  status: BudgetStatus;

  @OneToMany(() => BudgetLineItem, (item) => item.budget, {
    cascade: true,
    eager: false,
  })
  lineItems: BudgetLineItem[];
}
