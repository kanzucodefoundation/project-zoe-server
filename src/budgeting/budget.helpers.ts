import { Budget } from './entities/budget.entity';
import { BudgetLineItem } from './entities/budget-line-item.entity';
import { FundRequisition } from './entities/fund-requisition.entity';
import { RequisitionLineItem } from './entities/requisition-line-item.entity';
import { FundAccountability } from './entities/fund-accountability.entity';
import { AccountabilityLineItem } from './entities/accountability-line-item.entity';

export const budgetEntities = [
  Budget,
  BudgetLineItem,
  FundRequisition,
  RequisitionLineItem,
  FundAccountability,
  AccountabilityLineItem,
];
