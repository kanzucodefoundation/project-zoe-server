import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Connection, In } from 'typeorm';
import { FundAccountabilityService } from './fund-accountability.service';
import { FundAccountability } from './entities/fund-accountability.entity';
import { AccountabilityLineItem } from './entities/accountability-line-item.entity';
import { FundRequisition } from './entities/fund-requisition.entity';
import { RequisitionLineItem } from './entities/requisition-line-item.entity';
import { AccountabilityStatus } from './enums/accountability.enum';
import { RequisitionStatus } from './enums/requisition.enum';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuthorizationService } from '../authorization/authorization.service';
import { AuditLogService } from '../audit/audit.service';
import { MakerCheckerService } from '../maker-checker/maker-checker.service';

const TENANT_ID = 1;
const GROUP_ID = 10;
const REQ_ID = 42;
const ACC_ID = 7;

const mockUser = { id: 1, name: 'Test User' };

function makeReqLineItem(overrides: Partial<RequisitionLineItem> = {}): any {
  return {
    id: 100,
    accountCode: 'E111',
    description: 'Garage Rent',
    requestedAmount: 100_000,
    approvedAmount: 90_000,
    sortOrder: 0,
    ...overrides,
  };
}

function makeRequisition(
  status: RequisitionStatus,
  lineItems: any[] = [],
): any {
  return {
    id: REQ_ID,
    groupId: GROUP_ID,
    status,
    amountDue: 500_000,
    lineItems,
  };
}

function makeAccountability(overrides: Partial<FundAccountability> = {}): any {
  return {
    id: ACC_ID,
    requisitionId: REQ_ID,
    groupId: GROUP_ID,
    amountReceived: 500_000,
    additionalFundsReceived: 0,
    closingBalance: 0,
    status: AccountabilityStatus.DRAFT,
    lineItems: [],
    ...overrides,
  };
}

function createChainableQb(terminalMethods: Record<string, jest.Mock>) {
  return {
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    ...terminalMethods,
  } as any;
}

