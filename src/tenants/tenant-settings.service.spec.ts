import { Test, TestingModule } from '@nestjs/testing';
import { Connection } from 'typeorm';
import { TenantSettingsService } from './tenant-settings.service';
import { TenantContext } from 'src/shared/tenant/tenant-context';
import { TenantSetting } from './entities/tenant-setting.entity';
import { TenantSettingKeys } from './constants/tenant-setting-keys';

describe('TenantSettingsService', () => {
  let service: TenantSettingsService;
  let mockRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    delete: jest.Mock;
  };

  beforeEach(async () => {
    mockRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (row) => row),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn().mockReturnValue(mockRepo),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantSettingsService,
        { provide: 'CONNECTION', useValue: mockConnection },
        {
          provide: TenantContext,
          useValue: { requireTenant: jest.fn().mockReturnValue(1) },
        },
      ],
    }).compile();

    service = module.get(TenantSettingsService);
  });

  describe('get', () => {
    it('returns the value when the setting exists', async () => {
      mockRepo.findOne.mockResolvedValue({ value: '42' } as TenantSetting);
      expect(await service.get('some.key')).toBe('42');
    });

    it('returns null when the setting does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      expect(await service.get('missing.key')).toBeNull();
    });

    it('returns null when the row exists but value is null', async () => {
      mockRepo.findOne.mockResolvedValue({ value: null } as TenantSetting);
      expect(await service.get('null.value')).toBeNull();
    });
  });

  describe('getNumber', () => {
    it('parses a numeric string to a number', async () => {
      mockRepo.findOne.mockResolvedValue({ value: '17' } as TenantSetting);
      expect(await service.getNumber('some.key')).toBe(17);
    });

    it('returns null for a missing setting', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      expect(await service.getNumber('missing')).toBeNull();
    });

    it('returns null for a non-numeric stored value', async () => {
      mockRepo.findOne.mockResolvedValue({
        value: 'not-a-number',
      } as TenantSetting);
      expect(await service.getNumber('bad')).toBeNull();
    });
  });

  describe('upsert', () => {
    it('creates a new row when no existing setting is found', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await service.upsert(
        TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID,
        '42',
      );

      const saved = mockRepo.save.mock.calls[0][0];
      expect(saved.value).toBe('42');
      expect(saved.name).toBe(
        TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID,
      );
      expect(saved.tenantId).toBe(1);
    });

    it('applies default description and module for known keys', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await service.upsert(
        TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID,
        '42',
      );

      const saved = mockRepo.save.mock.calls[0][0];
      expect(saved.module).toBe('finance');
      expect(saved.description).toMatch(/Ministries/);
    });

    it('updates the value on an existing row without overwriting description', async () => {
      const existing = {
        tenantId: 1,
        name: TenantSettingKeys.FINANCE_TITHE_OPERATIONS_GROUP_ID,
        value: '5',
        description: 'custom note',
        module: 'finance',
      } as TenantSetting;
      mockRepo.findOne.mockResolvedValue(existing);

      await service.upsert(
        TenantSettingKeys.FINANCE_TITHE_OPERATIONS_GROUP_ID,
        '99',
      );

      const saved = mockRepo.save.mock.calls[0][0];
      expect(saved.value).toBe('99');
      expect(saved.description).toBe('custom note');
    });
  });

  describe('list', () => {
    it('returns all settings for the tenant when no module filter is given', async () => {
      mockRepo.find.mockResolvedValue([{ name: 'a' }, { name: 'b' }]);
      const result = await service.list();
      const [where] = mockRepo.find.mock.calls[0];
      expect(where.where.module).toBeUndefined();
      expect(result).toHaveLength(2);
    });

    it('filters by module when provided', async () => {
      mockRepo.find.mockResolvedValue([]);
      await service.list('finance');
      const [where] = mockRepo.find.mock.calls[0];
      expect(where.where.module).toBe('finance');
    });
  });

  describe('delete', () => {
    it('deletes the setting by tenant and name', async () => {
      await service.delete('some.key');
      expect(mockRepo.delete).toHaveBeenCalledWith({
        tenantId: 1,
        name: 'some.key',
      });
    });
  });
});
