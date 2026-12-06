import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WorshipHarvestReconciliationPlugin } from './worship-harvest-reconciliation.plugin';
import { TenantSettingsService } from '../../tenants/tenant-settings.service';
import { TransactionCategory } from '../enums/transaction-category.enum';
import { TenantSettingKeys } from '../../tenants/constants/tenant-setting-keys';

const makeMatch = (groupId: number | undefined) =>
  ({ group: groupId != null ? { id: groupId } : undefined }) as any;

describe('WorshipHarvestReconciliationPlugin', () => {
  let plugin: WorshipHarvestReconciliationPlugin;
  let mockSettings: { getNumber: jest.Mock };

  beforeEach(async () => {
    mockSettings = { getNumber: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        WorshipHarvestReconciliationPlugin,
        { provide: TenantSettingsService, useValue: mockSettings },
      ],
    }).compile();

    plugin = module.get(WorshipHarvestReconciliationPlugin);
  });

  const configuredBuckets = () => {
    mockSettings.getNumber.mockImplementation((key: string) => {
      const map: Record<string, number> = {
        [TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID]: 10,
        [TenantSettingKeys.FINANCE_TITHE_OPERATIONS_GROUP_ID]: 20,
        [TenantSettingKeys.FINANCE_TITHE_WELFARE_GROUP_ID]: 30,
      };
      return Promise.resolve(map[key] ?? null);
    });
  };

  describe('tithe distribution', () => {
    it('returns the four tithe buckets when all settings are configured', async () => {
      configuredBuckets();

      const rules = await plugin.calculateDistributions(
        makeMatch(99),
        TransactionCategory.TITHE,
        10000,
      );

      expect(rules).toHaveLength(4);
      expect(rules.map((r) => r.percentage)).toEqual([10, 30, 30, 30]);
      expect(rules.map((r) => r.targetId)).toEqual([10, 20, 30, 99]);
    });

    it('throws when Ministries group is not configured', async () => {
      mockSettings.getNumber.mockImplementation((key: string) =>
        Promise.resolve(
          key === TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID
            ? null
            : 42,
        ),
      );

      await expect(
        plugin.calculateDistributions(
          makeMatch(1),
          TransactionCategory.TITHE,
          1000,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('names all missing buckets in the error message', async () => {
      mockSettings.getNumber.mockResolvedValue(null);

      await expect(
        plugin.calculateDistributions(
          makeMatch(1),
          TransactionCategory.TITHE,
          1000,
        ),
      ).rejects.toThrow(/Ministries.*Operations.*Welfare/);
    });

    it('mentions Finance Settings in the error so the user knows where to fix it', async () => {
      mockSettings.getNumber.mockResolvedValue(null);

      await expect(
        plugin.calculateDistributions(
          makeMatch(1),
          TransactionCategory.TITHE,
          1000,
        ),
      ).rejects.toThrow(/Finance Settings/);
    });
  });

  describe('non-tithe categories', () => {
    it('routes offering 100% to the location group without reading settings', async () => {
      const rules = await plugin.calculateDistributions(
        makeMatch(55),
        TransactionCategory.OFFERING,
        5000,
      );

      expect(mockSettings.getNumber).not.toHaveBeenCalled();
      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatchObject({ targetId: 55, percentage: 100 });
    });

    it('routes donation 100% to the location group', async () => {
      const rules = await plugin.calculateDistributions(
        makeMatch(55),
        TransactionCategory.DONATION,
        5000,
      );
      expect(rules[0]).toMatchObject({ targetId: 55, percentage: 100 });
    });

    it('routes arise-and-build 100% to the location group', async () => {
      const rules = await plugin.calculateDistributions(
        makeMatch(55),
        TransactionCategory.ARISE_BUILD,
        5000,
      );
      expect(rules[0]).toMatchObject({ targetId: 55, percentage: 100 });
    });
  });
});