describe('FundAccountabilityService', () => {
  let service: FundAccountabilityService;
  let mockAccountabilityRepo: any;
  let mockLineItemRepo: any;
  let mockRequisitionRepo: any;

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

    mockAccountabilityRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity: any) =>
        Promise.resolve({ ...entity, id: ACC_ID }),
      ),
      remove: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(),
    };

    mockLineItemRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      save: jest.fn((entity: any) =>
        Array.isArray(entity)
          ? Promise.resolve(entity)
          : Promise.resolve({ ...entity, id: 200 }),
      ),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    mockRequisitionRepo = {
      findOne: jest.fn(),
      save: jest.fn((entity: any) => Promise.resolve(entity)),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === FundAccountability) return mockAccountabilityRepo;
        if (entity === AccountabilityLineItem) return mockLineItemRepo;
        if (entity === FundRequisition) return mockRequisitionRepo;
        if (entity === RequisitionLineItem) return {};
        throw new Error(`Unexpected entity in getRepository: ${entity}`);
      }) as any,
      transaction: jest.fn(async (cb: (manager: any) => Promise<any>) => {
        const manager = {
          findOne: jest.fn((entity: any, opts: any) => {
            if (entity === FundAccountability)
              return mockAccountabilityRepo.findOne(opts);
            if (entity === AccountabilityLineItem)
              return mockLineItemRepo.findOne(opts);
            if (entity === FundRequisition)
              return mockRequisitionRepo.findOne(opts);
            return Promise.resolve(null);
          }),
          find: jest.fn((entity: any, opts: any) => {
            if (entity === AccountabilityLineItem)
              return mockLineItemRepo.find(opts);
            return Promise.resolve([]);
          }),
          save: jest.fn((entity: any, data: any) => {
            if (entity === FundAccountability)
              return mockAccountabilityRepo.save(data);
            if (entity === AccountabilityLineItem)
              return mockLineItemRepo.save(data);
            if (entity === FundRequisition)
              return mockRequisitionRepo.save(data);
            return Promise.resolve(data);
          }),
        };
        return cb(manager);
      }) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FundAccountabilityService,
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
      ],
    }).compile();

    service = module.get<FundAccountabilityService>(FundAccountabilityService);
  });

  // ─── create() ────────────────────────────────────────────────────────────

  describe('create()', () => {
    it('throws BadRequestException when the requisition is not DISBURSED', async () => {
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.APPROVED),
      );

      await expect(
        service.create({ requisitionId: REQ_ID }, mockUser),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when the requisition does not exist', async () => {
      mockRequisitionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.create({ requisitionId: REQ_ID }, mockUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when an accountability already exists for the requisition', async () => {
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED),
      );
      mockAccountabilityRepo.findOne.mockResolvedValue(makeAccountability());

      await expect(
        service.create({ requisitionId: REQ_ID }, mockUser),
      ).rejects.toThrow(ConflictException);
    });

    it('pre-populates AccountabilityLineItems from the requisition line items', async () => {
      const reqLine = makeReqLineItem({ approvedAmount: 90_000 });
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED, [reqLine]),
      );
      // first call: duplicate check → null; second call: findOne inside create
      mockAccountabilityRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValue(makeAccountability());

      await service.create({ requisitionId: REQ_ID }, mockUser);

      expect(mockLineItemRepo.save).toHaveBeenCalled();
      const savedItems: AccountabilityLineItem[] =
        mockLineItemRepo.save.mock.calls[0][0];
      expect(savedItems).toHaveLength(1);
      expect(savedItems[0].requisitionLineItemId).toBe(reqLine.id);
    });

    it('sets amountBudgeted from approvedAmount and amountExpended to 0', async () => {
      const reqLine = makeReqLineItem({ approvedAmount: 90_000 });
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED, [reqLine]),
      );
      mockAccountabilityRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValue(makeAccountability());

      await service.create({ requisitionId: REQ_ID }, mockUser);

      const savedItems: AccountabilityLineItem[] =
        mockLineItemRepo.save.mock.calls[0][0];
      expect(savedItems[0].amountBudgeted).toBe(90_000);
      expect(savedItems[0].amountExpended).toBe(0);
    });

    it('falls back to requestedAmount when approvedAmount is null', async () => {
      const reqLine = makeReqLineItem({
        approvedAmount: null,
        requestedAmount: 100_000,
      });
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED, [reqLine]),
      );
      mockAccountabilityRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValue(makeAccountability());

      await service.create({ requisitionId: REQ_ID }, mockUser);

      const savedItems: AccountabilityLineItem[] =
        mockLineItemRepo.save.mock.calls[0][0];
      expect(savedItems[0].amountBudgeted).toBe(100_000);
    });

    it('sets variance = amountBudgeted - amountExpended on pre-populated items', async () => {
      const reqLine = makeReqLineItem({ approvedAmount: 90_000 });
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED, [reqLine]),
      );
      mockAccountabilityRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValue(makeAccountability());

      await service.create({ requisitionId: REQ_ID }, mockUser);

      const savedItems: AccountabilityLineItem[] =
        mockLineItemRepo.save.mock.calls[0][0];
      const li = savedItems[0];
      expect(li.variance).toBe(
        Number(li.amountBudgeted) - Number(li.amountExpended),
      );
    });
  });

  // ─── addUnplannedLineItem() ───────────────────────────────────────────────

  describe('addUnplannedLineItem()', () => {
    it('creates a line item with requisitionLineItemId null and amountBudgeted 0', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({ lineItems: [] }),
      );

      await service.addUnplannedLineItem(
        ACC_ID,
        {
          accountCode: 'E200',
          description: 'Emergency fuel',
          amountExpended: 25_000,
        },
        mockUser,
      );

      const saved = mockLineItemRepo.save.mock.calls[0][0];
      expect(saved.requisitionLineItemId).toBeNull();
      expect(saved.amountBudgeted).toBe(0);
    });

    it('sets variance to negative amountExpended (0 budgeted minus expended)', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({ lineItems: [] }),
      );

      await service.addUnplannedLineItem(
        ACC_ID,
        {
          accountCode: 'E200',
          description: 'Emergency fuel',
          amountExpended: 25_000,
        },
        mockUser,
      );

      const saved = mockLineItemRepo.save.mock.calls[0][0];
      expect(saved.variance).toBe(-25_000);
    });

    it('throws BadRequestException when the accountability is not DRAFT', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({ status: AccountabilityStatus.SUBMITTED }),
      );

      await expect(
        service.addUnplannedLineItem(
          ACC_ID,
          { accountCode: 'E200', description: 'Test', amountExpended: 1_000 },
          mockUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ─── computeClosingBalance() ─────────────────────────────────────────────

  describe('computeClosingBalance()', () => {
    it('computes totalReceived as amountReceived + additionalFundsReceived', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({
          amountReceived: 500_000,
          additionalFundsReceived: 50_000,
        }),
      );
      mockLineItemRepo.find.mockResolvedValue([]);

      const result = await service.computeClosingBalance(ACC_ID);

      expect(result.totalReceived).toBe(550_000);
    });

    it('computes closingBalance = totalReceived - totalExpended', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({
          amountReceived: 500_000,
          additionalFundsReceived: 50_000,
        }),
      );
      mockLineItemRepo.find.mockResolvedValue([
        { amountExpended: 200_000 },
        { amountExpended: 150_000 },
      ]);

      const result = await service.computeClosingBalance(ACC_ID);

      expect(result.totalExpended).toBe(350_000);
      expect(result.closingBalance).toBe(200_000); // 550_000 - 350_000
    });

    it('returns a positive closingBalance when underspent', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({
          amountReceived: 500_000,
          additionalFundsReceived: 0,
        }),
      );
      mockLineItemRepo.find.mockResolvedValue([{ amountExpended: 400_000 }]);

      const result = await service.computeClosingBalance(ACC_ID);

      expect(result.closingBalance).toBeGreaterThan(0);
      expect(result.closingBalance).toBe(100_000);
    });

    it('returns a negative closingBalance when overspent', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({
          amountReceived: 300_000,
          additionalFundsReceived: 0,
        }),
      );
      mockLineItemRepo.find.mockResolvedValue([{ amountExpended: 400_000 }]);

      const result = await service.computeClosingBalance(ACC_ID);

      expect(result.closingBalance).toBeLessThan(0);
      expect(result.closingBalance).toBe(-100_000);
    });
  });

  // ─── close() ─────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('throws BadRequestException when status is not APPROVED', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({ status: AccountabilityStatus.SUBMITTED }),
      );

      await expect(service.close(ACC_ID, mockUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('sets the linked FundRequisition status to CLOSED', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({ status: AccountabilityStatus.APPROVED }),
      );
      mockLineItemRepo.find.mockResolvedValue([{ amountExpended: 400_000 }]);
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED),
      );

      await service.close(ACC_ID, mockUser);

      expect(mockRequisitionRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: RequisitionStatus.CLOSED }),
      );
    });

    it('persists the computed closingBalance on the accountability before saving', async () => {
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({
          status: AccountabilityStatus.APPROVED,
          amountReceived: 500_000,
          additionalFundsReceived: 0,
        }),
      );
      mockLineItemRepo.find.mockResolvedValue([{ amountExpended: 400_000 }]);
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED),
      );

      await service.close(ACC_ID, mockUser);

      // The first accountabilityRepo.save call carries the closingBalance
      const firstAccSave = mockAccountabilityRepo.save.mock.calls[0][0];
      expect(firstAccSave.closingBalance).toBe(100_000); // 500_000 - 400_000
    });
  });

  // ─── getPreviousSurplus() ─────────────────────────────────────────────────

  describe('getPreviousSurplus()', () => {
    it('returns 0 when no prior closed accountability exists for the location', async () => {
      const qb = createChainableQb({
        getRawOne: jest.fn().mockResolvedValue(undefined),
      });
      mockAccountabilityRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getPreviousSurplus(TENANT_ID, GROUP_ID);

      expect(result).toBe(0);
    });

    it('returns the closingBalance of the most recent closed accountability', async () => {
      const qb = createChainableQb({
        getRawOne: jest.fn().mockResolvedValue({ closingBalance: '75000' }),
      });
      mockAccountabilityRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getPreviousSurplus(TENANT_ID, GROUP_ID);

      expect(result).toBe(75_000);
    });

    it('converts the raw Postgres decimal string to a JS number', async () => {
      const qb = createChainableQb({
        getRawOne: jest.fn().mockResolvedValue({ closingBalance: '123456.78' }),
      });
      mockAccountabilityRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getPreviousSurplus(TENANT_ID, GROUP_ID);

      expect(typeof result).toBe('number');
      expect(result).toBeCloseTo(123_456.78);
    });

    it('scopes the query to the correct tenant and group', async () => {
      const qb = createChainableQb({
        getRawOne: jest.fn().mockResolvedValue(undefined),
      });
      mockAccountabilityRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getPreviousSurplus(TENANT_ID, GROUP_ID);

      expect(qb.where).toHaveBeenCalledWith(
        expect.stringContaining('tenantId'),
        expect.objectContaining({ tenantId: TENANT_ID }),
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('groupId'),
        expect.objectContaining({ groupId: GROUP_ID }),
      );
    });

    it('adds a req.id < beforeRequisitionId filter when beforeRequisitionId is provided', async () => {
      const qb = createChainableQb({
        getRawOne: jest.fn().mockResolvedValue(undefined),
      });
      mockAccountabilityRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getPreviousSurplus(TENANT_ID, GROUP_ID, 5);

      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('beforeRequisitionId'),
        expect.objectContaining({ beforeRequisitionId: 5 }),
      );
    });

    it('omits the req.id filter when beforeRequisitionId is not provided', async () => {
      const qb = createChainableQb({
        getRawOne: jest.fn().mockResolvedValue(undefined),
      });
      mockAccountabilityRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getPreviousSurplus(TENANT_ID, GROUP_ID);

      const andWhereCalls: string[] = qb.andWhere.mock.calls.map(
        (c: any[]) => c[0],
      );
      expect(
        andWhereCalls.every((s) => !s.includes('beforeRequisitionId')),
      ).toBe(true);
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
      const { where } = mockAccountabilityRepo.find.mock.calls[0][0];
      expect(where.groupId).toEqual(In([10, 11]));
      expect(where.tenant).toEqual({ id: TENANT_ID });
    });

    it('narrows to the requested location when it is visible', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValue([10, 11]);

      await service.findAll({ groupId: 11 }, mockUser);

      const { where } = mockAccountabilityRepo.find.mock.calls[0][0];
      expect(where.groupId).toEqual(In([11]));
    });

    it('returns nothing for a location the user cannot see', async () => {
      const result = await service.findAll({ groupId: 999 }, mockUser);

      expect(result).toEqual([]);
      expect(mockAccountabilityRepo.find).not.toHaveBeenCalled();
    });

    it('returns nothing when the user has no finance role', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValue([]);

      expect(await service.findAll({}, mockUser)).toEqual([]);
      expect(mockAccountabilityRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('location permission checks', () => {
    const cases: Array<[string, string, any, () => Promise<any>]> = [
      [
        'create',
        'SUBMIT_ACCOUNTABILITY',
        null,
        () => service.create({ requisitionId: REQ_ID }, mockUser),
      ],
      [
        'findOneForUser',
        'VIEW_FINANCE',
        AccountabilityStatus.DRAFT,
        () => service.findOneForUser(ACC_ID, mockUser),
      ],
      [
        'getHistory',
        'VIEW_FINANCE',
        AccountabilityStatus.DRAFT,
        () => service.getHistory(ACC_ID, mockUser),
      ],
      [
        'getClosingBalance',
        'VIEW_FINANCE',
        AccountabilityStatus.DRAFT,
        () => service.getClosingBalance(ACC_ID, mockUser),
      ],
      [
        'update',
        'SUBMIT_ACCOUNTABILITY',
        AccountabilityStatus.DRAFT,
        () => service.update(ACC_ID, { amountReceived: 1 }, mockUser),
      ],
      [
        'remove',
        'SUBMIT_ACCOUNTABILITY',
        AccountabilityStatus.DRAFT,
        () => service.remove(ACC_ID, mockUser),
      ],
      [
        'addUnplannedLineItem',
        'SUBMIT_ACCOUNTABILITY',
        AccountabilityStatus.DRAFT,
        () =>
          service.addUnplannedLineItem(
            ACC_ID,
            { accountCode: 'E1', description: 'x', amountExpended: 1 },
            mockUser,
          ),
      ],
      [
        'removeUnplannedLineItem',
        'SUBMIT_ACCOUNTABILITY',
        AccountabilityStatus.DRAFT,
        () => service.removeUnplannedLineItem(ACC_ID, 1, mockUser),
      ],
      [
        'submitForApproval',
        'SUBMIT_ACCOUNTABILITY',
        AccountabilityStatus.DRAFT,
        () => service.submitForApproval(ACC_ID, mockUser),
      ],
      [
        'review',
        'REVIEW_ACCOUNTABILITY',
        AccountabilityStatus.SUBMITTED,
        () => service.review(ACC_ID, mockUser),
      ],
      [
        'approve',
        'APPROVE_ACCOUNTABILITY',
        AccountabilityStatus.SUBMITTED,
        () => service.approve(ACC_ID, mockUser),
      ],
      [
        'reject',
        'REVIEW_ACCOUNTABILITY',
        AccountabilityStatus.SUBMITTED,
        () => service.reject(ACC_ID, mockUser),
      ],
      [
        'returnForRevision',
        'REVIEW_ACCOUNTABILITY',
        AccountabilityStatus.SUBMITTED,
        () => service.returnForRevision(ACC_ID, mockUser),
      ],
      [
        'close',
        'APPROVE_ACCOUNTABILITY',
        AccountabilityStatus.APPROVED,
        () => service.close(ACC_ID, mockUser),
      ],
    ];

    it.each(cases)(
      '%s is refused without %s and has no side effects',
      async (_name, permission, status, call) => {
        mockRequisitionRepo.findOne.mockResolvedValue(
          makeRequisition(RequisitionStatus.DISBURSED),
        );
        mockAccountabilityRepo.findOne.mockResolvedValue(
          makeAccountability({ status, lineItems: [{ id: 1 } as any] }),
        );
        mockAuthorization.assertPermission.mockRejectedValue(
          new ForbiddenException(),
        );

        await expect(call()).rejects.toThrow(ForbiddenException);

        expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
          mockUser,
          permission,
          GROUP_ID,
        );
        expect(mockAccountabilityRepo.save).not.toHaveBeenCalled();
        expect(mockAccountabilityRepo.remove).not.toHaveBeenCalled();
        expect(mockMakerChecker.recordAction).not.toHaveBeenCalled();
        expect(mockMakerChecker.getHistory).not.toHaveBeenCalled();
      },
    );

    it('findOneForUser returns the record when permitted', async () => {
      const status = undefined;
      mockRequisitionRepo.findOne.mockResolvedValue(
        makeRequisition(RequisitionStatus.DISBURSED),
      );
      mockAccountabilityRepo.findOne.mockResolvedValue(
        makeAccountability({ status, lineItems: [{ id: 1 } as any] }),
      );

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
