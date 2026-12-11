import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from '../enums/maker-checker.enum';

@Entity()
@Index(['tenant', 'entityType', 'entityId'])
export class MakerCheckerLog {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Tenant, { nullable: false })
  tenant: Tenant;

  @Column({
    type: 'enum',
    enum: MakerCheckerEntityType,
    enumName: 'maker_checker_entity_type_enum',
  })
  entityType: MakerCheckerEntityType;

  @Column()
  entityId: number;

  @Column({ type: 'enum', enum: MakerCheckerAction })
  action: MakerCheckerAction;

  @Column()
  level: number;

  @Column()
  performedById: number;

  @Column({ length: 200 })
  performedByName: string;

  @Column({ length: 1000, nullable: true })
  notes: string;

  @CreateDateColumn()
  createdAt: Date;
}
