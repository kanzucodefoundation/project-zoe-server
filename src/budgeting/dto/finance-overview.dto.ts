import { MakerCheckerEntityType } from '../../maker-checker/enums/maker-checker.enum';
import { FundRequisition } from '../entities/fund-requisition.entity';

export interface GroupOverviewRow {
  groupId: number;
  groupName: string;
  budget: number;
  disbursed: number;
  accounted: number;
  variance: number;
  openAdvances: number;
  oldestOpenAdvanceDays: number | null;
  pendingMyAction: number;
}

export type GroupOverviewTotals = Omit<
  GroupOverviewRow,
  'groupId' | 'groupName'
>;

export interface GroupOverviewResult {
  groupId: number;
  groupName: string;
  isLeaf: boolean;
  rows: GroupOverviewRow[];
  leafRequisitions?: FundRequisition[];
  totals: GroupOverviewTotals;
}

export interface PendingActionItem {
  entityType: MakerCheckerEntityType;
  entityId: number;
  entityRef: string;
  groupId: number;
  groupName: string;
  currentStatus: string;
  daysWaiting: number;
}

export interface PendingMyActionResult {
  budgets: PendingActionItem[];
  requisitions: PendingActionItem[];
  accountabilities: PendingActionItem[];
  total: number;
}
