import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Budget } from './budget.entity';
import { BudgetLineItemUnitType } from '../enums/budget.enum';

@Entity()
@Index(['budget', 'sortOrder'])
export class BudgetLineItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Budget, (b) => b.lineItems, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  budget: Budget;

  @Column({ length: 20 })
  accountCode: string;

  @Column({ length: 500 })
  description: string;

  @Column({ type: 'enum', enum: BudgetLineItemUnitType })
  unitType: BudgetLineItemUnitType;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  quantity: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  unitCost: number;

  @Column({ type: 'numeric', precision: 15, scale: 2 })
  budgetedAmount: number;

  /** Previous fiscal year's spend. Reference only; null means not provided. */
  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  previousYearExpenditure: number;

  @Column({ length: 1000, nullable: true })
  assumptions: string;

  @Column({ nullable: true })
  expectedMonth: number;

  @Column({ default: 0 })
  sortOrder: number;
}
