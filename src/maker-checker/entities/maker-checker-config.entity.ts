import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { MakerCheckerEntityType } from '../enums/maker-checker.enum';

@Entity()
@Index(['tenant', 'groupId', 'entityType'], { unique: true })
export class MakerCheckerConfig {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @Column()
  groupId: number;

  @Column({
    type: 'enum',
    enum: MakerCheckerEntityType,
    enumName: 'maker_checker_entity_type_enum',
  })
  entityType: MakerCheckerEntityType;

  @Column()
  reviewerUserId: number;

  @Column()
  approverUserId: number;

  @Column({ length: 10, default: 'UGX' })
  currency: string;

  @Column()
  createdById: number;

  @Column({ length: 200 })
  createdByName: string;

  @Column({ nullable: true })
  seniorApproverUserId: number | null;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  seniorApproverMinAmount: number | null;

  @Column()
  updatedById: number;

  @Column({ length: 200 })
  updatedByName: string;

  @UpdateDateColumn()
  updatedAt: Date;
}
