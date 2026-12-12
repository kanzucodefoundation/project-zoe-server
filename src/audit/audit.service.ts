import { Inject, Injectable, Logger } from '@nestjs/common';
import { Connection, Repository } from 'typeorm';
import { AuditAction, AuditLog } from './entities/audit-log.entity';
import { Tenant } from '../tenants/entities/tenant.entity';

export interface RecordAuditParams {
  tenantId: number;
  entityType: string;
  entityId: number;
  action: AuditAction;
  field?: string;
  previousValue?: any;
  newValue?: any;
  performedById: number;
  performedByName: string;
  metadata?: any;
}

@Injectable()
export class AuditLogService {
  private readonly repository: Repository<AuditLog>;
  private readonly logger = new Logger(AuditLogService.name);

  constructor(@Inject('CONNECTION') connection: Connection) {
    this.repository = connection.getRepository(AuditLog);
  }

  async record(params: RecordAuditParams): Promise<AuditLog> {
    const log = new AuditLog();
    log.tenant = { id: params.tenantId } as Tenant;
    log.entityType = params.entityType;
    log.entityId = params.entityId;
    log.action = params.action;
    log.field = params.field ?? null;
    log.previousValue = params.previousValue ?? null;
    log.newValue = params.newValue ?? null;
    log.performedById = params.performedById;
    log.performedByName = params.performedByName;
    log.metadata = params.metadata ?? null;

    try {
      return await this.repository.save(log);
    } catch (err) {
      this.logger.error(`Failed to write audit log: ${err.message}`, err.stack);
      throw err;
    }
  }

  async findByEntity(
    tenantId: number,
    entityType: string,
    entityId: number,
  ): Promise<AuditLog[]> {
    return this.repository.find({
      where: { tenant: { id: tenantId }, entityType, entityId },
      order: { performedAt: 'DESC' },
    });
  }
}
