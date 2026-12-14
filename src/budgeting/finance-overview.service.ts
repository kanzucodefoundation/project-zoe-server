import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Connection, In, Like, Not, Repository } from 'typeorm';
import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import { FundRequisition } from './entities/fund-requisition.entity';
import { FundAccountability } from './entities/fund-accountability.entity';
import { BudgetStatus } from './enums/budget.enum';
import { RequisitionStatus } from './enums/requisition.enum';
import { AccountabilityStatus } from './enums/accountability.enum';
import { MakerCheckerConfig } from '../maker-checker/entities/maker-checker-config.entity';
import { MakerCheckerLog } from '../maker-checker/entities/maker-checker-log.entity';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from '../maker-checker/enums/maker-checker.enum';
import { GroupPermissionsService } from '../groups/services/group-permissions.service';
import { TenantContext } from '../shared/tenant/tenant-context';
import Group from '../groups/entities/group.entity';
import {
  GroupOverviewResult,
  GroupOverviewRow,
  GroupOverviewTotals,
  PendingActionItem,
  PendingMyActionResult,
} from './dto/finance-overview.dto';

@Injectable()
export class FinanceOverviewService {
  private readonly budgetRepo: Repository<Budget>;
  private readonly lineItemRepo: Repository<BudgetLineItem>;
  private readonly requisitionRepo: Repository<FundRequisition>;
  private readonly accountabilityRepo: Repository<FundAccountability>;
  private readonly groupRepo: Repository<Group>;
  private readonly configRepo: Repository<MakerCheckerConfig>;
  private readonly logRepo: Repository<MakerCheckerLog>;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly groupPermissions: GroupPermissionsService,
    private readonly tenantContext: TenantContext,
  ) {
    this.budgetRepo = connection.getRepository(Budget);
    this.lineItemRepo = connection.getRepository(BudgetLineItem);
    this.requisitionRepo = connection.getRepository(FundRequisition);
    this.accountabilityRepo = connection.getRepository(FundAccountability);
    this.groupRepo = connection.getRepository(Group);
    this.configRepo = connection.getRepository(MakerCheckerConfig);
    this.logRepo = connection.getRepository(MakerCheckerLog);
  }

  async getGroupOverview(
    groupId: number,
    user: any,
  ): Promise<GroupOverviewResult> {
    const tenantId = this.tenantContext.requireTenant();

    const hasPermission = await this.groupPermissions.hasPermissionForGroup(
      user,
      groupId,
    );
    if (!hasPermission) {
      throw new ForbiddenException(
        'You do not have permission to view this group.',
      );
    }

    const group = await this.groupRepo.findOne({
      where: { id: groupId, tenant: { id: tenantId } },
    });
    if (!group) {
      throw new NotFoundException(`Group ${groupId} not found.`);
    }

    const children = await this.groupRepo.find({
      where: { parentId: groupId, tenant: { id: tenantId } },
      order: { name: 'ASC' },
    });

    if (children.length === 0) {
      // Leaf node — return requisition detail for this group directly
      const leafRequisitions = await this.requisitionRepo.find({
        where: { tenant: { id: tenantId }, groupId },
        relations: ['lineItems'],
        order: { fiscalYear: 'DESC', requisitionNumber: 'ASC' },
      });
      const leafFinancials = await this.computeFinancials(tenantId, [groupId]);
      const leafTotals: GroupOverviewTotals = {
        ...leafFinancials,
        variance: leafFinancials.budget - leafFinancials.disbursed,
        pendingMyAction: 0,
      };
      return {
        groupId,
        groupName: group.name,
        isLeaf: true,
        rows: [],
        leafRequisitions,
        totals: leafTotals,
      };
    }

    // Compute all pending items for user once; distribute to child rows
    const allPendingItems = await this.getPendingMyActionItems(user, tenantId);
    const pendingByGroup = new Map<number, number>();
    for (const item of allPendingItems) {
      pendingByGroup.set(
        item.groupId,
        (pendingByGroup.get(item.groupId) ?? 0) + 1,
      );
    }

    const rows: GroupOverviewRow[] = [];

    for (const child of children) {
      const subtreeIds = await this.groupPermissions.getDescendantGroupIds([
        child.id,
      ]);
      const allGroupIds = [child.id, ...subtreeIds];

      const {
        budget,
        disbursed,
        accounted,
        openAdvances,
        oldestOpenAdvanceDays,
      } = await this.computeFinancials(tenantId, allGroupIds);

      // Count pending-my-action for all groups in this child's subtree
      let pendingMyAction = 0;
      for (const gid of allGroupIds) {
        pendingMyAction += pendingByGroup.get(gid) ?? 0;
      }

      rows.push({
        groupId: child.id,
        groupName: child.name,
        budget,
        disbursed,
        accounted,
        variance: budget - disbursed,
        openAdvances,
        oldestOpenAdvanceDays,
        pendingMyAction,
      });
    }

    // If every child row has no financial data in its subtree, this group is
    // the financial leaf — budget records live here, not below. Fall back to
    // requisition detail view rather than showing an all-zero table.
    const isFinanciallyEmpty = rows.every(
      (r) =>
        r.budget === 0 &&
        r.disbursed === 0 &&
        r.accounted === 0 &&
        r.openAdvances === 0 &&
        r.pendingMyAction === 0,
    );

    if (isFinanciallyEmpty) {
      const leafRequisitions = await this.requisitionRepo.find({
        where: { tenant: { id: tenantId }, groupId },
        relations: ['lineItems'],
        order: { fiscalYear: 'DESC', requisitionNumber: 'ASC' },
      });
      const leafFinancials = await this.computeFinancials(tenantId, [groupId]);
      const leafTotals: GroupOverviewTotals = {
        ...leafFinancials,
        variance: leafFinancials.budget - leafFinancials.disbursed,
        pendingMyAction: 0,
      };
      return {
        groupId,
        groupName: group.name,
        isLeaf: true,
        rows: [],
        leafRequisitions,
        totals: leafTotals,
      };
    }

    // Include any budgets/requisitions belonging directly to the queried group
    const ownFinancials = await this.computeFinancials(tenantId, [groupId]);

    const combineOldest = (a: number | null, b: number | null) => {
      if (a === null) return b;
      if (b === null) return a;
      return Math.max(a, b);
    };

    const totals: GroupOverviewTotals = {
      budget: rows.reduce((s, r) => s + r.budget, 0) + ownFinancials.budget,
      disbursed:
        rows.reduce((s, r) => s + r.disbursed, 0) + ownFinancials.disbursed,
      accounted:
        rows.reduce((s, r) => s + r.accounted, 0) + ownFinancials.accounted,
      variance:
        rows.reduce((s, r) => s + r.variance, 0) +
        (ownFinancials.budget - ownFinancials.disbursed),
      openAdvances:
        rows.reduce((s, r) => s + r.openAdvances, 0) +
        ownFinancials.openAdvances,
      oldestOpenAdvanceDays: combineOldest(
        rows.reduce<number | null>(
          (oldest, r) => combineOldest(oldest, r.oldestOpenAdvanceDays),
          null,
        ),
        ownFinancials.oldestOpenAdvanceDays,
      ),
      pendingMyAction: rows.reduce((s, r) => s + r.pendingMyAction, 0),
    };

    return {
      groupId,
      groupName: group.name,
      isLeaf: false,
      rows,
      totals,
    };
  }

  async getPendingMyAction(user: any): Promise<PendingMyActionResult> {
    const tenantId = this.tenantContext.requireTenant();
    const items = await this.getPendingMyActionItems(user, tenantId);

    const budgets = items.filter(
      (i) => i.entityType === MakerCheckerEntityType.BUDGET,
    );
    const requisitions = items.filter(
      (i) => i.entityType === MakerCheckerEntityType.REQUISITION,
    );
    const accountabilities = items.filter(
      (i) => i.entityType === MakerCheckerEntityType.ACCOUNTABILITY,
    );

    return {
      budgets,
      requisitions,
      accountabilities,
      total: items.length,
    };
  }

  // --- Private helpers ---

  private async computeFinancials(
    tenantId: number,
    allGroupIds: number[],
  ): Promise<{
    budget: number;
    disbursed: number;
    accounted: number;
    openAdvances: number;
    oldestOpenAdvanceDays: number | null;
  }> {
    if (allGroupIds.length === 0) {
      return {
        budget: 0,
        disbursed: 0,
        accounted: 0,
        openAdvances: 0,
        oldestOpenAdvanceDays: null,
      };
    }

    // Budget: sum line items of the most-recent APPROVED budget per location group
    const approvedBudgets = await this.budgetRepo.find({
      where: {
        tenant: { id: tenantId },
        groupId: In(allGroupIds),
        status: BudgetStatus.APPROVED,
      },
    });

    const latestFiscalYearByGroup = new Map<number, number>();
    for (const b of approvedBudgets) {
      const current = latestFiscalYearByGroup.get(b.groupId);
      if (current === undefined || b.fiscalYear > current) {
        latestFiscalYearByGroup.set(b.groupId, b.fiscalYear);
      }
    }

    const relevantBudgetIds = approvedBudgets
      .filter((b) => latestFiscalYearByGroup.get(b.groupId) === b.fiscalYear)
      .map((b) => b.id);

    let totalBudget = 0;
    if (relevantBudgetIds.length > 0) {
      const lineItems = await this.lineItemRepo.find({
        where: {
          budget: { id: In(relevantBudgetIds) },
          accountCode: Not(Like('Y%')), // exclude income (Y-codes) from expenditure total
        },
      });
      totalBudget = lineItems.reduce(
        (sum, li) => sum + Number(li.budgetedAmount),
        0,
      );
    }

    // Requisitions: DISBURSED (open advances) + CLOSED (accounted)
    const requisitions = await this.requisitionRepo.find({
      where: {
        tenant: { id: tenantId },
        groupId: In(allGroupIds),
        status: In([RequisitionStatus.DISBURSED, RequisitionStatus.CLOSED]),
      },
    });

    // Scope budget comparison to the same fiscal year as the latest approved budget.
    // Open advances are tracked across all years — an outstanding advance is
    // outstanding regardless of which year's budget it came from.
    const inBudgetFiscalYear = requisitions.filter(
      (r) => latestFiscalYearByGroup.get(r.groupId) === r.fiscalYear,
    );

    const disbursed = inBudgetFiscalYear.reduce(
      (sum, r) => sum + Number(r.amountDue),
      0,
    );
    const accounted = inBudgetFiscalYear
      .filter((r) => r.status === RequisitionStatus.CLOSED)
      .reduce((sum, r) => sum + Number(r.amountDue), 0);

    const openReqs = requisitions.filter(
      (r) => r.status === RequisitionStatus.DISBURSED,
    );
    const openAdvances = openReqs.length;

    let oldestOpenAdvanceDays: number | null = null;
    if (openReqs.length > 0) {
      const openReqIds = openReqs.map((r) => r.id);
      const disbursedLogs = await this.logRepo.find({
        where: {
          tenant: { id: tenantId },
          entityType: MakerCheckerEntityType.REQUISITION,
          entityId: In(openReqIds),
          action: MakerCheckerAction.DISBURSED,
        },
        order: { createdAt: 'ASC' },
      });

      if (disbursedLogs.length > 0) {
        const oldest = disbursedLogs[0].createdAt;
        const now = new Date();
        oldestOpenAdvanceDays = Math.floor(
          (now.getTime() - oldest.getTime()) / (1000 * 60 * 60 * 24),
        );
      }
    }

    return {
      budget: totalBudget,
      disbursed,
      accounted,
      openAdvances,
      oldestOpenAdvanceDays,
    };
  }

  private async getPendingMyActionItems(
    user: any,
    tenantId: number,
  ): Promise<PendingActionItem[]> {
    const userId: number = user?.id;
    if (!userId) return [];

    // Find all configs where this user is any checker role
    const configs = await this.configRepo.find({
      where: [
        { tenant: { id: tenantId }, reviewerUserId: userId },
        { tenant: { id: tenantId }, approverUserId: userId },
        { tenant: { id: tenantId }, seniorApproverUserId: userId },
      ],
    });

    if (configs.length === 0) return [];

    // Load group names
    const groupIds = [...new Set(configs.map((c) => c.groupId))];
    const groups = await this.groupRepo.find({
      where: { id: In(groupIds), tenant: { id: tenantId } },
      select: ['id', 'name'],
    });
    const groupNameMap = new Map(groups.map((g) => [g.id, g.name]));

    const items: PendingActionItem[] = [];

    // Process budgets
    const budgetConfigs = configs.filter(
      (c) => c.entityType === MakerCheckerEntityType.BUDGET,
    );
    if (budgetConfigs.length > 0) {
      const budgetGroupIds = budgetConfigs.map((c) => c.groupId);
      const submittedBudgets = await this.budgetRepo.find({
        where: {
          tenant: { id: tenantId },
          groupId: In(budgetGroupIds),
          status: BudgetStatus.SUBMITTED,
        },
      });
      if (submittedBudgets.length > 0) {
        const budgetLogs = await this.logRepo.find({
          where: {
            tenant: { id: tenantId },
            entityType: MakerCheckerEntityType.BUDGET,
            entityId: In(submittedBudgets.map((b) => b.id)),
          },
          order: { createdAt: 'ASC' },
        });
        const logsByBudget = this.groupLogsByEntity(budgetLogs);

        for (const budget of submittedBudgets) {
          const config = budgetConfigs.find(
            (c) => c.groupId === budget.groupId,
          );
          if (!config) continue;
          const logs = logsByBudget.get(budget.id) ?? [];
          const nextAction = this.getNextRequiredAction(logs);
          if (!nextAction) continue;

          const isMyTurn =
            (nextAction === MakerCheckerAction.REVIEWED &&
              config.reviewerUserId === userId) ||
            (nextAction === MakerCheckerAction.APPROVED &&
              config.approverUserId === userId);

          if (isMyTurn) {
            const firstLog = logs[0];
            const daysWaiting = firstLog
              ? Math.floor(
                  (Date.now() - firstLog.createdAt.getTime()) /
                    (1000 * 60 * 60 * 24),
                )
              : 0;
            items.push({
              entityType: MakerCheckerEntityType.BUDGET,
              entityId: budget.id,
              entityRef: `Budget ${budget.fiscalYear}`,
              groupId: budget.groupId,
              groupName:
                groupNameMap.get(budget.groupId) ?? String(budget.groupId),
              currentStatus: budget.status,
              daysWaiting,
            });
          }
        }
      }
    }

    // Process requisitions
    const reqConfigs = configs.filter(
      (c) => c.entityType === MakerCheckerEntityType.REQUISITION,
    );
    if (reqConfigs.length > 0) {
      const reqGroupIds = reqConfigs.map((c) => c.groupId);

      // SUBMITTED requisitions — waiting for reviewer or approver
      const submittedReqs = await this.requisitionRepo.find({
        where: {
          tenant: { id: tenantId },
          groupId: In(reqGroupIds),
          status: RequisitionStatus.SUBMITTED,
        },
      });
      if (submittedReqs.length > 0) {
        const reqLogs = await this.logRepo.find({
          where: {
            tenant: { id: tenantId },
            entityType: MakerCheckerEntityType.REQUISITION,
            entityId: In(submittedReqs.map((r) => r.id)),
          },
          order: { createdAt: 'ASC' },
        });
        const logsByReq = this.groupLogsByEntity(reqLogs);

        for (const req of submittedReqs) {
          const config = reqConfigs.find((c) => c.groupId === req.groupId);
          if (!config) continue;
          const logs = logsByReq.get(req.id) ?? [];
          const nextAction = this.getNextRequiredAction(logs);
          if (!nextAction) continue;

          const isMyTurn =
            (nextAction === MakerCheckerAction.REVIEWED &&
              config.reviewerUserId === userId) ||
            (nextAction === MakerCheckerAction.APPROVED &&
              config.approverUserId === userId);

          if (isMyTurn) {
            const submittedLog = [...logs]
              .reverse()
              .find((l) => l.action === MakerCheckerAction.SUBMITTED);
            const daysWaiting = submittedLog
              ? Math.floor(
                  (Date.now() - submittedLog.createdAt.getTime()) /
                    (1000 * 60 * 60 * 24),
                )
              : 0;
            items.push({
              entityType: MakerCheckerEntityType.REQUISITION,
              entityId: req.id,
              entityRef: req.requisitionNumber,
              groupId: req.groupId,
              groupName: groupNameMap.get(req.groupId) ?? String(req.groupId),
              currentStatus: req.status,
              daysWaiting,
            });
          }
        }
      }

      // APPROVED requisitions — waiting for senior approver
      const seniorConfigs = reqConfigs.filter(
        (c) => c.seniorApproverUserId === userId,
      );
      if (seniorConfigs.length > 0) {
        const seniorGroupIds = seniorConfigs.map((c) => c.groupId);
        const approvedReqs = await this.requisitionRepo.find({
          where: {
            tenant: { id: tenantId },
            groupId: In(seniorGroupIds),
            status: RequisitionStatus.APPROVED,
          },
        });
        if (approvedReqs.length > 0) {
          const approvedLogs = await this.logRepo.find({
            where: {
              tenant: { id: tenantId },
              entityType: MakerCheckerEntityType.REQUISITION,
              entityId: In(approvedReqs.map((r) => r.id)),
            },
            order: { createdAt: 'ASC' },
          });
          const logsByReq = this.groupLogsByEntity(approvedLogs);

          for (const req of approvedReqs) {
            const config = seniorConfigs.find((c) => c.groupId === req.groupId);
            if (!config) continue;

            // Check amount threshold
            const aboveThreshold =
              config.seniorApproverMinAmount === null ||
              config.seniorApproverMinAmount === undefined ||
              Number(req.amountDue) >= Number(config.seniorApproverMinAmount);
            if (!aboveThreshold) continue;

            const logs = logsByReq.get(req.id) ?? [];
            const alreadySeniorApproved = logs.some(
              (l) => l.action === MakerCheckerAction.SENIOR_APPROVED,
            );
            if (alreadySeniorApproved) continue;

            const approvedLog = [...logs]
              .reverse()
              .find((l) => l.action === MakerCheckerAction.APPROVED);
            const daysWaiting = approvedLog
              ? Math.floor(
                  (Date.now() - approvedLog.createdAt.getTime()) /
                    (1000 * 60 * 60 * 24),
                )
              : 0;
            items.push({
              entityType: MakerCheckerEntityType.REQUISITION,
              entityId: req.id,
              entityRef: req.requisitionNumber,
              groupId: req.groupId,
              groupName: groupNameMap.get(req.groupId) ?? String(req.groupId),
              currentStatus: req.status,
              daysWaiting,
            });
          }
        }
      }
    }

    // Process accountabilities
    const accConfigs = configs.filter(
      (c) => c.entityType === MakerCheckerEntityType.ACCOUNTABILITY,
    );
    if (accConfigs.length > 0) {
      const accGroupIds = accConfigs.map((c) => c.groupId);
      const submittedAccs = await this.accountabilityRepo.find({
        where: {
          tenant: { id: tenantId },
          groupId: In(accGroupIds),
          status: AccountabilityStatus.SUBMITTED,
        },
      });
      if (submittedAccs.length > 0) {
        const accLogs = await this.logRepo.find({
          where: {
            tenant: { id: tenantId },
            entityType: MakerCheckerEntityType.ACCOUNTABILITY,
            entityId: In(submittedAccs.map((a) => a.id)),
          },
          order: { createdAt: 'ASC' },
        });
        const logsByAcc = this.groupLogsByEntity(accLogs);

        for (const acc of submittedAccs) {
          const config = accConfigs.find((c) => c.groupId === acc.groupId);
          if (!config) continue;
          const logs = logsByAcc.get(acc.id) ?? [];
          const nextAction = this.getNextRequiredAction(logs);
          if (!nextAction) continue;

          const isMyTurn =
            (nextAction === MakerCheckerAction.REVIEWED &&
              config.reviewerUserId === userId) ||
            (nextAction === MakerCheckerAction.APPROVED &&
              config.approverUserId === userId);

          if (isMyTurn) {
            const submittedLog = [...logs]
              .reverse()
              .find((l) => l.action === MakerCheckerAction.SUBMITTED);
            const daysWaiting = submittedLog
              ? Math.floor(
                  (Date.now() - submittedLog.createdAt.getTime()) /
                    (1000 * 60 * 60 * 24),
                )
              : 0;
            items.push({
              entityType: MakerCheckerEntityType.ACCOUNTABILITY,
              entityId: acc.id,
              entityRef: `Accountability #${acc.id}`,
              groupId: acc.groupId,
              groupName: groupNameMap.get(acc.groupId) ?? String(acc.groupId),
              currentStatus: acc.status,
              daysWaiting,
            });
          }
        }
      }
    }

    return items;
  }

  private groupLogsByEntity(
    logs: MakerCheckerLog[],
  ): Map<number, MakerCheckerLog[]> {
    const map = new Map<number, MakerCheckerLog[]>();
    for (const log of logs) {
      const existing = map.get(log.entityId) ?? [];
      existing.push(log);
      map.set(log.entityId, existing);
    }
    return map;
  }

  /**
   * Given the sorted log history of a submitted entity, returns the next
   * maker-checker action that must occur (REVIEWED or APPROVED), or null
   * if the entity is fully approved.
   */
  private getNextRequiredAction(
    logs: MakerCheckerLog[],
  ): MakerCheckerAction | null {
    const sorted = [...logs].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );

    const lastSubmitted = [...sorted]
      .reverse()
      .find((l) => l.action === MakerCheckerAction.SUBMITTED);
    if (!lastSubmitted) return null;

    const afterSubmit = sorted.filter(
      (l) => l.createdAt > lastSubmitted.createdAt,
    );
    const actionsAfterSubmit = new Set(afterSubmit.map((l) => l.action));

    if (!actionsAfterSubmit.has(MakerCheckerAction.REVIEWED)) {
      return MakerCheckerAction.REVIEWED;
    }

    const lastReviewed = [...afterSubmit]
      .reverse()
      .find((l) => l.action === MakerCheckerAction.REVIEWED);
    if (!lastReviewed) return MakerCheckerAction.REVIEWED;

    const afterReview = afterSubmit.filter(
      (l) => l.createdAt > lastReviewed.createdAt,
    );
    const actionsAfterReview = new Set(afterReview.map((l) => l.action));

    if (!actionsAfterReview.has(MakerCheckerAction.APPROVED)) {
      return MakerCheckerAction.APPROVED;
    }

    return null;
  }
}
