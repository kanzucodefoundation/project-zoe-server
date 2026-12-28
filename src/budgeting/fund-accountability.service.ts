import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Connection, In, QueryFailedError, Repository } from 'typeorm';
import { FundAccountability } from './entities/fund-accountability.entity';
import { AccountabilityLineItem } from './entities/accountability-line-item.entity';
import { FundRequisition } from './entities/fund-requisition.entity';
import { RequisitionLineItem } from './entities/requisition-line-item.entity';
import { AccountabilityStatus } from './enums/accountability.enum';
import { RequisitionStatus } from './enums/requisition.enum';
import {
  AddUnplannedLineItemDto,
  CreateAccountabilityDto,
  SearchAccountabilityDto,
  UpdateAccountabilityDto,
} from './dto/accountability.dto';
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
import { MakerCheckerLog } from '../maker-checker/entities/maker-checker-log.entity';

@Injectable()
export class FundAccountabilityService {
  private readonly accountabilityRepo: Repository<FundAccountability>;
  private readonly lineItemRepo: Repository<AccountabilityLineItem>;
  private readonly requisitionRepo: Repository<FundRequisition>;
  private readonly reqLineItemRepo: Repository<RequisitionLineItem>;
  private readonly logger = new Logger(FundAccountabilityService.name);

