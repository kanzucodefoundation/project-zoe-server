import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Connection, ILike, Repository } from 'typeorm';
import { ChartOfAccount } from './entities/chart-of-account.entity';
import {
  CreateChartOfAccountDto,
  SearchChartOfAccountDto,
  UpdateChartOfAccountDto,
} from './dto/chart-of-account.dto';
import { TenantContext } from '../shared/tenant/tenant-context';
import { Tenant } from '../tenants/entities/tenant.entity';
import { AuditLogService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';

@Injectable()
export class ChartOfAccountService {
  private readonly repository: Repository<ChartOfAccount>;
  private readonly logger = new Logger(ChartOfAccountService.name);

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly tenantContext: TenantContext,
    private readonly auditLog: AuditLogService,
  ) {
    this.repository = connection.getRepository(ChartOfAccount);
  }

  async create(
    dto: CreateChartOfAccountDto,
    user: any,
  ): Promise<ChartOfAccount> {
    const tenantId = this.tenantContext.requireTenant();

    const existing = await this.repository.findOne({
      where: { tenant: { id: tenantId }, code: dto.code },
    });
    if (existing) {
      throw new ConflictException(`Account code '${dto.code}' already exists`);
    }

    const account = new ChartOfAccount();
    account.tenant = { id: tenantId } as Tenant;
    account.code = dto.code.toUpperCase();
    account.name = dto.name;
    account.description = dto.description ?? null;
    account.type = dto.type;
    account.parentCode = dto.parentCode ?? null;
    account.isActive = dto.isActive ?? true;

    const saved = await this.repository.save(account);

    await this.auditLog.record({
      tenantId,
      entityType: 'ChartOfAccount',
      entityId: saved.id,
      action: AuditAction.CREATED,
      newValue: { code: saved.code, name: saved.name, type: saved.type },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });

    return saved;
  }

  async findAll(dto: SearchChartOfAccountDto): Promise<ChartOfAccount[]> {
    const tenantId = this.tenantContext.requireTenant();

    const where: any = { tenant: { id: tenantId } };

    if (dto.type) where.type = dto.type;
    if (dto.isActive !== undefined) where.isActive = dto.isActive;
    if (dto.parentCode) where.parentCode = dto.parentCode;

    if (dto.query) {
      return this.repository.find({
        where: [
          { ...where, code: ILike(`%${dto.query}%`) },
          { ...where, name: ILike(`%${dto.query}%`) },
        ],
        order: { code: 'ASC' },
      });
    }

    return this.repository.find({ where, order: { code: 'ASC' } });
  }

  async findOne(id: number): Promise<ChartOfAccount> {
    const tenantId = this.tenantContext.requireTenant();
    const account = await this.repository.findOne({
      where: { id, tenant: { id: tenantId } },
    });
    if (!account)
      throw new NotFoundException(`Chart of account #${id} not found`);
    return account;
  }

  async findByCode(code: string): Promise<ChartOfAccount | null> {
    const tenantId = this.tenantContext.requireTenant();
    return this.repository.findOne({
      where: { code: code.toUpperCase(), tenant: { id: tenantId } },
    });
  }

  async update(
    dto: UpdateChartOfAccountDto,
    user: any,
  ): Promise<ChartOfAccount> {
    const tenantId = this.tenantContext.requireTenant();
    const account = await this.findOne(dto.id);

    const changes: Array<{ field: string; from: any; to: any }> = [];

    if (dto.name !== undefined && dto.name !== account.name) {
      changes.push({ field: 'name', from: account.name, to: dto.name });
      account.name = dto.name;
    }
    if (
      dto.description !== undefined &&
      dto.description !== account.description
    ) {
      changes.push({
        field: 'description',
        from: account.description,
        to: dto.description,
      });
      account.description = dto.description;
    }
    if (dto.type !== undefined && dto.type !== account.type) {
      changes.push({ field: 'type', from: account.type, to: dto.type });
      account.type = dto.type;
    }
    if (dto.parentCode !== undefined && dto.parentCode !== account.parentCode) {
      changes.push({
        field: 'parentCode',
        from: account.parentCode,
        to: dto.parentCode,
      });
      account.parentCode = dto.parentCode;
    }
    if (dto.isActive !== undefined && dto.isActive !== account.isActive) {
      changes.push({
        field: 'isActive',
        from: account.isActive,
        to: dto.isActive,
      });
      account.isActive = dto.isActive;
    }

    const saved = await this.repository.save(account);

    for (const change of changes) {
      await this.auditLog.record({
        tenantId,
        entityType: 'ChartOfAccount',
        entityId: saved.id,
        action: AuditAction.UPDATED,
        field: change.field,
        previousValue: change.from,
        newValue: change.to,
        performedById: user?.id,
        performedByName: user?.name ?? user?.username ?? 'system',
      });
    }

    return saved;
  }

  async toggleActive(id: number, user: any): Promise<ChartOfAccount> {
    const account = await this.findOne(id);
    return this.update({ id, isActive: !account.isActive }, user);
  }

  async remove(id: number, user: any): Promise<void> {
    const tenantId = this.tenantContext.requireTenant();
    const account = await this.findOne(id);
    await this.repository.remove(account);
    await this.auditLog.record({
      tenantId,
      entityType: 'ChartOfAccount',
      entityId: id,
      action: AuditAction.DELETED,
      previousValue: { code: account.code, name: account.name },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });
  }
}
