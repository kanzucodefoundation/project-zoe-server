export const TenantSettingKeys = {
  FINANCE_TITHE_MINISTRIES_GROUP_ID: 'finance.tithe.ministries_group_id',
  FINANCE_TITHE_OPERATIONS_GROUP_ID: 'finance.tithe.operations_group_id',
  FINANCE_TITHE_WELFARE_GROUP_ID: 'finance.tithe.welfare_group_id',
} as const;

export type TenantSettingKey =
  (typeof TenantSettingKeys)[keyof typeof TenantSettingKeys];

// Default metadata for known settings — applied when creating a row for the
// first time, so the description and module are always populated without the
// caller having to supply them.
export const SETTING_DEFAULTS: Record<
  string,
  { description: string; module: string }
> = {
  [TenantSettingKeys.FINANCE_TITHE_MINISTRIES_GROUP_ID]: {
    description: 'Group that receives the 10% Ministries tithe allocation',
    module: 'finance',
  },
  [TenantSettingKeys.FINANCE_TITHE_OPERATIONS_GROUP_ID]: {
    description: 'Group that receives the 30% Operations tithe allocation',
    module: 'finance',
  },
  [TenantSettingKeys.FINANCE_TITHE_WELFARE_GROUP_ID]: {
    description: 'Group that receives the 30% Welfare tithe allocation',
    module: 'finance',
  },
};
