import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { FundRequisition } from './fund-requisition.entity';

@Entity()
@Index(['requisition', 'sortOrder'])
export class RequisitionLineItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => FundRequisition, (r) => r.lineItems, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  requisition: FundRequisition;

  @Column({ length: 20 })
  accountCode: string;

  @Column({ length: 500 })
  description: string;

  @Column({ type: 'numeric', precision: 15, scale: 2 })
  requestedAmount: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  approvedAmount: number;

  @Column({ default: 0 })
  sortOrder: number;
}
