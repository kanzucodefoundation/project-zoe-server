import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { CoaType } from '../enums/coa-type.enum';

@Entity()
@Index(['tenant', 'code'], { unique: true })
export class ChartOfAccount {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @Column({ length: 20 })
  code: string;

  @Column({ length: 200 })
  name: string;

  @Column({ length: 500, nullable: true })
  description: string;

  @Column({ type: 'enum', enum: CoaType })
  type: CoaType;

  @Column({ length: 20, nullable: true })
  parentCode: string;

  @Column({ default: true })
  isActive: boolean;
}
