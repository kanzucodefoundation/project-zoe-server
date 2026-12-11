import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { FundAccountability } from './fund-accountability.entity';

@Entity()
@Index(['accountability', 'sortOrder'])
export class AccountabilityLineItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => FundAccountability, (a) => a.lineItems, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  accountability: FundAccountability;

  @Column({ nullable: true })
  requisitionLineItemId: number;

  @Column({ length: 20 })
  accountCode: string;

  @Column({ length: 500 })
  description: string;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  amountBudgeted: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  amountExpended: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  variance: number;

  @Column({ default: 0 })
  sortOrder: number;
}
