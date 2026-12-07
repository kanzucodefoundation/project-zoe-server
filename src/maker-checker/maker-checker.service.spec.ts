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
const ENTITY_ID = 55;
const ENTITY_TYPE = MakerCheckerEntityType.REQUISITION;

function makeLog(action: MakerCheckerAction, level: number): MakerCheckerLog {
  return {
    id: Math.random(),
    tenant: { id: TENANT_ID } as any,
    entityType: ENTITY_TYPE,
    entityId: ENTITY_ID,
    action,
    level,
    performedById: 1,
    performedByName: 'Test User',
    notes: null,
    createdAt: new Date(),
  } as MakerCheckerLog;
}

describe('MakerCheckerService', () => {
  let service: MakerCheckerService;
  let mockLogRepo: { find: jest.Mock; save: jest.Mock };
  let mockConfigRepo: { findOne: jest.Mock; save: jest.Mock };
  let mockConnection: any;

  beforeEach(async () => {
    mockLogRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity) => Promise.resolve({ id: 1, ...entity })),
    };
    mockConfigRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn((entity) => Promise.resolve({ id: 1, ...entity })),
    };

    mockConnection = {
      getRepository: jest.fn((entity) => {
        if (entity === MakerCheckerLog) return mockLogRepo;
        if (entity === MakerCheckerConfig) return mockConfigRepo;
        return {};
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MakerCheckerService,
        { provide: 'CONNECTION', useValue: mockConnection },
      ],
    }).compile();

    service = module.get<MakerCheckerService>(MakerCheckerService);
  });

  describe('canAdvance()', () => {
    it('returns false when no log entries exist (trying REVIEWED)', async () => {
      mockLogRepo.find.mockResolvedValue([]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.REVIEWED,
      );
      expect(result.allowed).toBe(false);
    });

    it('returns false when no log entries exist (trying APPROVED)', async () => {
      mockLogRepo.find.mockResolvedValue([]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(false);
    });

    it('returns false when SUBMITTED exists but REVIEWED is missing (trying APPROVED)', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, 1),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(false);
      expect(result.reason).toMatch(/reviewed/i);
    });

    it('returns true when SUBMITTED + REVIEWED exist (trying APPROVED)', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, 1),
        makeLog(MakerCheckerAction.REVIEWED, 2),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(true);
    });

    it('returns true when full chain SUBMITTED → REVIEWED → APPROVED exists (trying DISBURSED)', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, 1),
        makeLog(MakerCheckerAction.REVIEWED, 2),
        makeLog(MakerCheckerAction.APPROVED, 3),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.DISBURSED,
      );
      expect(result.allowed).toBe(true);
    });

    it('returns true for REJECTED regardless of history (checker always allowed to reject)', async () => {
      mockLogRepo.find.mockResolvedValue([]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.REJECTED,
      );
      expect(result.allowed).toBe(true);
    });

    it('returns false after REJECTED even if prior levels were satisfied', async () => {
      // History: SUBMITTED → REVIEWED → REJECTED
      // The REJECTED resets the cycle; prior REVIEWED no longer counts.
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, 1),
        makeLog(MakerCheckerAction.REVIEWED, 2),
        makeLog(MakerCheckerAction.REJECTED, 2),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(false);
    });

    it('returns true again once entity is re-submitted + re-reviewed after rejection', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, 1),
        makeLog(MakerCheckerAction.REVIEWED, 2),
        makeLog(MakerCheckerAction.REJECTED, 2),
        makeLog(MakerCheckerAction.SUBMITTED, 1),
        makeLog(MakerCheckerAction.REVIEWED, 2),
      ]);
      const result = await service.canAdvance(
        TENANT_ID,
        ENTITY_TYPE,
        ENTITY_ID,
        MakerCheckerAction.APPROVED,
      );
      expect(result.allowed).toBe(true);
    });
  });

  describe('assertCanAdvance()', () => {
    it('throws BadRequestException when canAdvance() would return false', async () => {
      mockLogRepo.find.mockResolvedValue([]);
      await expect(
        service.assertCanAdvance(
          TENANT_ID,
          ENTITY_TYPE,
          ENTITY_ID,
          MakerCheckerAction.APPROVED,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('resolves without throwing when canAdvance() would return true', async () => {
      mockLogRepo.find.mockResolvedValue([
        makeLog(MakerCheckerAction.SUBMITTED, 1),
        makeLog(MakerCheckerAction.REVIEWED, 2),
      ]);
      await expect(
        service.assertCanAdvance(
          TENANT_ID,
          ENTITY_TYPE,
          ENTITY_ID,
          MakerCheckerAction.APPROVED,
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe('upsertConfig()', () => {
    const baseParams = [
      TENANT_ID,
      GROUP_ID,
      ENTITY_TYPE,
      11, // reviewerUserId
      22, // approverUserId
      'UGX',
      99, // performedById
      'Admin User',
    ] as const;

    it('creates a new config row on first call', async () => {
      mockConfigRepo.findOne.mockResolvedValue(null);

      const result = await service.upsertConfig(...baseParams);

      expect(mockConfigRepo.save).toHaveBeenCalledTimes(1);
      const saved: MakerCheckerConfig = mockConfigRepo.save.mock.calls[0][0];
      expect(saved.groupId).toBe(GROUP_ID);
      expect(saved.entityType).toBe(ENTITY_TYPE);
      expect(saved.reviewerUserId).toBe(11);
      expect(saved.approverUserId).toBe(22);
      expect(saved.createdById).toBe(99);
      expect(saved.createdByName).toBe('Admin User');
    });

    it('updates existing config without creating a duplicate row', async () => {
      const existing: Partial<MakerCheckerConfig> = {
        id: 5,
        groupId: GROUP_ID,
        entityType: ENTITY_TYPE,
        reviewerUserId: 11,
        approverUserId: 22,
        currency: 'UGX',
        createdById: 99,
        createdByName: 'Admin User',
      };
      mockConfigRepo.findOne.mockResolvedValue(existing);

      const result = await service.upsertConfig(
        TENANT_ID,
        GROUP_ID,
        ENTITY_TYPE,
        33, // new reviewerUserId
        44, // new approverUserId
        'USD',
        99,
        'Admin User',
      );

      expect(mockConfigRepo.save).toHaveBeenCalledTimes(1);
      const saved: MakerCheckerConfig = mockConfigRepo.save.mock.calls[0][0];
      // id preserved — not a new record
      expect(saved.id).toBe(5);
      expect(saved.reviewerUserId).toBe(33);
      expect(saved.approverUserId).toBe(44);
      expect(saved.currency).toBe('USD');
      // createdBy fields untouched
      expect(saved.createdById).toBe(99);
    });
  });
});
