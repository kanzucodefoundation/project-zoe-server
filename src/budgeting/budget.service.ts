import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Connection, In, Repository } from 'typeorm';
import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import Group from '../groups/entities/group.entity';
import { BudgetStatus } from './enums/budget.enum';
import {
  CreateBudgetDto,
  SearchBudgetDto,
  UpdateBudgetDto,
} from './dto/budget.dto';
import { TenantContext } from '../shared/tenant/tenant-context';
import { Tenant } from '../tenants/entities/tenant.entity';
import { AuditLogService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { MakerCheckerService } from '../maker-checker/maker-checker.service';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from '../maker-checker/enums/maker-checker.enum';
import { IBudgetPlugin } from '../finance/interfaces/budget-plugin.interface';

@Injectable()
export class BudgetService {
  private readonly budgetRepo: Repository<Budget>;
  private readonly lineItemRepo: Repository<BudgetLineItem>;
  private readonly groupRepo: Repository<Group>;
  private readonly logger = new Logger(BudgetService.name);
  private plugin: IBudgetPlugin | null = null;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly tenantContext: TenantContext,
    private readonly auditLog: AuditLogService,
    private readonly makerChecker: MakerCheckerService,
  ) {
    this.budgetRepo = connection.getRepository(Budget);
    this.lineItemRepo = connection.getRepository(BudgetLineItem);
    this.groupRepo = connection.getRepository(Group);
  }

  registerPlugin(plugin: IBudgetPlugin): void {
    this.plugin = plugin;
  }

  async create(dto: CreateBudgetDto, user: any): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();

    const existing = await this.budgetRepo.findOne({
      where: {
        tenant: { id: tenantId },
        groupId: dto.groupId,
        fiscalYear: dto.fiscalYear,
      },
    });
    if (existing) {
      throw new BadRequestException(
        `A budget for group ${dto.groupId} fiscal year ${dto.fiscalYear} already exists`,
      );
    }

    const budget = new Budget();
    budget.tenant = { id: tenantId } as Tenant;
    budget.groupId = dto.groupId;
    budget.fiscalYear = dto.fiscalYear;
    budget.fiscalYearStartMonth = dto.fiscalYearStartMonth;
    budget.currency = dto.currency;
    budget.status = BudgetStatus.DRAFT;

    const saved = await this.budgetRepo.save(budget);

    if (dto.lineItems?.length) {
      await this.replaceLineItems(saved.id, dto.lineItems);
    }

    await this.auditLog.record({
      tenantId,
      entityType: 'Budget',
      entityId: saved.id,
      action: AuditAction.CREATED,
      newValue: {
        groupId: saved.groupId,
        fiscalYear: saved.fiscalYear,
        currency: saved.currency,
      },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });

    return this.findOne(saved.id);
  }

  async findAll(
    dto: SearchBudgetDto,
  ): Promise<Array<Budget & { groupName: string | null }>> {
    const tenantId = this.tenantContext.requireTenant();
    const where: any = { tenant: { id: tenantId } };
    if (dto.groupId) where.groupId = dto.groupId;
    if (dto.fiscalYear) where.fiscalYear = dto.fiscalYear;
    if (dto.status) where.status = dto.status;
    const budgets = await this.budgetRepo.find({
      where,
      order: { fiscalYear: 'DESC' },
    });

    const groupIds = [...new Set(budgets.map((b) => b.groupId))];
    const groups =
      groupIds.length > 0
        ? await this.groupRepo.find({
            where: { id: In(groupIds) },
            select: ['id', 'name'],
          })
        : [];
    const nameMap = new Map(groups.map((g) => [g.id, g.name]));

    return budgets.map((b) => ({
      ...b,
      groupName: nameMap.get(b.groupId) ?? null,
    }));
  }

  async findOne(id: number): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.budgetRepo.findOne({
      where: { id, tenant: { id: tenantId } },
      relations: ['lineItems'],
      order: { lineItems: { sortOrder: 'ASC' } },
    });
    if (!budget) throw new NotFoundException(`Budget #${id} not found`);
    return budget;
  }

  async update(id: number, dto: UpdateBudgetDto, user: any): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    if (budget.status !== BudgetStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT budgets can be edited. Return for revision first.',
      );
    }

    const changes: Array<{ field: string; from: any; to: any }> = [];

    if (dto.currency && dto.currency !== budget.currency) {
      changes.push({
        field: 'currency',
        from: budget.currency,
        to: dto.currency,
      });
      budget.currency = dto.currency;
    }

    await this.budgetRepo.save(budget);

    if (dto.lineItems !== undefined) {
      await this.replaceLineItems(id, dto.lineItems);
    }

    for (const change of changes) {
      await this.auditLog.record({
        tenantId,
        entityType: 'Budget',
        entityId: id,
        action: AuditAction.UPDATED,
        field: change.field,
        previousValue: change.from,
        newValue: change.to,
        performedById: user?.id,
        performedByName: user?.name ?? user?.username ?? 'system',
      });
    }

    return this.findOne(id);
  }

  async remove(id: number, user: any): Promise<void> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    if (budget.status !== BudgetStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT budgets can be deleted.');
    }

    await this.budgetRepo.remove(budget);

    await this.auditLog.record({
      tenantId,
      entityType: 'Budget',
      entityId: id,
      action: AuditAction.DELETED,
      previousValue: { groupId: budget.groupId, fiscalYear: budget.fiscalYear },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });
  }

  async submitForApproval(
    id: number,
    user: any,
    notes?: string,
  ): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    if (budget.status !== BudgetStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT budgets can be submitted.');
    }
    if (!budget.lineItems?.length) {
      throw new BadRequestException(
        'Cannot submit a budget with no line items.',
      );
    }

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.BUDGET,
      entityId: id,
      action: MakerCheckerAction.SUBMITTED,
      level: 1,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    budget.status = BudgetStatus.SUBMITTED;
    return this.budgetRepo.save(budget);
  }

  async review(id: number, user: any, notes?: string): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    if (budget.status !== BudgetStatus.SUBMITTED) {
      throw new BadRequestException('Only SUBMITTED budgets can be reviewed.');
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.BUDGET,
      id,
      MakerCheckerAction.REVIEWED,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.BUDGET,
      entityId: id,
      action: MakerCheckerAction.REVIEWED,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    return budget;
  }

  async approve(id: number, user: any, notes?: string): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    if (budget.status !== BudgetStatus.SUBMITTED) {
      throw new BadRequestException('Only SUBMITTED budgets can be approved.');
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.BUDGET,
      id,
      MakerCheckerAction.APPROVED,
    );

    const conflicting = await this.budgetRepo.findOne({
      where: {
        tenant: { id: tenantId },
        groupId: budget.groupId,
        fiscalYear: budget.fiscalYear,
        status: BudgetStatus.APPROVED,
      },
    });
    if (conflicting) {
      throw new BadRequestException(
        `An approved budget already exists for this location and fiscal year (Budget #${conflicting.id}). Close it before approving a new one.`,
      );
    }

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.BUDGET,
      entityId: id,
      action: MakerCheckerAction.APPROVED,
      level: 3,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    budget.status = BudgetStatus.APPROVED;
    return this.budgetRepo.save(budget);
  }

  async reject(id: number, user: any, notes?: string): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.BUDGET,
      entityId: id,
      action: MakerCheckerAction.REJECTED,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    budget.status = BudgetStatus.DRAFT;
    return this.budgetRepo.save(budget);
  }

  async returnForRevision(
    id: number,
    user: any,
    notes?: string,
  ): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.BUDGET,
      entityId: id,
      action: MakerCheckerAction.RETURNED_FOR_REVISION,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    budget.status = BudgetStatus.DRAFT;
    return this.budgetRepo.save(budget);
  }

  async close(id: number, user: any): Promise<Budget> {
    const budget = await this.findOne(id);

    if (budget.status !== BudgetStatus.APPROVED) {
      throw new BadRequestException('Only APPROVED budgets can be closed.');
    }

    budget.status = BudgetStatus.CLOSED;
    return this.budgetRepo.save(budget);
  }

  async computeSummary(id: number) {
    const budget = await this.findOne(id);

    if (!this.plugin) {
      return null;
    }

    return this.plugin.computeAllocationSummary(budget, budget.lineItems ?? []);
  }

  async getHistory(id: number) {
    const tenantId = this.tenantContext.requireTenant();
    return this.makerChecker.getHistory(
      tenantId,
      MakerCheckerEntityType.BUDGET,
      id,
    );
  }

  private async replaceLineItems(
    budgetId: number,
    items: Array<{
      accountCode: string;
      description: string;
      unitType: any;
      quantity?: number;
      unitCost?: number;
      budgetedAmount: number;
      assumptions?: string;
      expectedMonth?: number;
      sortOrder?: number;
    }>,
  ): Promise<void> {
    await this.lineItemRepo.delete({ budget: { id: budgetId } });

    const entities = items.map((item, idx) => {
      const li = new BudgetLineItem();
      li.budget = { id: budgetId } as Budget;
      li.accountCode = item.accountCode.toUpperCase();
      li.description = item.description;
      li.unitType = item.unitType;
      li.quantity = item.quantity ?? null;
      li.unitCost = item.unitCost ?? null;
      li.budgetedAmount = item.budgetedAmount;
      li.assumptions = item.assumptions ?? null;
      li.expectedMonth = item.expectedMonth ?? null;
      li.sortOrder = item.sortOrder ?? idx;
      return li;
    });

    if (entities.length) {
      await this.lineItemRepo.save(entities);
    }
  }
}
