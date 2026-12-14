import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { MakerCheckerService } from './maker-checker.service';
import { MakerCheckerLog } from './entities/maker-checker-log.entity';
import { MakerCheckerConfig } from './entities/maker-checker-config.entity';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from './enums/maker-checker.enum';

const TENANT_ID = 1;
const GROUP_ID = 10;
const ENTITY_ID = 42;
const ENTITY_TYPE = MakerCheckerEntityType.REQUISITION;

function makeLog(action: MakerCheckerAction, createdAt: Date): any {
  return { action, createdAt, entityId: ENTITY_ID, entityType: ENTITY_TYPE };
}

const t0 = new Date('2026-12-01T10:00:00Z');
const t1 = new Date('2026-12-02T10:00:00Z');
const t2 = new Date('2026-12-03T10:00:00Z');
const t3 = new Date('2026-12-04T10:00:00Z');

describe('MakerCheckerService', () => {
  let service: MakerCheckerService;
  let mockLogRepo: any;
  let mockConfigRepo: any;

  beforeEach(async () => {
    mockLogRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((e: any) => Promise.resolve(e)),
    };
    mockConfigRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn((e: any) => Promise.resolve(e)),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === MakerCheckerLog) return mockLogRepo;
        if (entity === MakerCheckerConfig) return mockConfigRepo;
        throw new Error(`Unexpected entity: ${String(entity)}`);
      }) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MakerCheckerService,
        { provide: 'CONNECTION', useValue: mockConnection },
      ],
    }).compile();

    service = module.get<MakerCheckerService>(MakerCheckerService);
  });

  describe('canAdvance — basic gates', () => {
    it('REJECTED is always allowed', async () => {
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.REJECTED,
      );
      expect(result.allowed).toBe(true);
    });

    it('RETURNED_FOR_REVISION is always allowed', async () => {
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.RETURNED_FOR_REVISION,
      );
      expect(result.allowed).toBe(true);
    });

    it('REVIEWED denied when no SUBMITTED log', async () => {
      mockLogRepo.find.mockResolvedValue([]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.REVIEWED,
      );
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/submitted/i);
    });

    it('REVIEWED allowed when SUBMITTED log exists', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, t0),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.REVIEWED,
      );
      expect(result.allowed).toBe(true);
    });

    it('APPROVED denied when REVIEWED log predates SUBMITTED', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.REVIEWED, t0),
        makeLog(MakerCheckerAction.SUBMITTED, t1),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(false);
    });

    it('APPROVED allowed when REVIEWED is after SUBMITTED', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, t0),
        makeLog(MakerCheckerAction.REVIEWED, t1),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(true);
    });

    it('SENIOR_APPROVED denied when no APPROVED log', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, t0),
        makeLog(MakerCheckerAction.REVIEWED, t1),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.SENIOR_APPROVED,
      );
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/approved/i);
    });

    it('SENIOR_APPROVED allowed when APPROVED log exists', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, t0),
        makeLog(MakerCheckerAction.REVIEWED, t1),
        makeLog(MakerCheckerAction.APPROVED, t2),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.SENIOR_APPROVED,
      );
      expect(result.allowed).toBe(true);
    });
  });

  describe('canAdvance — DISBURSED senior-approval gate', () => {
    const fullApprovedHistory = [
      makeLog(MakerCheckerAction.SUBMITTED, t0),
      makeLog(MakerCheckerAction.REVIEWED, t1),
      makeLog(MakerCheckerAction.APPROVED, t2),
    ];

    it('DISBURSED allowed when no config exists (no senior gate)', async () => {
      mockLogRepo.find.mockResolvedValue(fullApprovedHistory);
      mockConfigRepo.findOne.mockResolvedValue(null);

      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
        { groupId: GROUP_ID, amount: 1000 },
      );
      expect(result.allowed).toBe(true);
    });

    it('DISBURSED allowed when config has no seniorApproverUserId', async () => {
      mockLogRepo.find.mockResolvedValue(fullApprovedHistory);
      mockConfigRepo.findOne.mockResolvedValue({
        seniorApproverUserId: null,
        seniorApproverMinAmount: null,
      });

      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
        { groupId: GROUP_ID, amount: 1000 },
      );
      expect(result.allowed).toBe(true);
    });

    it('DISBURSED denied when seniorApproverUserId set and amount above threshold and no SENIOR_APPROVED', async () => {
      mockLogRepo.find.mockResolvedValue(fullApprovedHistory);
      mockConfigRepo.findOne.mockResolvedValue({
        seniorApproverUserId: 50,
        seniorApproverMinAmount: 500,
      });

      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
        { groupId: GROUP_ID, amount: 1000 },
      );
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/senior/i);
    });

    it('DISBURSED allowed when seniorApproverUserId set but amount is below threshold', async () => {
      mockLogRepo.find.mockResolvedValue(fullApprovedHistory);
      mockConfigRepo.findOne.mockResolvedValue({
        seniorApproverUserId: 50,
        seniorApproverMinAmount: 500,
      });

      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
        { groupId: GROUP_ID, amount: 100 },
      );
      expect(result.allowed).toBe(true);
    });

    it('DISBURSED allowed when seniorApproverUserId set, no threshold, and SENIOR_APPROVED exists', async () => {
      mockLogRepo.find.mockResolvedValue([
        ...fullApprovedHistory,
        makeLog(MakerCheckerAction.SENIOR_APPROVED, t3),
      ]);
      mockConfigRepo.findOne.mockResolvedValue({
        seniorApproverUserId: 50,
        seniorApproverMinAmount: null,
      });

      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
        { groupId: GROUP_ID, amount: 5000 },
      );
      expect(result.allowed).toBe(true);
    });

    it('DISBURSED denied when no context provided but no APPROVED log', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, t0),
        makeLog(MakerCheckerAction.REVIEWED, t1),
      ]);

      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
      );
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/approved/i);
    });

    it('assertCanAdvance throws BadRequestException when not allowed', async () => {
      mockLogRepo.find.mockResolvedValue([]);

      await expect(
        service.assertCanAdvance(
          TENANT_ID,
          ENTITY_TYPE,
          ENTITY_ID,
          MakerCheckerAction.REVIEWED,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
