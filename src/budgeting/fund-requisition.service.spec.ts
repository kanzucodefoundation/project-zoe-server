import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Connection, In } from 'typeorm';
import { FundRequisitionService } from './fund-requisition.service';
import { FundRequisition } from './entities/fund-requisition.entity';
import { RequisitionLineItem } from './entities/requisition-line-item.entity';
import { Budget } from './entities/budget.entity';
import { BudgetStatus } from './enums/budget.enum';
import { RequisitionStatus } from './enums/requisition.enum';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuthorizationService } from '../authorization/authorization.service';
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

  let mockAuthorization: any;
  let mockMakerChecker: any;

  beforeEach(async () => {
    mockAuthorization = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      getGroupIdsByPermission: jest.fn().mockResolvedValue([GROUP_ID]),
    };
    mockMakerChecker = {
      recordAction: jest.fn().mockResolvedValue({}),
      assertCanAdvance: jest.fn().mockResolvedValue(undefined),
      getHistory: jest.fn().mockResolvedValue([]),
    };

    mockRequisitionRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity: any) =>
        Promise.resolve({ ...entity, id: 100, tenant: { id: TENANT_ID } }),
      ),
      remove: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    };

    mockBudgetRepo = {
      findOne: jest.fn(),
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
        { provide: AuthorizationService, useValue: mockAuthorization },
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

  // ─── location visibility ────────────────────────────────────────────────

  describe('findAll() location scoping', () => {
    it('only queries locations where the user has VIEW_FINANCE', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValue([10, 11]);

      await service.findAll({}, mockUser);

      expect(mockAuthorization.getGroupIdsByPermission).toHaveBeenCalledWith(
        mockUser,
        'VIEW_FINANCE',
      );
      const { where } = mockRequisitionRepo.find.mock.calls[0][0];
      expect(where.groupId).toEqual(In([10, 11]));
      expect(where.tenant).toEqual({ id: TENANT_ID });
    });

    it('narrows to the requested location when it is visible', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValue([10, 11]);

      await service.findAll({ groupId: 11 }, mockUser);

      const { where } = mockRequisitionRepo.find.mock.calls[0][0];
      expect(where.groupId).toEqual(In([11]));
    });

    it('returns nothing for a location the user cannot see', async () => {
      const result = await service.findAll({ groupId: 999 }, mockUser);

      expect(result).toEqual([]);
      expect(mockRequisitionRepo.find).not.toHaveBeenCalled();
    });

    it('returns nothing when the user has no finance role', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValue([]);

      expect(await service.findAll({}, mockUser)).toEqual([]);
      expect(mockRequisitionRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('location permission checks', () => {
    const cases: Array<[string, string, any, () => Promise<any>]> = [
      [
        'create',
        'CREATE_REQUISITION',
        null,
        () =>
          service.create(
            {
              budgetId: BUDGET_ID,
              requisitionDate: '2026-01-15',
              currency: 'UGX',
            },
            mockUser,
          ),
      ],
      [
        'findOneForUser',
        'VIEW_FINANCE',
        RequisitionStatus.DRAFT,
        () => service.findOneForUser(1, mockUser),
      ],
      [
        'getHistory',
        'VIEW_FINANCE',
        RequisitionStatus.DRAFT,
        () => service.getHistory(1, mockUser),
      ],
      [
        'update',
        'CREATE_REQUISITION',
        RequisitionStatus.DRAFT,
        () => service.update(1, { currency: 'USD' }, mockUser),
      ],
      [
        'remove',
        'CREATE_REQUISITION',
        RequisitionStatus.DRAFT,
        () => service.remove(1, mockUser),
      ],
      [
        'submitForApproval',
        'CREATE_REQUISITION',
        RequisitionStatus.DRAFT,
        () => service.submitForApproval(1, mockUser),
      ],
      [
        'review',
        'REVIEW_REQUISITION',
        RequisitionStatus.SUBMITTED,
        () => service.review(1, mockUser),
      ],
      [
        'approve',
        'APPROVE_REQUISITION',
        RequisitionStatus.SUBMITTED,
        () => service.approve(1, mockUser),
      ],
      [
        'reject',
        'REVIEW_REQUISITION',
        RequisitionStatus.SUBMITTED,
        () => service.reject(1, mockUser),
      ],
      [
        'returnForRevision',
        'REVIEW_REQUISITION',
        RequisitionStatus.SUBMITTED,
        () => service.returnForRevision(1, mockUser),
      ],
    ];

    it.each(cases)(
      '%s is refused without %s and has no side effects',
      async (_name, permission, status, call) => {
        mockBudgetRepo.findOne.mockResolvedValue(makeApprovedBudget());
        mockRequisitionRepo.findOne.mockResolvedValue({
          id: 1,
          groupId: GROUP_ID,
          status,
          lineItems: [{ id: 1 }],
        });
        mockAuthorization.assertPermission.mockRejectedValue(
          new ForbiddenException(),
        );

        await expect(call()).rejects.toThrow(ForbiddenException);

        expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
          mockUser,
          permission,
          GROUP_ID,
        );
        expect(mockRequisitionRepo.save).not.toHaveBeenCalled();
        expect(mockRequisitionRepo.remove).not.toHaveBeenCalled();
        expect(mockMakerChecker.recordAction).not.toHaveBeenCalled();
        expect(mockMakerChecker.getHistory).not.toHaveBeenCalled();
      },
    );

    it('findOneForUser returns the record when permitted', async () => {
      const status = undefined;
      mockBudgetRepo.findOne.mockResolvedValue(makeApprovedBudget());
      mockRequisitionRepo.findOne.mockResolvedValue({
        id: 1,
        groupId: GROUP_ID,
        status,
        lineItems: [{ id: 1 }],
      });

      const result = await service.findOneForUser(1, mockUser);

      expect(result.groupId).toBe(GROUP_ID);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        mockUser,
        'VIEW_FINANCE',
        GROUP_ID,
      );
    });
  });
});
