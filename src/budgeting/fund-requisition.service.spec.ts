import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { FundRequisitionService } from './fund-requisition.service';
import { FundRequisition } from './entities/fund-requisition.entity';
import { RequisitionLineItem } from './entities/requisition-line-item.entity';
import { Budget } from './entities/budget.entity';
import { BudgetStatus } from './enums/budget.enum';
import { RequisitionStatus } from './enums/requisition.enum';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuditLogService } from '../audit/audit.service';
import { MakerCheckerService } from '../maker-checker/maker-checker.service';
import { FundAccountabilityService } from './fund-accountability.service';

const TENANT_ID = 1;
const GROUP_ID = 10;
const BUDGET_ID = 5;

const mockUser = { id: 1, name: 'Test User' };

function makeApprovedBudget(overrides: Partial<Budget> = {}): any {
  return {
    id: BUDGET_ID,
    groupId: GROUP_ID,
    fiscalYear: 2026,
    currency: 'UGX',
    status: BudgetStatus.APPROVED,
    ...overrides,
  };
}

describe('FundRequisitionService', () => {
  let service: FundRequisitionService;
  let mockRequisitionRepo: any;
  let mockBudgetRepo: any;
  let mockMakerChecker: any;

  beforeEach(async () => {
    mockRequisitionRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity: any) =>
        Promise.resolve({ ...entity, id: 100, tenant: { id: TENANT_ID } }),
      ),
      createQueryBuilder: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    };

    mockBudgetRepo = {
      findOne: jest.fn(),
    };

    mockMakerChecker = {
      recordAction: jest.fn().mockResolvedValue({}),
      assertCanAdvance: jest.fn().mockResolvedValue(undefined),
      getHistory: jest.fn().mockResolvedValue([]),
      getConfig: jest.fn().mockResolvedValue(null),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === FundRequisition) return mockRequisitionRepo;
        if (entity === RequisitionLineItem)
          return {
            find: jest.fn().mockResolvedValue([]),
            save: jest.fn(),
            delete: jest.fn(),
          };
        if (entity === Budget) return mockBudgetRepo;
        throw new Error(`Unexpected entity: ${entity}`);
      }) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FundRequisitionService,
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
          provide: FundAccountabilityService,
          useValue: { getPreviousSurplus: jest.fn().mockResolvedValue(0) },
        },
      ],
    }).compile();

    service = module.get<FundRequisitionService>(FundRequisitionService);
  });

  // ─── create() ────────────────────────────────────────────────────────────

  describe('create()', () => {
    const baseDto = {
      budgetId: BUDGET_ID,
      requisitionDate: '2026-01-15',
      currency: 'UGX',
    };

    it('throws BadRequestException when the budget does not exist', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(null);

      await expect(service.create(baseDto, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException when the budget exists but is not APPROVED', async () => {
      mockBudgetRepo.findOne.mockResolvedValue(null); // findOne with APPROVED filter returns null

      await expect(service.create(baseDto, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('derives groupId from the linked budget, not the DTO', async () => {
      const budget = makeApprovedBudget({ groupId: GROUP_ID });
      mockBudgetRepo.findOne.mockResolvedValue(budget);
      mockRequisitionRepo.findOne
        .mockResolvedValueOnce(null) // outstanding DISBURSED check → none
        .mockResolvedValueOnce({
          ...makeApprovedBudget(),
          id: 100,
          requisitionNumber: '2026-001',
          status: RequisitionStatus.DRAFT,
          lineItems: [],
        });

      await service.create(baseDto, mockUser);

      const savedReq = mockRequisitionRepo.save.mock.calls[0][0];
      expect(savedReq.groupId).toBe(GROUP_ID);
    });

    it('derives fiscalYear from the linked budget, not the DTO', async () => {
      const budget = makeApprovedBudget({ fiscalYear: 2026 });
      mockBudgetRepo.findOne.mockResolvedValue(budget);
      mockRequisitionRepo.findOne
        .mockResolvedValueOnce(null) // outstanding DISBURSED check → none
        .mockResolvedValueOnce({
          ...makeApprovedBudget(),
          id: 100,
          requisitionNumber: '2026-001',
          status: RequisitionStatus.DRAFT,
          lineItems: [],
        });

      await service.create(baseDto, mockUser);

      const savedReq = mockRequisitionRepo.save.mock.calls[0][0];
      expect(savedReq.fiscalYear).toBe(2026);
    });

    it('sets budgetId on the requisition', async () => {
      const budget = makeApprovedBudget();
      mockBudgetRepo.findOne.mockResolvedValue(budget);
      mockRequisitionRepo.findOne
        .mockResolvedValueOnce(null) // outstanding DISBURSED check → none
        .mockResolvedValueOnce({
          ...makeApprovedBudget(),
          id: 100,
          requisitionNumber: '2026-001',
          status: RequisitionStatus.DRAFT,
          lineItems: [],
        });

      await service.create(baseDto, mockUser);

      const savedReq = mockRequisitionRepo.save.mock.calls[0][0];
      expect(savedReq.budget).toEqual({ id: BUDGET_ID });
    });

    it('creates the requisition with DRAFT status', async () => {
      const budget = makeApprovedBudget();
      mockBudgetRepo.findOne.mockResolvedValue(budget);
      mockRequisitionRepo.findOne
        .mockResolvedValueOnce(null) // outstanding DISBURSED check → none
        .mockResolvedValueOnce({
          ...makeApprovedBudget(),
          id: 100,
          requisitionNumber: '2026-001',
          status: RequisitionStatus.DRAFT,
          lineItems: [],
        });

      await service.create(baseDto, mockUser);

      const savedReq = mockRequisitionRepo.save.mock.calls[0][0];
      expect(savedReq.status).toBe(RequisitionStatus.DRAFT);
    });
  });

  // ─── review() ────────────────────────────────────────────────────────────

  describe('review()', () => {
    const submittedReq = {
      id: 1,
      groupId: GROUP_ID,
      status: RequisitionStatus.SUBMITTED,
      lineItems: [],
    };

    it('throws BadRequestException when no config exists', async () => {
      mockRequisitionRepo.findOne.mockResolvedValueOnce(submittedReq);
      mockMakerChecker.getConfig.mockResolvedValueOnce(null);

      await expect(service.review(1, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws ForbiddenException when the user is not the configured reviewer', async () => {
      mockRequisitionRepo.findOne.mockResolvedValueOnce(submittedReq);
      mockMakerChecker.getConfig.mockResolvedValueOnce({
        reviewerUserId: 999,
        approverUserId: 2,
      });

      await expect(service.review(1, mockUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('records the review action when the user is the configured reviewer', async () => {
      mockRequisitionRepo.findOne.mockResolvedValueOnce(submittedReq);
      mockMakerChecker.getConfig.mockResolvedValueOnce({
        reviewerUserId: mockUser.id,
        approverUserId: 2,
      });

      await service.review(1, mockUser);

      expect(mockMakerChecker.recordAction).toHaveBeenCalledWith(
        expect.objectContaining({ performedById: mockUser.id }),
      );
    });
  });

  // ─── approve() ───────────────────────────────────────────────────────────

  describe('approve()', () => {
    const submittedReq = {
      id: 1,
      groupId: GROUP_ID,
      status: RequisitionStatus.SUBMITTED,
      lineItems: [],
    };

    it('throws BadRequestException when no config exists', async () => {
      mockRequisitionRepo.findOne.mockResolvedValueOnce(submittedReq);
      mockMakerChecker.getConfig.mockResolvedValueOnce(null);

      await expect(service.approve(1, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws ForbiddenException when the user is not the configured approver', async () => {
      mockRequisitionRepo.findOne.mockResolvedValueOnce(submittedReq);
      mockMakerChecker.getConfig.mockResolvedValueOnce({
        reviewerUserId: 1,
        approverUserId: 999,
      });

      await expect(service.approve(1, mockUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('records the approval action when the user is the configured approver', async () => {
      mockRequisitionRepo.findOne
        .mockResolvedValueOnce(submittedReq) // findOne in approve()
        .mockResolvedValueOnce(submittedReq); // findOne in the return value at the end
      mockMakerChecker.getConfig.mockResolvedValueOnce({
        reviewerUserId: 1,
        approverUserId: mockUser.id,
      });
      mockRequisitionRepo.save.mockResolvedValueOnce({
        ...submittedReq,
        status: RequisitionStatus.APPROVED,
      });

      await service.approve(1, mockUser);

      expect(mockMakerChecker.recordAction).toHaveBeenCalledWith(
        expect.objectContaining({ performedById: mockUser.id }),
      );
    });
  });
});
