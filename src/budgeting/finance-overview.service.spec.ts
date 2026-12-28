import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { FinanceOverviewService } from './finance-overview.service';
import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import { FundRequisition } from './entities/fund-requisition.entity';
import { FundAccountability } from './entities/fund-accountability.entity';
import { MakerCheckerConfig } from '../maker-checker/entities/maker-checker-config.entity';
import { MakerCheckerLog } from '../maker-checker/entities/maker-checker-log.entity';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from '../maker-checker/enums/maker-checker.enum';
import { BudgetStatus } from './enums/budget.enum';
import { RequisitionStatus } from './enums/requisition.enum';
import { AccountabilityStatus } from './enums/accountability.enum';
import { AuthorizationService } from '../authorization/authorization.service';
import { GroupTreeService } from '../groups/services/group-tree.service';
import { TenantContext } from '../shared/tenant/tenant-context';
import Group from '../groups/entities/group.entity';

const TENANT_ID = 1;
const GROUP_ID = 100;
const CHILD_A_ID = 101;
const CHILD_B_ID = 102;
const USER_ID = 7;

const mockUser = { id: USER_ID, name: 'Test Leader' };

function makeGroup(id: number, name: string, parentId?: number): any {
  return { id, name, parentId: parentId ?? null };
}

function makeLog(
  id: number,
  entityId: number,
  entityType: MakerCheckerEntityType,
  action: MakerCheckerAction,
  createdAt: Date,
): any {
  return { id, entityId, entityType, action, createdAt };
}