  private readonly connection: Connection;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly tenantContext: TenantContext,
    private readonly auditLog: AuditLogService,
    private readonly makerChecker: MakerCheckerService,
    private readonly authorization: AuthorizationService,
  ) {
    this.connection = connection;
    this.accountabilityRepo = connection.getRepository(FundAccountability);
    this.lineItemRepo = connection.getRepository(AccountabilityLineItem);
    this.requisitionRepo = connection.getRepository(FundRequisition);
    this.reqLineItemRepo = connection.getRepository(RequisitionLineItem);
  }

  async create(
    dto: CreateAccountabilityDto,
    user: any,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();

    const requisition = await this.requisitionRepo.findOne({
      where: { id: dto.requisitionId, tenant: { id: tenantId } },
      relations: ['lineItems'],
      order: { lineItems: { sortOrder: 'ASC' } },
    });
    if (!requisition) {
      throw new NotFoundException(
        `Requisition #${dto.requisitionId} not found`,
      );
    }
    await this.authorization.assertPermission(
      user,
      'SUBMIT_ACCOUNTABILITY',
      requisition.groupId,
    );
    if (requisition.status !== RequisitionStatus.DISBURSED) {
      throw new BadRequestException(
        'Accountability can only be created against a DISBURSED requisition.',
      );
    }

    const existing = await this.accountabilityRepo.findOne({
      where: { tenant: { id: tenantId }, requisitionId: dto.requisitionId },
    });
    if (existing) {
      throw new ConflictException(
        `An accountability already exists for requisition #${dto.requisitionId}.`,
      );
    }

    const accountability = new FundAccountability();
    accountability.tenant = { id: tenantId } as Tenant;
    accountability.requisitionId = dto.requisitionId;
    accountability.groupId = requisition.groupId;
    accountability.amountReceived = Number(requisition.amountDue);
    accountability.additionalFundsReceived = 0;
    accountability.closingBalance = 0;
    accountability.status = AccountabilityStatus.DRAFT;

    let saved: FundAccountability;
    try {
      saved = await this.accountabilityRepo.save(accountability);
    } catch (err) {
      if (err instanceof QueryFailedError && (err as any).code === '23505') {
        throw new ConflictException(
          `An accountability already exists for requisition #${dto.requisitionId}.`,
        );
      }
      throw err;
    }

    // Pre-populate line items from the requisition's lines
    if (requisition.lineItems?.length) {
      const lineItems = requisition.lineItems.map((reqLine, idx) => {
        const li = new AccountabilityLineItem();
        li.accountability = { id: saved.id } as FundAccountability;
        li.requisitionLineItemId = reqLine.id;
        li.accountCode = reqLine.accountCode;
        li.description = reqLine.description;
        li.amountBudgeted = Number(
          reqLine.approvedAmount ?? reqLine.requestedAmount,
        );
        li.amountExpended = 0;
        li.variance = li.amountBudgeted;
        li.sortOrder = idx;
        return li;
      });
      await this.lineItemRepo.save(lineItems);
    }

    await this.auditLog.record({
      tenantId,
      entityType: 'FundAccountability',
      entityId: saved.id,
      action: AuditAction.CREATED,
      newValue: {
        requisitionId: dto.requisitionId,
        groupId: requisition.groupId,
        amountReceived: saved.amountReceived,
      },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });

    return this.findOne(saved.id);
  }

  async findAll(
    dto: SearchAccountabilityDto,
    user: any,
  ): Promise<FundAccountability[]> {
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
    if (dto.status) where.status = dto.status;
    if (dto.requisitionId) where.requisitionId = dto.requisitionId;
    return this.accountabilityRepo.find({
      where,
      order: { id: 'DESC' },
    });
  }

  async findOneForUser(id: number, user: any): Promise<FundAccountability> {
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'VIEW_FINANCE',
      acc.groupId,
    );
    return acc;
  }

  // Loads without a permission check, for use inside operations that do their
  // own. Requests to read a record must go through findOneForUser().
  private async findOne(id: number): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();
    const acc = await this.accountabilityRepo.findOne({
      where: { id, tenant: { id: tenantId } },
      relations: ['lineItems', 'requisition'],
      order: { lineItems: { sortOrder: 'ASC' } },
    });
    if (!acc) throw new NotFoundException(`Accountability #${id} not found`);
    return acc;
  }

  async update(
    id: number,
    dto: UpdateAccountabilityDto,
    user: any,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'SUBMIT_ACCOUNTABILITY',
      acc.groupId,
    );

    if (acc.status !== AccountabilityStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT accountabilities can be edited. Return for revision first.',
      );
    }

    const changes: Array<{ field: string; from: any; to: any }> = [];

    if (
      dto.amountReceived !== undefined &&
      Number(dto.amountReceived) !== Number(acc.amountReceived)
    ) {
      changes.push({
        field: 'amountReceived',
        from: acc.amountReceived,
        to: dto.amountReceived,
      });
      acc.amountReceived = dto.amountReceived;
    }
    if (
      dto.additionalFundsReceived !== undefined &&
      Number(dto.additionalFundsReceived) !==
        Number(acc.additionalFundsReceived)
    ) {
      changes.push({
        field: 'additionalFundsReceived',
        from: acc.additionalFundsReceived,
        to: dto.additionalFundsReceived,
      });
      acc.additionalFundsReceived = dto.additionalFundsReceived;
    }

    await this.accountabilityRepo.save(acc);

    if (dto.lineItems?.length) {
      for (const update of dto.lineItems) {
        const li = await this.lineItemRepo.findOne({
          where: { id: update.id, accountability: { id } },
        });
        if (!li) continue;
        li.amountExpended = update.amountExpended;
        li.variance = Number(li.amountBudgeted) - Number(update.amountExpended);
        await this.lineItemRepo.save(li);
      }
    }

    for (const change of changes) {
      await this.auditLog.record({
        tenantId,
        entityType: 'FundAccountability',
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
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'SUBMIT_ACCOUNTABILITY',
      acc.groupId,
    );

    if (acc.status !== AccountabilityStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT accountabilities can be deleted.',
      );
    }

    await this.accountabilityRepo.remove(acc);

    await this.auditLog.record({
      tenantId,
      entityType: 'FundAccountability',
      entityId: id,
      action: AuditAction.DELETED,
      previousValue: { requisitionId: acc.requisitionId, groupId: acc.groupId },
      performedById: user?.id,
      performedByName: user?.name ?? user?.username ?? 'system',
    });
  }

  async addUnplannedLineItem(
    id: number,
    dto: AddUnplannedLineItemDto,
    user: any,
  ): Promise<AccountabilityLineItem> {
    const tenantId = this.tenantContext.requireTenant();

    // Checked before the transaction so no row lock is held meanwhile
    const target = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'SUBMIT_ACCOUNTABILITY',
      target.groupId,
    );

    return this.connection.transaction(async (manager) => {
      // Lock without relations — PostgreSQL rejects FOR UPDATE with LEFT JOIN
      const acc = await manager.findOne(FundAccountability, {
        where: { id, tenant: { id: tenantId } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!acc) throw new NotFoundException(`Accountability #${id} not found`);
      if (acc.status !== AccountabilityStatus.DRAFT) {
        throw new BadRequestException(
          'Line items can only be added to DRAFT accountabilities.',
        );
      }

      // Load line items separately — parent lock is still held
      const existingItems = await manager.find(AccountabilityLineItem, {
        where: { accountability: { id } },
        order: { sortOrder: 'ASC' },
      });
      const maxSort = existingItems.length
        ? Math.max(...existingItems.map((li) => li.sortOrder))
        : -1;

      const li = new AccountabilityLineItem();
      li.accountability = { id } as FundAccountability;
      li.requisitionLineItemId = null;
      li.accountCode = dto.accountCode.toUpperCase();
      li.description = dto.description;
      li.amountBudgeted = 0;
      li.amountExpended = dto.amountExpended;
      li.variance = 0 - dto.amountExpended;
      li.sortOrder = dto.sortOrder ?? maxSort + 1;

      return manager.save(AccountabilityLineItem, li);
    });
  }

  async removeUnplannedLineItem(
    accountabilityId: number,
    lineItemId: number,
    user: any,
  ): Promise<void> {
    const tenantId = this.tenantContext.requireTenant();

    // Checked before the transaction so no row lock is held meanwhile
    const target = await this.findOne(accountabilityId);
    await this.authorization.assertPermission(
      user,
      'SUBMIT_ACCOUNTABILITY',
      target.groupId,
    );

    await this.connection.transaction(async (manager) => {
      // Lock without relations — PostgreSQL rejects FOR UPDATE with LEFT JOIN
      const acc = await manager.findOne(FundAccountability, {
        where: { id: accountabilityId, tenant: { id: tenantId } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!acc)
        throw new NotFoundException(
          `Accountability #${accountabilityId} not found`,
        );
      if (acc.status !== AccountabilityStatus.DRAFT) {
        throw new BadRequestException(
          'Line items can only be removed from DRAFT accountabilities.',
        );
      }

      const li = await manager.findOne(AccountabilityLineItem, {
        where: { id: lineItemId, accountability: { id: accountabilityId } },
      });
      if (!li) {
        throw new NotFoundException(`Line item #${lineItemId} not found`);
      }
      if (li.requisitionLineItemId !== null) {
        throw new BadRequestException(
          'Only unplanned line items (not from the original requisition) can be deleted.',
        );
      }

      await manager.remove(AccountabilityLineItem, li);
    });
  }

  async getClosingBalance(id: number, user: any) {
    await this.findOneForUser(id, user);
    return this.computeClosingBalance(id);
  }

  // No permission check: also used by close(). Requests go through
  // getClosingBalance().
  async computeClosingBalance(id: number): Promise<{
    amountReceived: number;
    additionalFundsReceived: number;
    totalReceived: number;
    totalExpended: number;
    closingBalance: number;
  }> {
    const acc = await this.findOne(id);
    const lineItems = await this.lineItemRepo.find({
      where: { accountability: { id } },
    });

    const totalReceived =
      Number(acc.amountReceived) +
      Number(acc.additionalFundsReceived) +
      Number(acc.requisition?.surplusFromPrevious ?? 0);
    const totalExpended = lineItems.reduce(
      (sum, li) => sum + Number(li.amountExpended),
      0,
    );
    const closingBalance = totalReceived - totalExpended;

    return {
      amountReceived: Number(acc.amountReceived),
      additionalFundsReceived: Number(acc.additionalFundsReceived),
      totalReceived,
      totalExpended,
      closingBalance,
    };
  }

  async submitForApproval(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();

    // Pre-flight check outside the lock (fast path for bad status)
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'SUBMIT_ACCOUNTABILITY',
      acc.groupId,
    );
    if (acc.status !== AccountabilityStatus.DRAFT) {
      throw new BadRequestException(
        'Only DRAFT accountabilities can be submitted.',
      );
    }
    if (!acc.lineItems?.length) {
      throw new BadRequestException(
        'Cannot submit an accountability with no line items.',
      );
    }

    // Lock, record the submission log, and flip status atomically so a concurrent
    // rejected request cannot leave an orphaned SUBMITTED log entry.
    await this.connection.transaction(async (manager) => {
      const locked = await manager.findOne(FundAccountability, {
        where: { id, tenant: { id: tenantId } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked || locked.status !== AccountabilityStatus.DRAFT) {
        throw new BadRequestException(
          'Only DRAFT accountabilities can be submitted.',
        );
      }

      const logEntry = new MakerCheckerLog();
      logEntry.tenant = { id: tenantId } as Tenant;
      logEntry.entityType = MakerCheckerEntityType.ACCOUNTABILITY;
      logEntry.entityId = id;
      logEntry.action = MakerCheckerAction.SUBMITTED;
      logEntry.level = 1;
      logEntry.performedById = user.id;
      logEntry.performedByName = user.name ?? user.username;
      logEntry.notes = notes ?? null;
      await manager.save(MakerCheckerLog, logEntry);

      locked.status = AccountabilityStatus.SUBMITTED;
      await manager.save(FundAccountability, locked);
    });

    return this.findOne(id);
  }

  async review(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'REVIEW_ACCOUNTABILITY',
      acc.groupId,
    );

    if (acc.status !== AccountabilityStatus.SUBMITTED) {
      throw new BadRequestException(
        'Only SUBMITTED accountabilities can be reviewed.',
      );
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.ACCOUNTABILITY,
      id,
      MakerCheckerAction.REVIEWED,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.ACCOUNTABILITY,
      entityId: id,
      action: MakerCheckerAction.REVIEWED,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    return acc;
  }

  async approve(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'APPROVE_ACCOUNTABILITY',
      acc.groupId,
    );

    if (acc.status !== AccountabilityStatus.SUBMITTED) {
      throw new BadRequestException(
        'Only SUBMITTED accountabilities can be approved.',
      );
    }

    await this.makerChecker.assertCanAdvance(
      tenantId,
      MakerCheckerEntityType.ACCOUNTABILITY,
      id,
      MakerCheckerAction.APPROVED,
    );

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.ACCOUNTABILITY,
      entityId: id,
      action: MakerCheckerAction.APPROVED,
      level: 3,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    acc.status = AccountabilityStatus.APPROVED;
    return this.accountabilityRepo.save(acc);
  }

  async reject(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'REVIEW_ACCOUNTABILITY',
      acc.groupId,
    );

    if (acc.requisition?.status === RequisitionStatus.CLOSED) {
      throw new BadRequestException(
        'Cannot revise an accountability whose cycle is already closed.',
      );
    }

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.ACCOUNTABILITY,
      entityId: id,
      action: MakerCheckerAction.REJECTED,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    acc.status = AccountabilityStatus.DRAFT;
    return this.accountabilityRepo.save(acc);
  }

  async returnForRevision(
    id: number,
    user: any,
    notes?: string,
  ): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'REVIEW_ACCOUNTABILITY',
      acc.groupId,
    );

    if (acc.requisition?.status === RequisitionStatus.CLOSED) {
      throw new BadRequestException(
        'Cannot revise an accountability whose cycle is already closed.',
      );
    }

    await this.makerChecker.recordAction({
      tenantId,
      entityType: MakerCheckerEntityType.ACCOUNTABILITY,
      entityId: id,
      action: MakerCheckerAction.RETURNED_FOR_REVISION,
      level: 2,
      performedById: user.id,
      performedByName: user.name ?? user.username,
      notes,
    });

    acc.status = AccountabilityStatus.DRAFT;
    return this.accountabilityRepo.save(acc);
  }

  /**
   * Closes the accountability cycle:
   * - Computes and persists closing balance
   * - Marks the linked FundRequisition as CLOSED
   * The closing balance is then available as surplusFromPrevious on the next requisition.
   */
  async close(id: number, user: any): Promise<FundAccountability> {
    const tenantId = this.tenantContext.requireTenant();

    // Pre-flight: fast path for bad status before acquiring locks.
    const acc = await this.findOne(id);
    await this.authorization.assertPermission(
      user,
      'APPROVE_ACCOUNTABILITY',
      acc.groupId,
    );
    if (acc.status !== AccountabilityStatus.APPROVED) {
      throw new BadRequestException(
        'Only APPROVED accountabilities can be closed.',
      );
    }

    // Balance is computed before the transaction. The accountability is APPROVED
    // so update() rejects concurrent line-item edits — the balance is stable.
    const { closingBalance } = await this.computeClosingBalance(id);

    // Lock both rows and write them atomically. A crash between the two saves
    // in the old code left closingBalance written but the requisition still
    // DISBURSED, making the surplus invisible to future requisitions.
    await this.connection.transaction(async (manager) => {
      const lockedAcc = await manager.findOne(FundAccountability, {
        where: { id, tenant: { id: tenantId } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedAcc || lockedAcc.status !== AccountabilityStatus.APPROVED) {
        throw new BadRequestException(
          'Only APPROVED accountabilities can be closed.',
        );
      }
      lockedAcc.closingBalance = closingBalance;
      await manager.save(FundAccountability, lockedAcc);

      const requisition = await manager.findOne(FundRequisition, {
        where: { id: lockedAcc.requisitionId, tenant: { id: tenantId } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!requisition) {
        throw new NotFoundException(
          `Requisition #${lockedAcc.requisitionId} not found`,
        );
      }
      if (requisition.status !== RequisitionStatus.DISBURSED) {
        throw new BadRequestException(
          'The linked requisition must be DISBURSED before closing accountability.',
        );
      }
      requisition.status = RequisitionStatus.CLOSED;
      await manager.save(FundRequisition, requisition);
    });

    await this.auditLog.record({
      tenantId,
      entityType: 'FundAccountability',
      entityId: id,
      action: AuditAction.UPDATED,
      field: 'closingBalance',
      previousValue: null,
      newValue: closingBalance,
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
      MakerCheckerEntityType.ACCOUNTABILITY,
      id,
    );
  }

  /**
   * Returns the closing balance from the most recent APPROVED accountability
   * linked to a CLOSED requisition for this group. Called by FundRequisitionService
   * when creating a new requisition.
   */
  async getPreviousSurplus(
    tenantId: number,
    groupId: number,
    beforeRequisitionId?: number,
  ): Promise<number> {
    const qb = this.accountabilityRepo
      .createQueryBuilder('acc')
      .innerJoin('fund_requisition', 'req', 'req.id = acc."requisitionId"')
      .where('acc."tenantId" = :tenantId', { tenantId })
      .andWhere('acc."groupId" = :groupId', { groupId })
      .andWhere('req.status = :closed', { closed: RequisitionStatus.CLOSED })
      .andWhere('acc.status = :approved', {
        approved: AccountabilityStatus.APPROVED,
      })
      .orderBy('req."requisitionDate"', 'DESC')
      .addOrderBy('req.id', 'DESC')
      .select('acc."closingBalance"');

    if (beforeRequisitionId !== undefined) {
      qb.andWhere('req.id < :beforeRequisitionId', { beforeRequisitionId });
    }

    const result = await qb.getRawOne<{ closingBalance: string }>();
    return result ? Number(result.closingBalance) : 0;
  }
}
