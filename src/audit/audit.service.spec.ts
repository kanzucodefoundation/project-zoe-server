import { Test, TestingModule } from '@nestjs/testing';
import { Connection } from 'typeorm';
import { AuditLogService } from './audit.service';
import { AuditAction, AuditLog } from './entities/audit-log.entity';

describe('AuditLogService', () => {
  let service: AuditLogService;
  let mockRepo: { save: jest.Mock; find: jest.Mock };
  let mockConnection: Partial<Connection>;

  const TENANT_ID = 1;
  const USER_ID = 42;
  const USER_NAME = 'Jane Doe';

  beforeEach(async () => {
    mockRepo = {
      save: jest.fn((entity) => Promise.resolve({ id: 100, ...entity })),
      find: jest.fn().mockResolvedValue([]),
    };

    mockConnection = {
      getRepository: jest.fn().mockReturnValue(mockRepo),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditLogService,
        { provide: 'CONNECTION', useValue: mockConnection },
      ],
    }).compile();

    service = module.get<AuditLogService>(AuditLogService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('record()', () => {
    it('writes one row with the correct shape', async () => {
      const result = await service.record({
        tenantId: TENANT_ID,
        entityType: 'ChartOfAccount',
        entityId: 7,
        action: AuditAction.UPDATED,
        field: 'name',
        previousValue: 'Old Name',
        newValue: 'New Name',
        performedById: USER_ID,
        performedByName: USER_NAME,
      });

      expect(mockRepo.save).toHaveBeenCalledTimes(1);
      const saved: AuditLog = mockRepo.save.mock.calls[0][0];
      expect(saved.entityType).toBe('ChartOfAccount');
      expect(saved.entityId).toBe(7);
      expect(saved.action).toBe(AuditAction.UPDATED);
      expect(saved.field).toBe('name');
      expect(saved.previousValue).toBe('Old Name');
      expect(saved.newValue).toBe('New Name');
      expect(saved.performedById).toBe(USER_ID);
      expect(saved.performedByName).toBe(USER_NAME);
      expect(result.id).toBe(100);
    });

    it('CREATED: sets newValue but leaves previousValue null', async () => {
      await service.record({
        tenantId: TENANT_ID,
        entityType: 'ChartOfAccount',
        entityId: 1,
        action: AuditAction.CREATED,
        newValue: { code: 'E111', name: 'Garage Rent' },
        performedById: USER_ID,
        performedByName: USER_NAME,
      });

      const saved: AuditLog = mockRepo.save.mock.calls[0][0];
      expect(saved.previousValue).toBeNull();
      expect(saved.newValue).toEqual({ code: 'E111', name: 'Garage Rent' });
    });

    it('DELETED: sets previousValue but leaves newValue null', async () => {
      await service.record({
        tenantId: TENANT_ID,
        entityType: 'ChartOfAccount',
        entityId: 1,
        action: AuditAction.DELETED,
        previousValue: { code: 'E111', name: 'Garage Rent' },
        performedById: USER_ID,
        performedByName: USER_NAME,
      });

      const saved: AuditLog = mockRepo.save.mock.calls[0][0];
      expect(saved.newValue).toBeNull();
      expect(saved.previousValue).toEqual({
        code: 'E111',
        name: 'Garage Rent',
      });
    });

    it('stores performedByName as passed without any lookup', async () => {
      const name = 'Specific Display Name';
      await service.record({
        tenantId: TENANT_ID,
        entityType: 'ChartOfAccount',
        entityId: 1,
        action: AuditAction.UPDATED,
        performedById: USER_ID,
        performedByName: name,
      });

      const saved: AuditLog = mockRepo.save.mock.calls[0][0];
      expect(saved.performedByName).toBe(name);
      // No additional repository calls should have been made (no user lookup)
      expect(mockRepo.find).not.toHaveBeenCalled();
    });
  });
});
