import { Budget } from '../../budgeting/entities/budget.entity';
import { BudgetLineItem } from '../../budgeting/entities/budget-line-item.entity';

export interface AllocationBucket {
  label: string;
  amount: number;
  percentage: number;
}

export interface BudgetAllocationSummary {
  operationalIncome: number;
  buckets: AllocationBucket[];
}

export interface IBudgetPlugin {
  pluginId: string;
  computeAllocationSummary(
    budget: Budget,
    lineItems: BudgetLineItem[],
  ): BudgetAllocationSummary;
}
