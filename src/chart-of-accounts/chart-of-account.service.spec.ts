import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { ChartOfAccountService } from './chart-of-account.service';
import { ChartOfAccount } from './entities/chart-of-account.entity';
import { AuditLogService } from '../audit/audit.service';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { CoaType } from './enums/coa-type.enum';

const TENANT_ID = 1;
const OTHER_TENANT_ID = 2;

function makeAccount(overrides: Partial<ChartOfAccount> = {}): ChartOfAccount {
  return {
    id: 1,
    tenant: { id: TENANT_ID } as any,
    code: 'E111',
    name: 'Garage Rent',
    description: null,
    type: CoaType.EXPENSE,
    parentCode: 'E110',
    isActive: true,
    ...overrides,
  } as ChartOfAccount;
}

describe('ChartOfAccountService', () => {
  let service: ChartOfAccountService;
  let mockRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let mockAuditLog: { record: jest.Mock };
  let mockTenantContext: { requireTenant: jest.Mock };
  let mockConnection: any;

  const mockUser = { id: 99, name: 'Test Admin' };

  beforeEach(async () => {
    mockRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((entity) => Promise.resolve({ id: 1, ...entity })),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    mockAuditLog = {
      record: jest.fn().mockResolvedValue({}),
    };

    mockTenantContext = {
      requireTenant: jest.fn().mockReturnValue(TENANT_ID),
    };

    mockConnection = {
      getRepository: jest.fn().mockReturnValue(mockRepo),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChartOfAccountService,
        { provide: 'CONNECTION', useValue: mockConnection },
        { provide: TenantContext, useValue: mockTenantContext },
        { provide: AuditLogService, useValue: mockAuditLog },
      ],
    }).compile();

    service = module.get<ChartOfAccountService>(ChartOfAccountService);
  });

  describe('create()', () => {
    it('persists the account and calls AuditLogService.record() with action CREATED', async () => {
      mockRepo.findOne.mockResolvedValue(null); // no duplicate

      await service.create(
        {
          code: 'E111',
          name: 'Garage Rent',
          type: CoaType.EXPENSE,
          parentCode: 'E110',
        },
        mockUser,
      );

      expect(mockRepo.save).toHaveBeenCalledTimes(1);
      const saved: ChartOfAccount = mockRepo.save.mock.calls[0][0];
      expect(saved.code).toBe('E111');
      expect(saved.name).toBe('Garage Rent');
      expect(saved.type).toBe(CoaType.EXPENSE);

      expect(mockAuditLog.record).toHaveBeenCalledTimes(1);
      expect(mockAuditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.CREATED }),
      );
    });

    it('throws ConflictException when the (tenantId, code) pair already exists', async () => {
      mockRepo.findOne.mockResolvedValue(makeAccount());

      await expect(
        service.create(
          { code: 'E111', name: 'Garage Rent', type: CoaType.EXPENSE },
          mockUser,
        ),
      ).rejects.toThrow(ConflictException);

      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockAuditLog.record).not.toHaveBeenCalled();
    });
  });

  describe('update()', () => {
    it('calls AuditLogService.record() once per changed field', async () => {
      const existing = makeAccount({
        name: 'Old Name',
        description: 'Old Desc',
      });
      mockRepo.findOne.mockResolvedValue(existing);

      await service.update({ id: 1, name: 'New Name' }, mockUser);

      // Only name changed; description was not passed in dto
      expect(mockAuditLog.record).toHaveBeenCalledTimes(1);
      expect(mockAuditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.UPDATED,
          field: 'name',
          previousValue: 'Old Name',
          newValue: 'New Name',
        }),
      );
    });

    it('does not call AuditLogService.record() for fields that did not change', async () => {
      const existing = makeAccount({ name: 'Same Name', isActive: true });
      mockRepo.findOne.mockResolvedValue(existing);

      // Pass the same name and a different isActive; only isActive changed
      await service.update(
        { id: 1, name: 'Same Name', isActive: false },
        mockUser,
      );

      expect(mockAuditLog.record).toHaveBeenCalledTimes(1);
      const call = mockAuditLog.record.mock.calls[0][0];
      expect(call.field).toBe('isActive');
    });

    it('writes two audit rows when two fields change', async () => {
      const existing = makeAccount({
        name: 'Old Name',
        description: 'Old Desc',
      });
      mockRepo.findOne.mockResolvedValue(existing);

      await service.update(
        { id: 1, name: 'New Name', description: 'New Desc' },
        mockUser,
      );

      expect(mockAuditLog.record).toHaveBeenCalledTimes(2);
      const fields = mockAuditLog.record.mock.calls.map((c) => c[0].field);
      expect(fields).toContain('name');
      expect(fields).toContain('description');
    });
  });

  describe('findByCode()', () => {
    it('returns the account for the correct tenant', async () => {
      const account = makeAccount();
      mockRepo.findOne.mockResolvedValue(account);

      const result = await service.findByCode('E111');

      expect(result).toBe(account);
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { code: 'E111', tenant: { id: TENANT_ID } },
      });
    });

    it('returns null when the code belongs to a different tenant', async () => {
      // Simulate the other tenant's context: requireTenant returns OTHER_TENANT_ID
      mockTenantContext.requireTenant.mockReturnValue(OTHER_TENANT_ID);
      // The repo returns null because there's no account with that code for tenant 2
      mockRepo.findOne.mockResolvedValue(null);

      const result = await service.findByCode('E111');

      expect(result).toBeNull();
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { code: 'E111', tenant: { id: OTHER_TENANT_ID } },
      });
    });
  });

  describe('toggleActive()', () => {
    it('flips isActive from true to false and writes an audit log entry', async () => {
      const account = makeAccount({ isActive: true });
      mockRepo.findOne.mockResolvedValue(account);

      await service.toggleActive(1, mockUser);

      expect(mockRepo.save).toHaveBeenCalled();
      const saved: ChartOfAccount = mockRepo.save.mock.calls[0][0];
      expect(saved.isActive).toBe(false);

      expect(mockAuditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.UPDATED,
          field: 'isActive',
          previousValue: true,
          newValue: false,
        }),
      );
    });

    it('flips isActive from false to true', async () => {
      const account = makeAccount({ isActive: false });
      mockRepo.findOne.mockResolvedValue(account);

      await service.toggleActive(1, mockUser);

      const saved: ChartOfAccount = mockRepo.save.mock.calls[0][0];
      expect(saved.isActive).toBe(true);
    });

    it('throws NotFoundException when the account does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.toggleActive(999, mockUser)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
