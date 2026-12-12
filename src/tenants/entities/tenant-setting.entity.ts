import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Tenant } from './tenant.entity';

@Entity('tenant_setting')
@Index(['tenantId', 'name'], { unique: true })
export class TenantSetting {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  tenant: Tenant;

  @Column()
  tenantId: number;

  // Namespaced key, e.g. 'finance.tithe.ministries_group_id'.
  // All known keys are listed in TenantSettingKeys.
  @Column({ length: 100 })
  name: string;

  @Column({ type: 'text', nullable: true })
  value: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  // Groups settings for display in the UI (e.g. 'finance', 'notifications').
  @Column({ length: 50, nullable: true })
  module: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
