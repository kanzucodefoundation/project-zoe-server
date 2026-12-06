import { Injectable, BadRequestException } from '@nestjs/common';
import {
  IReconciliationPlugin,
  DistributionRule,
} from '../interfaces/reconciliation-plugin.interface';
import { TransactionCategory } from '../enums/transaction-category.enum';
import ReconciliationMatch from '../entities/reconciliation-match.entity';
import { TenantSettingsService } from '../../tenants/tenant-settings.service';
import { TenantSettingKeys } from '../../tenants/constants/tenant-setting-keys';

/**
 * Worship Harvest specific reconciliation plugin
 * Implements custom distribution rules for tithes, offerings, etc.
 *
 * Tithe Distribution:
 * - 10% to Ministries
 * - 30% to Operations
 * - 30% to Welfare
 * - 30% to Location
 *
 * The three central bucket group IDs are tenant settings, configured in the
 * Finance Settings UI. If any are missing, tithe distribution throws a
 * BadRequestException that surfaces in the preflight check before any batch
 * can be executed.
 */
@Injectable()
export class WorshipHarvestReconciliationPlugin
  implements IReconciliationPlugin
{
  pluginId = 'worship-harvest';
  pluginName = 'Worship Harvest Distribution';

  constructor(private readonly settingsService: TenantSettingsService) {}

  async calculateDistributions(
    match: ReconciliationMatch,
    category: TransactionCategory,
    amount: number,
  ): Promise<DistributionRule[]> {
    const locationGroupId = match.group?.id || 0;

    switch (category) {
      case TransactionCategory.TITHE:
        return this.calculateTitheDistribution(locationGroupId);

      case TransactionCategory.OFFERING:
        return this.calculateOfferingDistribution(locationGroupId);

      case TransactionCategory.DONATION:
        return this.calculateDonationDistribution(locationGroupId);

      case TransactionCategory.ARISE_BUILD:
        return this.calculateAriseBuildDistribution(locationGroupId);

      default:
        return [
          {
            targetType: 'group',
            targetId: locationGroupId,
            percentage: 100,
            description: 'Unspecified - Full amount to location',
          },
        ];
    }
  }

  private async calculateTitheDistribution(
    locationGroupId: number,
  ): Promise<DistributionRule[]> {
    const [ministries, operations, welfare] = await Promise.all([
      this.settingsService.getNumber(
        TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID,
      ),
      this.settingsService.getNumber(
        TenantSettingKeys.FINANCE_TITHE_OPERATIONS_GROUP_ID,
      ),
      this.settingsService.getNumber(
        TenantSettingKeys.FINANCE_TITHE_WELFARE_GROUP_ID,
      ),
    ]);

    const missing = [
      !ministries && 'Ministries',
      !operations && 'Operations',
      !welfare && 'Welfare',
    ].filter(Boolean);

    if (missing.length > 0) {
      throw new BadRequestException(
        'Tithe distribution cannot proceed: the following group allocations are not configured: ' +
          `${missing.join(
            ', ',
          )}. Configure them in Finance Settings before running a distribution batch.`,
      );
    }

    return [
      {
        targetType: 'group',
        targetId: ministries,
        percentage: 10,
        description: 'Tithe - Ministries allocation (10%)',
      },
      {
        targetType: 'group',
        targetId: operations,
        percentage: 30,
        description: 'Tithe - Operations allocation (30%)',
      },
      {
        targetType: 'group',
        targetId: welfare,
        percentage: 30,
        description: 'Tithe - Welfare allocation (30%)',
      },
      {
        targetType: 'group',
        targetId: locationGroupId,
        percentage: 30,
        description: 'Tithe - Location allocation (30%)',
      },
    ];
  }

  private calculateOfferingDistribution(
    locationGroupId: number,
  ): DistributionRule[] {
    return [
      {
        targetType: 'group',
        targetId: locationGroupId,
        percentage: 100,
        description: 'Offering - Full amount to location',
      },
    ];
  }

  private calculateDonationDistribution(
    locationGroupId: number,
  ): DistributionRule[] {
    return [
      {
        targetType: 'group',
        targetId: locationGroupId,
        percentage: 100,
        description: 'Donation - Full amount to designated group',
      },
    ];
  }

  private calculateAriseBuildDistribution(
    locationGroupId: number,
  ): DistributionRule[] {
    return [
      {
        targetType: 'group',
        targetId: locationGroupId,
        percentage: 100,
        description: 'Arise & Build - Full amount to building fund',
      },
    ];
  }
}
