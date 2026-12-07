import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { BudgetService } from './budget.service';
import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import { BudgetLineItemUnitType, BudgetStatus } from './enums/budget.enum';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuditLogService } from '../audit/audit.service';
import { MakerCheckerService } from '../maker-checker/maker-checker.service';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from '../maker-checker/enums/maker-checker.enum';

const TENANT_ID = 42;

const mockUser = { id: 1, name: 'Test User', username: 'testuser' };

function makeBudget(overrides: Partial<Budget> = {}): Budget {
  const b = new Budget();
  b.id = 1;
  b.groupId = 10;
  b.fiscalYear = 2025;
  b.fiscalYearStartMonth = 1;
  b.currency = 'UGX';
  b.status = BudgetStatus.DRAFT;
  b.lineItems = [];
  return Object.assign(b, overrides);
}

describe('BudgetService', () => {
  let service: BudgetService;
  let budgetRepo: any;
  let lineItemRepo: any;
  let tenantContext: { requireTenant: jest.Mock };
  let auditLog: { record: jest.Mock };
  let makerChecker: {
    recordAction: jest.Mock;
    assertCanAdvance: jest.Mock;
    getHistory: jest.Mock;
  };

  beforeEach(async () => {
    budgetRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
    };
    lineItemRepo = {
      delete: jest.fn(),
      save: jest.fn(),
    };

    const mockConnection = {
      getRepository: jest.fn((entity) => {
        if (entity === Budget) return budgetRepo;
        if (entity === BudgetLineItem) return lineItemRepo;
        return {};
      }),
    } as unknown as Connection;

    tenantContext = { requireTenant: jest.fn().mockReturnValue(TENANT_ID) };
    auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    makerChecker = {
      recordAction: jest.fn().mockResolvedValue({}),
      assertCanAdvance: jest.fn().mockResolvedValue(undefined),
      getHistory: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BudgetService,
        { provide: 'CONNECTION', useValue: mockConnection },
        { provide: TenantContext, useValue: tenantContext },
        { provide: AuditLogService, useValue: auditLog },
        { provide: MakerCheckerService, useValue: makerChecker },
      ],
    }).compile();

    service = module.get<BudgetService>(BudgetService);
  });

  describe('create()', () => {
    it('produces a DRAFT budget with the given fiscalYear and fiscalYearStartMonth', async () => {
      budgetRepo.findOne.mockResolvedValue(null);
      const saved = makeBudget({ id: 99 });
      budgetRepo.save.mockResolvedValue(saved);
      budgetRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...saved, lineItems: [] });

      const result = await service.create(
        {
          groupId: 10,
          fiscalYear: 2025,
          fiscalYearStartMonth: 7,
          currency: 'UGX',
        },
        mockUser,
      );

      expect(result.status).toBe(BudgetStatus.DRAFT);
      const savedArg: Budget = budgetRepo.save.mock.calls[0][0];
      expect(savedArg.fiscalYear).toBe(2025);
      expect(savedArg.fiscalYearStartMonth).toBe(7);
      expect(savedArg.status).toBe(BudgetStatus.DRAFT);
    });

    it('throws when a budget for the same group+fiscalYear already exists', async () => {
      budgetRepo.findOne.mockResolvedValue(makeBudget());

      await expect(
        service.create(
          {
            groupId: 10,
            fiscalYear: 2025,
            fiscalYearStartMonth: 1,
            currency: 'UGX',
          },
          mockUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('submitForApproval()', () => {
    it('calls MakerCheckerService.recordAction with SUBMITTED and sets status to SUBMITTED', async () => {
      const draft = makeBudget({
        lineItems: [{ id: 1 } as BudgetLineItem],
      });
      budgetRepo.findOne.mockResolvedValue(draft);
      budgetRepo.save.mockImplementation(async (b: Budget) => b);

      await service.submitForApproval(1, mockUser, 'ready');

      expect(makerChecker.recordAction).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          entityType: MakerCheckerEntityType.BUDGET,
          entityId: 1,
          action: MakerCheckerAction.SUBMITTED,
          level: 1,
          notes: 'ready',
        }),
      );

      const savedBudget: Budget = budgetRepo.save.mock.calls[0][0];
      expect(savedBudget.status).toBe(BudgetStatus.SUBMITTED);
    });

    it('throws when budget has no line items', async () => {
      budgetRepo.findOne.mockResolvedValue(makeBudget({ lineItems: [] }));

      await expect(service.submitForApproval(1, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws when budget is not DRAFT', async () => {
      budgetRepo.findOne.mockResolvedValue(
        makeBudget({ status: BudgetStatus.SUBMITTED }),
      );

      await expect(service.submitForApproval(1, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('approve()', () => {
    it('calls assertCanAdvance(APPROVED) before recording the action', async () => {
      const submitted = makeBudget({
        status: BudgetStatus.SUBMITTED,
        lineItems: [{ id: 1 } as BudgetLineItem],
      });
      budgetRepo.findOne.mockResolvedValue(submitted);
      budgetRepo.save.mockImplementation(async (b: Budget) => b);

      await service.approve(1, mockUser);

      expect(makerChecker.assertCanAdvance).toHaveBeenCalledWith(
        TENANT_ID,
        MakerCheckerEntityType.BUDGET,
        1,
        MakerCheckerAction.APPROVED,
      );
    });

    it('propagates the BadRequestException from assertCanAdvance when no prior REVIEWED entry', async () => {
      const submitted = makeBudget({ status: BudgetStatus.SUBMITTED });
      budgetRepo.findOne.mockResolvedValue(submitted);
      makerChecker.assertCanAdvance.mockRejectedValue(
        new BadRequestException(
          'Entity must be reviewed before it can be approved.',
        ),
      );

      await expect(service.approve(1, mockUser)).rejects.toThrow(
        BadRequestException,
      );
      expect(makerChecker.recordAction).not.toHaveBeenCalled();
    });
  });

  describe('reject()', () => {
    it('sets status back to DRAFT and records a REJECTED action', async () => {
      const submitted = makeBudget({ status: BudgetStatus.SUBMITTED });
      budgetRepo.findOne.mockResolvedValue(submitted);
      budgetRepo.save.mockImplementation(async (b: Budget) => b);

      const result = await service.reject(1, mockUser, 'needs rework');

      expect(makerChecker.recordAction).toHaveBeenCalledWith(
        expect.objectContaining({
          action: MakerCheckerAction.REJECTED,
          level: 2,
        }),
      );
      expect(result.status).toBe(BudgetStatus.DRAFT);
    });
  });

  describe('replaceLineItems() — service-layer validation', () => {
    beforeEach(() => {
      const draft = makeBudget({ lineItems: [] });
      budgetRepo.findOne.mockResolvedValue(draft);
      budgetRepo.save.mockImplementation(async (b: Budget) => b);
      lineItemRepo.delete.mockResolvedValue(undefined);
      lineItemRepo.save.mockResolvedValue([]);
    });

    it('throws when a ONE_OFF line item has no expectedMonth', async () => {
      await expect(
        service.create(
          {
            groupId: 10,
            fiscalYear: 2025,
            fiscalYearStartMonth: 1,
            currency: 'UGX',
            lineItems: [
              {
                accountCode: 'E111',
                description: 'Anniversary event',
                unitType: BudgetLineItemUnitType.ONE_OFF,
                budgetedAmount: 500000,
                // expectedMonth intentionally omitted
              },
            ],
          },
          mockUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws when a non-ONE_OFF line item has an expectedMonth', async () => {
      await expect(
        service.create(
          {
            groupId: 10,
            fiscalYear: 2025,
            fiscalYearStartMonth: 1,
            currency: 'UGX',
            lineItems: [
              {
                accountCode: 'E111',
                description: 'Monthly rent',
                unitType: BudgetLineItemUnitType.MONTHLY,
                budgetedAmount: 500000,
                expectedMonth: 3, // must NOT be set for MONTHLY
              },
            ],
          },
          mockUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('accepts a ONE_OFF line item that has an expectedMonth', async () => {
      const draft = makeBudget({ id: 5 });
      // first findOne (duplicate check) → null; second (findOne after save) → budget with no line items
      budgetRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...draft, lineItems: [] });
      budgetRepo.save.mockResolvedValue(draft);

      await expect(
        service.create(
          {
            groupId: 10,
            fiscalYear: 2025,
            fiscalYearStartMonth: 1,
            currency: 'UGX',
            lineItems: [
              {
                accountCode: 'E111',
                description: 'Anniversary event',
                unitType: BudgetLineItemUnitType.ONE_OFF,
                budgetedAmount: 500000,
                expectedMonth: 4,
              },
            ],
          },
          mockUser,
        ),
      ).resolves.not.toThrow();
    });

    it('accepts a MONTHLY line item with no expectedMonth', async () => {
      const draft = makeBudget({ id: 6 });
      budgetRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...draft, lineItems: [] });
      budgetRepo.save.mockResolvedValue(draft);

      await expect(
        service.create(
          {
            groupId: 10,
            fiscalYear: 2025,
            fiscalYearStartMonth: 1,
            currency: 'UGX',
            lineItems: [
              {
                accountCode: 'E111',
                description: 'Monthly rent',
                unitType: BudgetLineItemUnitType.MONTHLY,
                budgetedAmount: 500000,
              },
            ],
          },
          mockUser,
        ),
      ).resolves.not.toThrow();
    });
  });
});
