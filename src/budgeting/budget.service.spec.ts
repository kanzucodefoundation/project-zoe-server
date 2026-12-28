import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { BudgetService } from './budget.service';
import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import { BudgetStatus } from './enums/budget.enum';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuditLogService } from '../audit/audit.service';
import { MakerCheckerService } from '../maker-checker/maker-checker.service';
import { AuthorizationService } from '../authorization/authorization.service';
import Group from '../groups/entities/group.entity';
import { ChartOfAccount } from '../chart-of-accounts/entities/chart-of-account.entity';

const TENANT_ID = 1;
const GROUP_ID = 10;
const BUDGET_ID = 5;

const mockUser = { id: 1, name: 'Test User' };

function makeBudget(
  status: BudgetStatus,
  overrides: Partial<Budget> = {},
): any {
  return {
    id: BUDGET_ID,
    groupId: GROUP_ID,
    fiscalYear: 2026,
    fiscalYearStartMonth: 1,
    currency: 'UGX',
    status,
    lineItems: [],
    ...overrides,
  };
}

describe('BudgetService', () => {
  let service: BudgetService;
  let mockBudgetRepo: any;
  let mockAuthorization: any;
  let mockMakerChecker: any;

  beforeEach(async () => {
    mockBudgetRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity: any) =>
        Promise.resolve({ ...entity, id: BUDGET_ID }),
      ),
      remove: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(),
    };
    mockAuthorization = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      getGroupIdsByPermission: jest.fn().mockResolvedValue([GROUP_ID]),
      hasPermission: jest.fn().mockResolvedValue(true),
      getEffectivePermissions: jest.fn().mockResolvedValue([]),
    };
    mockMakerChecker = {
      recordAction: jest.fn().mockResolvedValue({}),
      assertCanAdvance: jest.fn().mockResolvedValue(undefined),
      getHistory: jest.fn().mockResolvedValue([]),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Budget) return mockBudgetRepo;
        if (entity === BudgetLineItem)
          return { find: jest.fn().mockResolvedValue([]), save: jest.fn() };
        if (entity === Group)
          return {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue(null),
          };
        if (entity === ChartOfAccount)
          return { find: jest.fn().mockResolvedValue([]) };
        throw new Error(`Unexpected entity: ${entity}`);
      }) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BudgetService,
        { provide: 'CONNECTION', useValue: mockConnection },
        {
          provide: TenantContext,
          useValue: { requireTenant: jest.fn().mockReturnValue(TENANT_ID) },
        },
        {
          provide: AuditLogService,
          useValue: { record: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: MakerCheckerService,
          useValue: mockMakerChecker,
        },
        {
          provide: AuthorizationService,
          useValue: mockAuthorization,
        },
      ],
    }).compile();

    service = module.get<BudgetService>(BudgetService);
  });

  // ─── approve() ───────────────────────────────────────────────────────────

  describe('approve()', () => {
    it('throws BadRequestException when a budget is not SUBMITTED', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(makeBudget(BudgetStatus.DRAFT));

      await expect(service.approve(BUDGET_ID, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException when another APPROVED budget already exists for the same location and fiscal year', async () => {
      const submittedBudget = makeBudget(BudgetStatus.SUBMITTED);
      const existingApproved = makeBudget(BudgetStatus.APPROVED, { id: 99 });

      // First findOne: load the budget being approved
      // Second findOne: conflict check finds an existing APPROVED budget
      mockBudgetRepo.findOne
        .mockResolvedValueOnce(submittedBudget)
        .mockResolvedValueOnce(existingApproved);

      await expect(service.approve(BUDGET_ID, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('approves the budget when no conflicting APPROVED budget exists', async () => {
      const submittedBudget = makeBudget(BudgetStatus.SUBMITTED);

      mockBudgetRepo.findOne
        .mockResolvedValueOnce(submittedBudget)
        .mockResolvedValueOnce(null); // no conflict

      await service.approve(BUDGET_ID, mockUser);

      expect(mockBudgetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: BudgetStatus.APPROVED }),
      );
    });

    it('error message from conflict includes the conflicting budget id', async () => {
      const submittedBudget = makeBudget(BudgetStatus.SUBMITTED);
      const existingApproved = makeBudget(BudgetStatus.APPROVED, { id: 99 });

      mockBudgetRepo.findOne
        .mockResolvedValueOnce(submittedBudget)
        .mockResolvedValueOnce(existingApproved);

      await expect(service.approve(BUDGET_ID, mockUser)).rejects.toThrow(
        /Budget #99/,
      );
    });
  });

  // ─── close() ─────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('closes an APPROVED budget', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(
        makeBudget(BudgetStatus.APPROVED),
      );

      await service.close(BUDGET_ID, mockUser);

      expect(mockBudgetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: BudgetStatus.CLOSED }),
      );
    });

    it('throws BadRequestException for a DRAFT budget', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(makeBudget(BudgetStatus.DRAFT));

      await expect(service.close(BUDGET_ID, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException for a SUBMITTED budget', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(
        makeBudget(BudgetStatus.SUBMITTED),
      );

      await expect(service.close(BUDGET_ID, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException for an already CLOSED budget', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(makeBudget(BudgetStatus.CLOSED));

      await expect(service.close(BUDGET_ID, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ─── location permission checks ──────────────────────────────────────────

  describe('location permission checks', () => {
    const cases: Array<[string, string, BudgetStatus, () => Promise<any>]> = [
      [
        'findOneDisplay',
        'VIEW_BUDGET',
        BudgetStatus.DRAFT,
        () => service.findOneDisplay(BUDGET_ID, mockUser),
      ],
      [
        'computeSummary',
        'VIEW_BUDGET',
        BudgetStatus.DRAFT,
        () => service.computeSummary(BUDGET_ID, mockUser),
      ],
      [
        'getHistory',
        'VIEW_BUDGET',
        BudgetStatus.DRAFT,
        () => service.getHistory(BUDGET_ID, mockUser),
      ],
      [
        'remove',
        'EDIT_BUDGET',
        BudgetStatus.DRAFT,
        () => service.remove(BUDGET_ID, mockUser),
      ],
      [
        'reject',
        'REVIEW_BUDGET',
        BudgetStatus.SUBMITTED,
        () => service.reject(BUDGET_ID, mockUser),
      ],
      [
        'returnForRevision',
        'REVIEW_BUDGET',
        BudgetStatus.SUBMITTED,
        () => service.returnForRevision(BUDGET_ID, mockUser),
      ],
      [
        'close',
        'APPROVE_BUDGET',
        BudgetStatus.APPROVED,
        () => service.close(BUDGET_ID, mockUser),
      ],
    ];

    it.each(cases)(
      '%s requires %s on the budget location',
      async (_name, permission, status, call) => {
        mockBudgetRepo.findOne.mockResolvedValue(makeBudget(status));

        await call();

        expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
          mockUser,
          permission,
          GROUP_ID,
        );
      },
    );

    it.each(cases)(
      '%s is refused without %s and has no side effects',
      async (_name, _permission, status, call) => {
        mockBudgetRepo.findOne.mockResolvedValue(makeBudget(status));
        mockAuthorization.assertPermission.mockRejectedValue(
          new ForbiddenException(),
        );

        await expect(call()).rejects.toThrow(ForbiddenException);

        expect(mockBudgetRepo.save).not.toHaveBeenCalled();
        expect(mockBudgetRepo.remove).not.toHaveBeenCalled();
        expect(mockMakerChecker.recordAction).not.toHaveBeenCalled();
        expect(mockMakerChecker.getHistory).not.toHaveBeenCalled();
      },
    );
  });
});
