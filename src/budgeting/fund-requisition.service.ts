import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Connection, In, Repository } from 'typeorm';
import { FundRequisition } from './entities/fund-requisition.entity';
import { RequisitionLineItem } from './entities/requisition-line-item.entity';
import { RequisitionStatus } from './enums/requisition.enum';
import {
  CreateRequisitionDto,
  DisburseRequisitionDto,
  SearchRequisitionDto,
  UpdateRequisitionDto,
} from './dto/requisition.dto';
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
import { FundAccountabilityService } from './fund-accountability.service';
import { Budget } from './entities/budget.entity';
import { BudgetStatus } from './enums/budget.enum';

@Injectable()
export class FundRequisitionService {
  private readonly connection: Connection;
  private readonly requisitionRepo: Repository<FundRequisition>;
  private readonly lineItemRepo: Repository<RequisitionLineItem>;
  private readonly budgetRepo: Repository<Budget>;
  private readonly logger = new Logger(FundRequisitionService.name);

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly tenantContext: TenantContext,
    private readonly auditLog: AuditLogService,
    private readonly makerChecker: MakerCheckerService,
    private readonly accountabilityService: FundAccountabilityService,
    private readonly authorization: AuthorizationService,
  ) {
    this.connection = connection;
    this.requisitionRepo = connection.getRepository(FundRequisition);
    this.lineItemRepo = connection.getRepository(RequisitionLineItem);
    this.budgetRepo = connection.getRepository(Budget);
  }

  async create(dto: CreateRequisitionDto, user: any): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();

    const budget = await this.budgetRepo.findOne({
      where: {
        id: dto.budgetId,
        tenant: { id: tenantId },
        status: BudgetStatus.APPROVED,
      },
    });
    if (!budget) {
      throw new BadRequestException(
        'The selected budget does not exist or is not approved.',
      );
    }
    await this.authorization.assertPermission(
      user,
      'CREATE_REQUISITION',
      budget.groupId,
    );

    const outstanding = await this.requisitionRepo.findOne({
      where: {
        tenant: { id: tenantId },
        groupId: budget.groupId,
        status: RequisitionStatus.DISBURSED,
      },
    });
    if (outstanding) {
      throw new BadRequestException(
        `Requisition ${outstanding.requisitionNumber} has been disbursed but not yet accounted for. Submit an accountability report before creating a new requisition.`,
      );
    }

    const surplusFromPrevious = await this.getPreviousSurplus(
      tenantId,
      budget.groupId,
    );
    const requisitionNumber = await this.generateRequisitionNumber(
      tenantId,
      budget.groupId,
      budget.fiscalYear,
    );

    const req = new FundRequisition();
    req.tenant = { id: tenantId } as Tenant;
    req.budget = { id: dto.budgetId } as Budget;
    req.groupId = budget.groupId;
    req.fiscalYear = budget.fiscalYear;
    req.requisitionNumber = requisitionNumber;
    req.requisitionDate = dto.requisitionDate;
    req.periodStart = dto.periodStart ?? null;
    req.periodEnd = dto.periodEnd ?? null;
    req.currency = dto.currency;
    req.status = RequisitionStatus.DRAFT;
    req.surplusFromPrevious = surplusFromPrevious;
    req.totalRequested = 0;
    req.amountDue = 0;

    const saved = await this.requisitionRepo.save(req);

    if (dto.lineItems?.length) {
      await this.replaceLineItems(saved.id, dto.lineItems);
      await this.recalculateTotals(saved.id);
    }

    await this.auditLog.record({
      tenantId,
      entityType: 'FundRequisition',
      entityId: saved.id,
      action: AuditAction.CREATED,
      newValue: {
        groupId: saved.groupId,
        fiscalYear: saved.fiscalYear,
        requisitionNumber,
        currency: saved.currency,
      },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });

    return this.findOne(saved.id);
  }

  async findAll(
    dto: SearchRequisitionDto,
    user: any,
  ): Promise<FundRequisition[]> {
    const tenantId = this.tenantContext.requireTenant();
    const groupIds = await this.authorization.getGroupIdsByPermission(
      user,
      'VIEW_FINANCE',
    );
    const scopedGroupIds = dto.groupId
      ? groupIds.filter((id) => id === dto.groupId)
      : groupIds;
    if (scopedGroupIds.length === 0) return [];

    const where: any = {
      tenant: { id: tenantId },
      groupId: In(scopedGroupIds),
    };
    if (dto.fiscalYear) where.fiscalYear = dto.fiscalYear;
    if (dto.status) where.status = dto.status;
    return this.requisitionRepo.find({
      where,
      order: { fiscalYear: 'DESC', requisitionNumber: 'ASC' },
    });
  }

  async findOneForUser(id: number, user: any): Promise<FundRequisition> {
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'VIEW_FINANCE',
      req.groupId,
    );
    return req;
  }

  // Loads without a permission check, for use inside operations that do their
  // own. Requests to read a record must go through findOneForUser().
  private async findOne(id: number): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.requisitionRepo.findOne({
      where: { id, tenant: { id: tenantId } },
      relations: ['lineItems'],
      order: { lineItems: { sortOrder: 'ASC' } },
    });
    if (!req) throw new NotFoundException(`Requisition #${id} not found`);
    return req;
  }

  async update(
    id: number,
    dto: UpdateRequisitionDto,
    user: any,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'CREATE_REQUISITION',
      req.groupId,
    );

    if (req.status !== RequisitionStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT requisitions can be edited. Return for revision first.',
      );
    }

    const changes: Array<{ field: string; from: any; to: any }> = [];

    if (dto.periodStart !== undefined && dto.periodStart !== req.periodStart) {
      changes.push({
        field: 'periodStart',
        from: req.periodStart,
        to: dto.periodStart,
      });
      req.periodStart = dto.periodStart;
    }
    if (dto.periodEnd !== undefined && dto.periodEnd !== req.periodEnd) {
      changes.push({
        field: 'periodEnd',
        from: req.periodEnd,
        to: dto.periodEnd,
      });
      req.periodEnd = dto.periodEnd;
    }
    if (dto.currency && dto.currency !== req.currency) {
      changes.push({ field: 'currency', from: req.currency, to: dto.currency });
      req.currency = dto.currency;
    }

    await this.requisitionRepo.save(req);

    if (dto.lineItems !== undefined) {
      await this.replaceLineItems(id, dto.lineItems);
      await this.recalculateTotals(id);
    }

    for (const change of changes) {
      await this.auditLog.record({
        tenantId,
        entityType: 'FundRequisition',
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
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'CREATE_REQUISITION',
      req.groupId,
    );

    if (req.status !== RequisitionStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT requisitions can be deleted.');
    }

    await this.requisitionRepo.remove(req);

    await this.auditLog.record({
      tenantId,
      entityType: 'FundRequisition',
      entityId: id,
      action: AuditAction.DELETED,
      previousValue: {
        groupId: req.groupId,
        fiscalYear: req.fiscalYear,
        requisitionNumber: req.requisitionNumber,
      },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });
  }

  async submitForApproval(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'CREATE_REQUISITION',
      req.groupId,
    );

    if (req.status !== RequisitionStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT requisitions can be submitted.',
      );
    }
    if (!req.lineItems?.length) {
      throw new BadRequestException(
        'Cannot submit a requisition with no line items.',
      );
    }

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.SUBMITTED,
      level: 1,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    req.status = RequisitionStatus.SUBMITTED;
    return this.requisitionRepo.save(req);
  }

  async review(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'REVIEW_REQUISITION',
      req.groupId,
    );

    if (req.status !== RequisitionStatus.SUBMITTED) {
      throw new BadRequestException(
        'Only SUBMITTED requisitions can be reviewed.',
      );
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.REQUISITION,
      id,
      MakerCheckerAction.REVIEWED,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.REVIEWED,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    return req;
  }

  async approve(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'APPROVE_REQUISITION',
      req.groupId,
    );

    if (req.status !== RequisitionStatus.SUBMITTED) {
      throw new BadRequestException(
        'Only SUBMITTED requisitions can be approved.',
      );
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.REQUISITION,
      id,
      MakerCheckerAction.APPROVED,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.APPROVED,
      level: 3,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    req.status = RequisitionStatus.APPROVED;
    return this.requisitionRepo.save(req);
  }

  async seniorApprove(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);

    if (req.status !== RequisitionStatus.APPROVED) {
      throw new BadRequestException(
        'Only APPROVED requisitions can receive senior approval.',
      );
    }

    const config = await this.makerChecker.getConfig(
      tenantId,
      req.groupId,
      MakerCheckerEntityType.REQUISITION,
    );
    if (!config?.seniorApproverUserId) {
      throw new BadRequestException(
        'No senior approver is configured for this requisition.',
      );
    }
    if (config.seniorApproverUserId !== user.id) {
      throw new ForbiddenException(
        'You are not the configured senior approver for this requisition.',
      );
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.REQUISITION,
      id,
      MakerCheckerAction.SENIOR_APPROVED,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.SENIOR_APPROVED,
      level: 4,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    return req;
  }

  async reject(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'REVIEW_REQUISITION',
      req.groupId,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.REJECTED,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    req.status = RequisitionStatus.DRAFT;
    return this.requisitionRepo.save(req);
  }

  async returnForRevision(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();
    const req = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'REVIEW_REQUISITION',
      req.groupId,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.RETURNED_FOR_REVISION,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    req.status = RequisitionStatus.DRAFT;
    return this.requisitionRepo.save(req);
  }

  async disburse(
    id: number,
    dto: DisburseRequisitionDto,
    user: any,
  ): Promise<FundRequisition> {
    const tenantId = this.tenantContext.requireTenant();

    // Pre-flight check outside the lock (fast path for bad status).
    const req = await this.findOne(id);
    if (req.status !== RequisitionStatus.APPROVED) {
      throw new BadRequestException(
        'Only APPROVED requisitions can be disbursed.',
      );
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.REQUISITION,
      id,
      MakerCheckerAction.DISBURSED,
      { groupId: req.groupId, amount: Number(req.amountDue) },
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.REQUISITION,
      entityId: id,
      action: MakerCheckerAction.DISBURSED,
      level: 3,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes: dto.notes,
    });

    // Lock the row, then re-read surplus and flip status atomically.
    // Without this, two concurrent disbursals of the same requisition could
    // both compute the same surplus and produce a stale amountDue.
    await this.connection.transaction(async (manager) => {
      const lockedReq = await manager.findOne(FundRequisition, {
        where: { id, tenant: { id: tenantId } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedReq || lockedReq.status !== RequisitionStatus.APPROVED) {
        throw new BadRequestException(
          'Only APPROVED requisitions can be disbursed.',
        );
      }

      // Always refresh surplus at disbursal — a cycle may have closed after
      // this requisition was created. Pass req.id so only cycles from earlier
      // requisitions are counted (prevents double-applying surplus).
      const latestSurplus = await this.getPreviousSurplus(
        tenantId,
        lockedReq.groupId,
        lockedReq.id,
      );
      lockedReq.surplusFromPrevious = latestSurplus;
      // Clamp to 0 — surplus can exceed totalRequested for a small requisition.
      lockedReq.amountDue = Math.max(
        0,
        Number(lockedReq.totalRequested) - latestSurplus,
      );
      lockedReq.disbursedFromAccountId = dto.disbursedFromAccountId;
      lockedReq.status = RequisitionStatus.DISBURSED;

      await manager.save(FundRequisition, lockedReq);
    });

    await this.auditLog.record({
      tenantId,
      entityType: 'FundRequisition',
      entityId: id,
      action: AuditAction.UPDATED,
      field: 'disbursedFromAccountId',
      previousValue: null,
      newValue: dto.disbursedFromAccountId,
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });

    return this.findOne(id);
  }

  async getHistory(id: number, user: any) {
    const tenantId = this.tenantContext.requireTenant();
    await this.findOneForUser(id, user);
    return this.makerChecker.getHistory(
      tenantId,
      MakerCheckerEntityType.REQUISITION,
      id,
    );
  }

  private async generateRequisitionNumber(
    tenantId: number,
    groupId: number,
    fiscalYear: number,
  ): Promise<string> {
    const count = await this.requisitionRepo.count({
      where: { tenant: { id: tenantId }, groupId, fiscalYear },
    });
    const seq = String(count + 1).padStart(3, '0');
    return `${fiscalYear}-${seq}`;
  }

  private async getPreviousSurplus(
    tenantId: number,
    groupId: number,
    beforeRequisitionId?: number,
  ): Promise<number> {
    return this.accountabilityService.getPreviousSurplus(
      tenantId,
      groupId,
      beforeRequisitionId,
    );
  }

  private async replaceLineItems(
    requisitionId: number,
    items: Array<{
      accountCode: string;
      description: string;
      requestedAmount: number;
      sortOrder?: number;
    }>,
  ): Promise<void> {
    await this.lineItemRepo.delete({ requisition: { id: requisitionId } });

    const entities = items.map((item, idx) => {
      const li = new RequisitionLineItem();
      li.requisition = { id: requisitionId } as FundRequisition;
      li.accountCode = item.accountCode.toUpperCase();
      li.description = item.description;
      li.requestedAmount = item.requestedAmount;
      li.approvedAmount = null;
      li.sortOrder = item.sortOrder ?? idx;
      return li;
    });

    if (entities.length) {
      await this.lineItemRepo.save(entities);
    }
  }

  private async recalculateTotals(requisitionId: number): Promise<void> {
    const items = await this.lineItemRepo.find({
      where: { requisition: { id: requisitionId } },
    });

    const totalRequested = items.reduce(
      (sum, li) => sum + Number(li.requestedAmount),
      0,
    );

    const req = await this.requisitionRepo.findOne({
      where: { id: requisitionId },
    });
    if (!req) return;

    req.totalRequested = totalRequested;
    req.amountDue = totalRequested - Number(req.surplusFromPrevious);
    await this.requisitionRepo.save(req);
  }
}
