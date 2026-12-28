import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { BudgetService } from './budget.service';
import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import { BudgetLineItemUnitType, BudgetStatus } from './enums/budget.enum';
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
  let mockLineItemRepo: any;

  beforeEach(async () => {
    mockBudgetRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity: any) =>
        Promise.resolve({ ...entity, id: BUDGET_ID }),
      ),
      createQueryBuilder: jest.fn(),
    };

    mockLineItemRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(),
      delete: jest.fn(),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Budget) return mockBudgetRepo;
        if (entity === BudgetLineItem) return mockLineItemRepo;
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
          useValue: {
            recordAction: jest.fn().mockResolvedValue({}),
            assertCanAdvance: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AuthorizationService,
          useValue: {
            assertPermission: jest.fn().mockResolvedValue(undefined),
            getGroupIdsByPermission: jest.fn().mockResolvedValue([GROUP_ID]),
            hasPermission: jest.fn().mockResolvedValue(true),
            getEffectivePermissions: jest.fn().mockResolvedValue([]),
          },
        },
      ],
    }).compile();

    service = module.get<BudgetService>(BudgetService);
  });

  describe('previousYearExpenditure', () => {
    const line = {
      accountCode: 'E110',
      description: 'Rent',
      unitType: BudgetLineItemUnitType.ANNUAL,
      budgetedAmount: 1200,
    };

    it('is saved with line items, as null when omitted', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(makeBudget(BudgetStatus.DRAFT));

      await service.update(
        BUDGET_ID,
        { lineItems: [{ ...line, previousYearExpenditure: 1100 }, line] },
        mockUser,
      );

      expect(mockLineItemRepo.save).toHaveBeenCalledWith([
        expect.objectContaining({ previousYearExpenditure: 1100 }),
        expect.objectContaining({ previousYearExpenditure: null }),
      ]);
    });

    it('is returned as a number or null, without affecting totals', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(
        makeBudget(BudgetStatus.DRAFT, {
          lineItems: [
            { ...line, previousYearExpenditure: '1100.00' },
            { ...line, previousYearExpenditure: null },
          ] as any,
        }),
      );

      const { expenditure } = await service.findOneDisplay(BUDGET_ID);

      expect(
        expenditure.operational.lineItems.map((i) => i.previousYearExpenditure),
      ).toEqual([1100, null]);
      expect(expenditure.total).toBe(2400);
    });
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
});
