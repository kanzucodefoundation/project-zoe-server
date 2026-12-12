import { Injectable } from '@nestjs/common';
import {
  AllocationBucket,
  BudgetAllocationSummary,
  IBudgetPlugin,
} from '../interfaces/budget-plugin.interface';
import { Budget } from '../../budgeting/entities/budget.entity';
import { BudgetLineItem } from '../../budgeting/entities/budget-line-item.entity';

// WHM income account codes
const TITHE_AND_OFFERTORY_CODES = new Set([
  'Y100',
  'Y200',
  'Y300',
  'Y500',
  'Y700',
  'Y900',
]);
const DONATION_CODES = new Set(['Y600']);

@Injectable()
export class WorshipHarvestBudgetPlugin implements IBudgetPlugin {
  pluginId = 'worship-harvest';

  computeAllocationSummary(
    _budget: Budget,
    lineItems: BudgetLineItem[],
  ): BudgetAllocationSummary {
    let tithesOffertoryOther = 0;
    let donations = 0;

    for (const item of lineItems) {
      const amount = Number(item.budgetedAmount) || 0;
      if (TITHE_AND_OFFERTORY_CODES.has(item.accountCode)) {
        tithesOffertoryOther += amount;
      } else if (DONATION_CODES.has(item.accountCode)) {
        donations += amount;
      }
    }

    // Operational Income = 30% × (Tithes + Offertory + Other) + 90% × Donations
    const operationalIncome = tithesOffertoryOther * 0.3 + donations * 0.9;

    const buckets: AllocationBucket[] = [
      { label: 'HR', amount: operationalIncome * 0.3, percentage: 30 },
      {
        label: 'Savings for Investment',
        amount: operationalIncome * 0.2,
        percentage: 20,
      },
      {
        label: 'Support to Other Ministries',
        amount: operationalIncome * 0.1,
        percentage: 10,
      },
      {
        label: 'Central Pool',
        amount: operationalIncome * 0.1,
        percentage: 10,
      },
      {
        label: 'Operational Costs',
        amount: operationalIncome * 0.3,
        percentage: 30,
      },
    ];

    return { operationalIncome, buckets };
  }
}
