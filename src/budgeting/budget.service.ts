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
  BudgetDisplayResponse,
  BudgetGapEntry,
  BudgetGapsQueryDto,
  CreateBudgetDto,
  SearchBudgetDto,
  UpdateBudgetDto,
} from './dto/budget.dto';
import { ChartOfAccount } from '../chart-of-accounts/entities/chart-of-account.entity';
import { CoaType } from '../chart-of-accounts/enums/coa-type.enum';
import { GroupCategoryPurpose } from '../groups/enums/groups';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuthorizationService } from '../authorization/authorization.service';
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
  private readonly coaRepo: Repository<ChartOfAccount>;
  private readonly logger = new Logger(BudgetService.name);
  private plugin: IBudgetPlugin | null = null;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly tenantContext: TenantContext,
    private readonly auditLog: AuditLogService,
    private readonly makerChecker: MakerCheckerService,
    private readonly authorization: AuthorizationService,
  ) {
    this.budgetRepo = connection.getRepository(Budget);
    this.lineItemRepo = connection.getRepository(BudgetLineItem);
    this.groupRepo = connection.getRepository(Group);
    this.coaRepo = connection.getRepository(ChartOfAccount);
  }

  registerPlugin(plugin: IBudgetPlugin): void {
    this.plugin = plugin;
  }

  async create(dto: CreateBudgetDto, user: any): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();

    await this.authorization.assertPermission(
      user,
      'CREATE_BUDGET',
      dto.groupId,
    );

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
    user: any,
  ): Promise<Array<Budget & { groupName: string | null }>> {
    const tenantId = this.tenantContext.requireTenant();

    const accessibleIds = await this.getAccessibleLocationGroupIds(user);
    if (accessibleIds.length === 0) return [];

    const scopedGroupIds = dto.groupId
      ? accessibleIds.filter((id) => id === dto.groupId)
      : accessibleIds;
    if (scopedGroupIds.length === 0) return [];

    const where: any = {
      tenant: { id: tenantId },
      groupId: In(scopedGroupIds),
    };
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
            where: { id: In(groupIds), tenant: { id: tenantId } },
            select: ['id', 'name'],
          })
        : [];
    const nameMap = new Map(groups.map((g) => [g.id, g.name]));

    return budgets.map((b) => ({
      ...b,
      groupName: nameMap.get(b.groupId) ?? null,
    }));
  }

  async findGaps(
    dto: BudgetGapsQueryDto,
    user: any,
  ): Promise<BudgetGapEntry[]> {
    const tenantId = this.tenantContext.requireTenant();

    const locationGroups =
      await this.getAccessibleLocationGroupsWithNames(user);
    if (locationGroups.length === 0) return [];

    const locationGroupIds = locationGroups.map((g) => g.id);

    const budgetedGroupIds = new Set(
      (
        await this.budgetRepo.find({
          where: {
            tenant: { id: tenantId },
            groupId: In(locationGroupIds),
            fiscalYear: dto.fiscalYear,
          },
          select: ['groupId'],
        })
      ).map((b) => b.groupId),
    );

    return locationGroups
      .filter((g) => !budgetedGroupIds.has(g.id))
      .map((g) => ({ groupId: g.id, groupName: g.name }))
      .sort((a, b) => a.groupName.localeCompare(b.groupName));
  }

  private async getAccessibleLocationGroupIds(user: any): Promise<number[]> {
    const groups = await this.getAccessibleLocationGroupsWithNames(user);
    return groups.map((g) => g.id);
  }

  private async getAccessibleLocationGroupsWithNames(
    user: any,
  ): Promise<Array<{ id: number; name: string }>> {
    const tenantId = this.tenantContext.requireTenant();
    const accessibleGroupIds = await this.authorization.getGroupIdsByPermission(
      user,
      'VIEW_BUDGET',
    );

    if (accessibleGroupIds.length === 0) return [];

    const locationGroups = await this.groupRepo.find({
      where: {
        tenant: { id: tenantId },
        category: { purpose: GroupCategoryPurpose.LOCATION },
        id: In(accessibleGroupIds),
      },
      relations: ['category'],
      select: ['id', 'name'],
    });

    return locationGroups.map((g) => ({ id: g.id, name: g.name }));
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

  async findOneDisplay(id: number, user: any): Promise<BudgetDisplayResponse> {
    const budget = await this.findOne(id);

    await this.authorization.assertPermission(
      user,
      'VIEW_BUDGET',
      budget.groupId,
    );

    const tenantId = this.tenantContext.requireTenant();

    const codes = [
      ...new Set((budget.lineItems ?? []).map((li) => li.accountCode)),
    ];
    const coaRows =
      codes.length > 0
        ? await this.coaRepo.find({
            where: { tenant: { id: tenantId }, code: In(codes) },
            select: ['code', 'name', 'type'],
          })
        : [];
    const coaMap = new Map(coaRows.map((r) => [r.code, r]));

    const incomeItems: BudgetLineItem[] = [];
    const operationalItems: BudgetLineItem[] = [];
    const capexItems: BudgetLineItem[] = [];

    for (const li of budget.lineItems ?? []) {
      const coa = coaMap.get(li.accountCode);
      if (coa?.type === CoaType.INCOME) {
        incomeItems.push(li);
      } else if (coa?.type === CoaType.ASSET) {
        capexItems.push(li);
      } else {
        operationalItems.push(li);
      }
    }

    const toDisplay = (items: BudgetLineItem[]) =>
      items.map((li) => ({
        id: li.id,
        accountCode: li.accountCode,
        accountName: coaMap.get(li.accountCode)?.name ?? null,
        description: li.description,
        unitType: li.unitType,
        quantity: li.quantity,
        unitCost: li.unitCost,
        budgetedAmount: Number(li.budgetedAmount),
        assumptions: li.assumptions,
        expectedMonth: li.expectedMonth,
        sortOrder: li.sortOrder,
      }));

    const sum = (items: BudgetLineItem[]) =>
      items.reduce((acc, li) => acc + Number(li.budgetedAmount), 0);

    const incomeSubtotal = sum(incomeItems);
    const operationalSubtotal = sum(operationalItems);
    const capexSubtotal = sum(capexItems);
    const expenditureTotal = operationalSubtotal + capexSubtotal;

    const group = await this.groupRepo.findOne({
      where: { id: budget.groupId, tenant: { id: tenantId } },
      select: ['id', 'name'],
    });

    return {
      id: budget.id,
      groupId: budget.groupId,
      groupName: group?.name ?? null,
      fiscalYear: budget.fiscalYear,
      fiscalYearStartMonth: budget.fiscalYearStartMonth,
      currency: budget.currency,
      status: budget.status,
      income: {
        lineItems: toDisplay(incomeItems),
        subtotal: incomeSubtotal,
      },
      expenditure: {
        operational: {
          lineItems: toDisplay(operationalItems),
          subtotal: operationalSubtotal,
        },
        capitalExpenditure: {
          lineItems: toDisplay(capexItems),
          subtotal: capexSubtotal,
        },
        total: expenditureTotal,
      },
      net: incomeSubtotal - expenditureTotal,
    };
  }

  async update(id: number, dto: UpdateBudgetDto, user: any): Promise<Budget> {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    await this.authorization.assertPermission(
      user,
      'EDIT_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'EDIT_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'SUBMIT_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'REVIEW_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'APPROVE_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'REVIEW_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'REVIEW_BUDGET',
      budget.groupId,
    );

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

    await this.authorization.assertPermission(
      user,
      'APPROVE_BUDGET',
      budget.groupId,
    );

    if (budget.status !== BudgetStatus.APPROVED) {
      throw new BadRequestException('Only APPROVED budgets can be closed.');
    }

    budget.status = BudgetStatus.CLOSED;
    return this.budgetRepo.save(budget);
  }

  async computeSummary(id: number, user: any) {
    const budget = await this.findOne(id);

    await this.authorization.assertPermission(
      user,
      'VIEW_BUDGET',
      budget.groupId,
    );

    if (!this.plugin) {
      return null;
    }

    return this.plugin.computeAllocationSummary(budget, budget.lineItems ?? []);
  }

  async getHistory(id: number, user: any) {
    const tenantId = this.tenantContext.requireTenant();
    const budget = await this.findOne(id);

    await this.authorization.assertPermission(
      user,
      'VIEW_BUDGET',
      budget.groupId,
    );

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