describe('FinanceOverviewService', () => {
  let service: FinanceOverviewService;
  let mockGroupRepo: any;
  let mockBudgetRepo: any;
  let mockLineItemRepo: any;
  let mockRequisitionRepo: any;
  let mockAccountabilityRepo: any;
  let mockConfigRepo: any;
  let mockLogRepo: any;
  let mockAuthorization: any;
  let mockGroupTree: any;
  let mockTenantContext: any;

  beforeEach(async () => {
    mockGroupRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };
    mockBudgetRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockLineItemRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockRequisitionRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockAccountabilityRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockConfigRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockLogRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    mockAuthorization = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
    };
    // Mirrors the real service: the result includes the requested groups
    mockGroupTree = {
      getGroupAndAllChildren: jest.fn((ids: number[]) =>
        Promise.resolve([...ids]),
      ),
    };

    mockTenantContext = {
      requireTenant: jest.fn().mockReturnValue(TENANT_ID),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Budget) return mockBudgetRepo;
        if (entity === BudgetLineItem) return mockLineItemRepo;
        if (entity === FundRequisition) return mockRequisitionRepo;
        if (entity === FundAccountability) return mockAccountabilityRepo;
        if (entity === Group) return mockGroupRepo;
        if (entity === MakerCheckerConfig) return mockConfigRepo;
        if (entity === MakerCheckerLog) return mockLogRepo;
        throw new Error(`Unexpected entity: ${String(entity)}`);
      }) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FinanceOverviewService,
        { provide: 'CONNECTION', useValue: mockConnection },
        { provide: AuthorizationService, useValue: mockAuthorization },
        { provide: GroupTreeService, useValue: mockGroupTree },
        { provide: TenantContext, useValue: mockTenantContext },
      ],
    }).compile();

    service = module.get<FinanceOverviewService>(FinanceOverviewService);
  });

  describe('getGroupOverview — permission checks', () => {
    it('throws ForbiddenException when user lacks permission', async () => {
      mockAuthorization.assertPermission.mockRejectedValue(
        new ForbiddenException(),
      );
      await expect(
        service.getGroupOverview(GROUP_ID, mockUser),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        mockUser,
        'VIEW_FINANCE',
        GROUP_ID,
      );
      expect(mockGroupRepo.findOne).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when group does not exist', async () => {
      mockGroupRepo.findOne.mockResolvedValue(null);
      await expect(
        service.getGroupOverview(GROUP_ID, mockUser),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getGroupOverview — leaf node', () => {
    beforeEach(() => {
      mockGroupRepo.findOne.mockResolvedValue(makeGroup(GROUP_ID, 'MC Alpha'));
      // No children → leaf
      mockGroupRepo.find.mockImplementation(({ where }: any) => {
        if (where?.parentId === GROUP_ID) return Promise.resolve([]);
        return Promise.resolve([]);
      });
    });

    it('returns isLeaf=true with leafRequisitions and empty rows', async () => {
      const req: any = {
        id: 1,
        groupId: GROUP_ID,
        requisitionNumber: 'REQ-001',
        status: RequisitionStatus.SUBMITTED,
        amountDue: 500,
        lineItems: [],
      };
      mockRequisitionRepo.find.mockResolvedValue([req]);

      const result = await service.getGroupOverview(GROUP_ID, mockUser);

      expect(result.isLeaf).toBe(true);
      expect(result.rows).toHaveLength(0);
      expect(result.leafRequisitions).toHaveLength(1);
      expect(result.leafRequisitions![0].requisitionNumber).toBe('REQ-001');
    });

    it('returns zero totals for a leaf node', async () => {
      mockRequisitionRepo.find.mockResolvedValue([]);
      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      expect(result.totals.budget).toBe(0);
      expect(result.totals.disbursed).toBe(0);
      expect(result.totals.openAdvances).toBe(0);
    });
  });

  describe('getGroupOverview — non-leaf with children', () => {
    beforeEach(() => {
      mockGroupRepo.findOne.mockResolvedValue(makeGroup(GROUP_ID, 'FOB'));
      mockGroupRepo.find.mockImplementation(({ where }: any) => {
        if (where?.parentId === GROUP_ID) {
          return Promise.resolve([
            makeGroup(CHILD_A_ID, 'Zone A', GROUP_ID),
            makeGroup(CHILD_B_ID, 'Zone B', GROUP_ID),
          ]);
        }
        return Promise.resolve([]);
      });
      // Default: child A has a budget so rows are non-zero and the financial-leaf
      // fallback does not trigger (individual tests override as needed)
      mockBudgetRepo.find.mockResolvedValue([
        {
          id: 20,
          groupId: CHILD_A_ID,
          fiscalYear: 2026,
          status: BudgetStatus.APPROVED,
        },
      ]);
      mockLineItemRepo.find.mockResolvedValue([{ budgetedAmount: 1000 }]);
    });

    it('returns isLeaf=false with one row per child', async () => {
      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      expect(result.isLeaf).toBe(false);
      expect(result.rows).toHaveLength(2);
      expect(result.rows.map((r) => r.groupName)).toEqual(['Zone A', 'Zone B']);
    });

    it('aggregates budget from approved line items for child subtree', async () => {
      const budget: any = {
        id: 20,
        groupId: CHILD_A_ID,
        fiscalYear: 2026,
        status: BudgetStatus.APPROVED,
      };
      mockBudgetRepo.find.mockResolvedValue([budget]);
      mockLineItemRepo.find.mockResolvedValue([
        { budgetedAmount: 1000 },
        { budgetedAmount: 500 },
      ]);

      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      const childARow = result.rows.find((r) => r.groupId === CHILD_A_ID)!;
      expect(childARow.budget).toBe(1500);
    });

    it('picks only the latest fiscal year budget when multiple APPROVED budgets exist', async () => {
      const old: any = {
        id: 10,
        groupId: CHILD_A_ID,
        fiscalYear: 2024,
        status: BudgetStatus.APPROVED,
      };
      const latest: any = {
        id: 11,
        groupId: CHILD_A_ID,
        fiscalYear: 2026,
        status: BudgetStatus.APPROVED,
      };
      mockBudgetRepo.find.mockResolvedValue([old, latest]);
      // Line item fetch should only be called once (for the latest budget)
      mockLineItemRepo.find.mockResolvedValue([{ budgetedAmount: 2000 }]);

      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      const childARow = result.rows.find((r) => r.groupId === CHILD_A_ID)!;
      expect(childARow.budget).toBe(2000);
      // The lineItemRepo.find should have been called with id of latest budget (11), not old (10)
      const lineItemCall = mockLineItemRepo.find.mock.calls[0][0];
      expect(JSON.stringify(lineItemCall)).toContain('11');
    });

    it('counts open advances (DISBURSED requisitions) for child subtree', async () => {
      const disbursedReq: any = {
        id: 55,
        groupId: CHILD_A_ID,
        status: RequisitionStatus.DISBURSED,
        amountDue: 300,
      };
      mockRequisitionRepo.find.mockResolvedValue([disbursedReq]);
      const disbursedLog = makeLog(
        1,
        55,
        MakerCheckerEntityType.REQUISITION,
        MakerCheckerAction.DISBURSED,
        new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), // 5 days ago
      );
      mockLogRepo.find.mockResolvedValue([disbursedLog]);

      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      const childARow = result.rows.find((r) => r.groupId === CHILD_A_ID)!;
      expect(childARow.openAdvances).toBe(1);
      expect(childARow.oldestOpenAdvanceDays).toBeGreaterThanOrEqual(4);
    });

    it('distributes pendingMyAction count to the correct child row', async () => {
      // User is reviewer for child A's requisitions
      const config: any = {
        id: 1,
        tenant: { id: TENANT_ID },
        groupId: CHILD_A_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: USER_ID,
        approverUserId: 99,
        seniorApproverUserId: null,
        seniorApproverMinAmount: null,
      };
      mockConfigRepo.find.mockResolvedValue([config]);

      const submittedReq: any = {
        id: 77,
        groupId: CHILD_A_ID,
        status: RequisitionStatus.SUBMITTED,
        amountDue: 100,
        requisitionNumber: 'REQ-077',
      };
      mockRequisitionRepo.find.mockResolvedValue([submittedReq]);

      const submittedLog = makeLog(
        10,
        77,
        MakerCheckerEntityType.REQUISITION,
        MakerCheckerAction.SUBMITTED,
        new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      );
      mockLogRepo.find.mockResolvedValue([submittedLog]);

      // Groups query for groupNameMap
      mockGroupRepo.find.mockImplementation(({ where }: any) => {
        if (where?.parentId === GROUP_ID) {
          return Promise.resolve([
            makeGroup(CHILD_A_ID, 'Zone A', GROUP_ID),
            makeGroup(CHILD_B_ID, 'Zone B', GROUP_ID),
          ]);
        }
        // group name lookup
        return Promise.resolve([makeGroup(CHILD_A_ID, 'Zone A')]);
      });

      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      const childARow = result.rows.find((r) => r.groupId === CHILD_A_ID)!;
      const childBRow = result.rows.find((r) => r.groupId === CHILD_B_ID)!;
      expect(childARow.pendingMyAction).toBe(1);
      expect(childBRow.pendingMyAction).toBe(0);
    });

    it('falls back to financial leaf when all child rows have zero data', async () => {
      // Override: no budgets anywhere in subtrees → all rows zero
      mockBudgetRepo.find.mockResolvedValue([]);
      mockLineItemRepo.find.mockResolvedValue([]);
      // computeFinancials calls requisitionRepo with a status filter; the leaf
      // fallback calls it without one. Scope the mock so only the leaf call
      // returns data, keeping child rows at zero.
      mockRequisitionRepo.find.mockImplementation(({ where }: any) => {
        if (where?.status) return Promise.resolve([]);
        return Promise.resolve([
          {
            id: 99,
            groupId: GROUP_ID,
            requisitionNumber: 'REQ-099',
            status: RequisitionStatus.SUBMITTED,
            amountDue: 200,
            lineItems: [],
          },
        ]);
      });

      const result = await service.getGroupOverview(GROUP_ID, mockUser);

      expect(result.isLeaf).toBe(true);
      expect(result.rows).toHaveLength(0);
      expect(result.leafRequisitions).toHaveLength(1);
      expect(result.leafRequisitions![0].requisitionNumber).toBe('REQ-099');
    });

    it('sums totals across all child rows', async () => {
      const budget: any = {
        id: 20,
        groupId: CHILD_A_ID,
        fiscalYear: 2026,
        status: BudgetStatus.APPROVED,
      };
      // Only return a budget when querying for CHILD_A_ID's subtree
      mockBudgetRepo.find.mockImplementation(({ where }: any) => {
        const groupIds: number[] = Array.isArray(where?.groupId?.value)
          ? where.groupId.value
          : [where?.groupId?.value];
        if (groupIds.includes(CHILD_A_ID)) return Promise.resolve([budget]);
        return Promise.resolve([]);
      });
      mockLineItemRepo.find.mockResolvedValue([{ budgetedAmount: 3000 }]);

      const result = await service.getGroupOverview(GROUP_ID, mockUser);
      // Child A has budget=3000, Child B has budget=0
      expect(result.totals.budget).toBe(3000);
      expect(result.totals.variance).toBe(3000); // disbursed=0
    });
  });

  describe('getPendingMyAction', () => {
    it('returns empty result when user has no configs', async () => {
      mockConfigRepo.find.mockResolvedValue([]);
      const result = await service.getPendingMyAction(mockUser);
      expect(result.total).toBe(0);
      expect(result.budgets).toHaveLength(0);
      expect(result.requisitions).toHaveLength(0);
      expect(result.accountabilities).toHaveLength(0);
    });

    it('reviewer inbox: returns requisition waiting for REVIEWED', async () => {
      const config: any = {
        id: 1,
        tenant: { id: TENANT_ID },
        groupId: GROUP_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: USER_ID,
        approverUserId: 99,
        seniorApproverUserId: null,
        seniorApproverMinAmount: null,
      };
      mockConfigRepo.find.mockResolvedValue([config]);
      mockGroupRepo.find.mockResolvedValue([makeGroup(GROUP_ID, 'MC Alpha')]);

      const submittedReq: any = {
        id: 11,
        groupId: GROUP_ID,
        status: RequisitionStatus.SUBMITTED,
        amountDue: 200,
        requisitionNumber: 'REQ-011',
      };
      mockRequisitionRepo.find.mockResolvedValue([submittedReq]);
      mockAccountabilityRepo.find.mockResolvedValue([]);

      const submittedLog = makeLog(
        1,
        11,
        MakerCheckerEntityType.REQUISITION,
        MakerCheckerAction.SUBMITTED,
        new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      );
      mockLogRepo.find.mockResolvedValue([submittedLog]);

      const result = await service.getPendingMyAction(mockUser);
      expect(result.requisitions).toHaveLength(1);
      expect(result.requisitions[0].entityRef).toBe('REQ-011');
      expect(result.requisitions[0].daysWaiting).toBeGreaterThanOrEqual(2);
      expect(result.total).toBe(1);
    });

    it('approver inbox: returns requisition waiting for APPROVED (already REVIEWED)', async () => {
      const config: any = {
        id: 2,
        tenant: { id: TENANT_ID },
        groupId: GROUP_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: 55,
        approverUserId: USER_ID,
        seniorApproverUserId: null,
        seniorApproverMinAmount: null,
      };
      mockConfigRepo.find.mockResolvedValue([config]);
      mockGroupRepo.find.mockResolvedValue([makeGroup(GROUP_ID, 'MC Alpha')]);

      const submittedReq: any = {
        id: 22,
        groupId: GROUP_ID,
        status: RequisitionStatus.SUBMITTED,
        amountDue: 300,
        requisitionNumber: 'REQ-022',
      };
      mockRequisitionRepo.find.mockResolvedValue([submittedReq]);
      mockAccountabilityRepo.find.mockResolvedValue([]);

      const t0 = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
      const t1 = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      mockLogRepo.find.mockResolvedValue([
        makeLog(
          1,
          22,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.SUBMITTED,
          t0,
        ),
        makeLog(
          2,
          22,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.REVIEWED,
          t1,
        ),
      ]);

      const result = await service.getPendingMyAction(mockUser);
      expect(result.requisitions).toHaveLength(1);
      expect(result.requisitions[0].entityRef).toBe('REQ-022');
    });

    it('reviewer should not see item that already has REVIEWED', async () => {
      const config: any = {
        id: 1,
        tenant: { id: TENANT_ID },
        groupId: GROUP_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: USER_ID,
        approverUserId: 99,
        seniorApproverUserId: null,
        seniorApproverMinAmount: null,
      };
      mockConfigRepo.find.mockResolvedValue([config]);
      mockGroupRepo.find.mockResolvedValue([makeGroup(GROUP_ID, 'MC Alpha')]);

      const submittedReq: any = {
        id: 33,
        groupId: GROUP_ID,
        status: RequisitionStatus.SUBMITTED,
        amountDue: 200,
        requisitionNumber: 'REQ-033',
      };
      mockRequisitionRepo.find.mockResolvedValue([submittedReq]);
      mockAccountabilityRepo.find.mockResolvedValue([]);

      const t0 = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
      const t1 = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      // Already reviewed after the most recent submission
      mockLogRepo.find.mockResolvedValue([
        makeLog(
          1,
          33,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.SUBMITTED,
          t0,
        ),
        makeLog(
          2,
          33,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.REVIEWED,
          t1,
        ),
      ]);

      const result = await service.getPendingMyAction(mockUser);
      expect(result.requisitions).toHaveLength(0);
    });

    it('senior approver inbox: returns APPROVED requisition above threshold', async () => {
      const config: any = {
        id: 3,
        tenant: { id: TENANT_ID },
        groupId: GROUP_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: 55,
        approverUserId: 66,
        seniorApproverUserId: USER_ID,
        seniorApproverMinAmount: 500,
      };
      mockConfigRepo.find.mockResolvedValue([config]);
      mockGroupRepo.find.mockResolvedValue([makeGroup(GROUP_ID, 'MC Alpha')]);

      // No SUBMITTED requisitions (not user's role for those)
      mockRequisitionRepo.find.mockImplementation(({ where }: any) => {
        if (where?.status === RequisitionStatus.SUBMITTED) {
          return Promise.resolve([]);
        }
        // APPROVED requisitions for senior gate
        return Promise.resolve([
          {
            id: 44,
            groupId: GROUP_ID,
            status: RequisitionStatus.APPROVED,
            amountDue: 1000,
            requisitionNumber: 'REQ-044',
          },
        ]);
      });
      mockAccountabilityRepo.find.mockResolvedValue([]);

      const t0 = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const t1 = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
      mockLogRepo.find.mockResolvedValue([
        makeLog(
          1,
          44,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.SUBMITTED,
          t0,
        ),
        makeLog(
          2,
          44,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.APPROVED,
          t1,
        ),
      ]);

      const result = await service.getPendingMyAction(mockUser);
      expect(result.requisitions).toHaveLength(1);
      expect(result.requisitions[0].entityRef).toBe('REQ-044');
    });

    it('senior approver inbox: skips APPROVED requisition below threshold', async () => {
      const config: any = {
        id: 3,
        tenant: { id: TENANT_ID },
        groupId: GROUP_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: 55,
        approverUserId: 66,
        seniorApproverUserId: USER_ID,
        seniorApproverMinAmount: 500,
      };
      mockConfigRepo.find.mockResolvedValue([config]);
      mockGroupRepo.find.mockResolvedValue([makeGroup(GROUP_ID, 'MC Alpha')]);

      mockRequisitionRepo.find.mockImplementation(({ where }: any) => {
        if (where?.status === RequisitionStatus.SUBMITTED) {
          return Promise.resolve([]);
        }
        return Promise.resolve([
          {
            id: 45,
            groupId: GROUP_ID,
            status: RequisitionStatus.APPROVED,
            amountDue: 100, // below 500 threshold
            requisitionNumber: 'REQ-045',
          },
        ]);
      });
      mockAccountabilityRepo.find.mockResolvedValue([]);
      mockLogRepo.find.mockResolvedValue([]);

      const result = await service.getPendingMyAction(mockUser);
      expect(result.requisitions).toHaveLength(0);
    });

    it('senior approver: skips already-SENIOR_APPROVED requisitions', async () => {
      const config: any = {
        id: 3,
        tenant: { id: TENANT_ID },
        groupId: GROUP_ID,
        entityType: MakerCheckerEntityType.REQUISITION,
        reviewerUserId: 55,
        approverUserId: 66,
        seniorApproverUserId: USER_ID,
        seniorApproverMinAmount: null,
      };
      mockConfigRepo.find.mockResolvedValue([config]);
      mockGroupRepo.find.mockResolvedValue([makeGroup(GROUP_ID, 'MC Alpha')]);

      mockRequisitionRepo.find.mockImplementation(({ where }: any) => {
        if (where?.status === RequisitionStatus.SUBMITTED) {
          return Promise.resolve([]);
        }
        return Promise.resolve([
          {
            id: 46,
            groupId: GROUP_ID,
            status: RequisitionStatus.APPROVED,
            amountDue: 2000,
            requisitionNumber: 'REQ-046',
          },
        ]);
      });
      mockAccountabilityRepo.find.mockResolvedValue([]);

      const t0 = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
      const t1 = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const t2 = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
      mockLogRepo.find.mockResolvedValue([
        makeLog(
          1,
          46,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.SUBMITTED,
          t0,
        ),
        makeLog(
          2,
          46,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.APPROVED,
          t1,
        ),
        makeLog(
          3,
          46,
          MakerCheckerEntityType.REQUISITION,
          MakerCheckerAction.SENIOR_APPROVED,
          t2,
        ),
      ]);

      const result = await service.getPendingMyAction(mockUser);
      expect(result.requisitions).toHaveLength(0);
    });
  });
});
