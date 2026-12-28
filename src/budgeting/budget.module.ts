import { Module } from '@nestjs/common';
import { BudgetService } from './budget.service';
import { BudgetController } from './budget.controller';
import { AuditModule } from '../audit/audit.module';
import { MakerCheckerModule } from '../maker-checker/maker-checker.module';
import { GroupsModule } from '../groups/groups.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { WorshipHarvestBudgetPlugin } from '../finance/plugins/worship-harvest-budget.plugin';
import { FundRequisitionService } from './fund-requisition.service';
import { FundRequisitionController } from './fund-requisition.controller';
import { FundAccountabilityService } from './fund-accountability.service';
import { FundAccountabilityController } from './fund-accountability.controller';
import { FinanceOverviewService } from './finance-overview.service';
import { FinanceOverviewController } from './finance-overview.controller';

@Module({
  imports: [AuditModule, MakerCheckerModule, GroupsModule, AuthorizationModule],
  controllers: [
    BudgetController,
    FundRequisitionController,
    FundAccountabilityController,
    FinanceOverviewController,
  ],
  providers: [
    BudgetService,
    WorshipHarvestBudgetPlugin,
    FundRequisitionService,
    FundAccountabilityService,
    FinanceOverviewService,
  ],
  exports: [
    BudgetService,
    FundRequisitionService,
    FundAccountabilityService,
    FinanceOverviewService,
  ],
})
export class BudgetModule {
  constructor(
    private readonly budgetService: BudgetService,
    private readonly worshipHarvestPlugin: WorshipHarvestBudgetPlugin,
  ) {
    this.budgetService.registerPlugin(this.worshipHarvestPlugin);
  }
}
