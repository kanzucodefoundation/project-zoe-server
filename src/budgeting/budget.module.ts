import { Module } from '@nestjs/common';
import { BudgetService } from './budget.service';
import { BudgetController } from './budget.controller';
import { AuditModule } from '../audit/audit.module';
import { MakerCheckerModule } from '../maker-checker/maker-checker.module';
import { WorshipHarvestBudgetPlugin } from '../finance/plugins/worship-harvest-budget.plugin';
import { FundRequisitionService } from './fund-requisition.service';
import { FundRequisitionController } from './fund-requisition.controller';
import { FundAccountabilityService } from './fund-accountability.service';
import { FundAccountabilityController } from './fund-accountability.controller';

@Module({
  imports: [AuditModule, MakerCheckerModule],
  controllers: [
    BudgetController,
    FundRequisitionController,
    FundAccountabilityController,
  ],
  providers: [
    BudgetService,
    WorshipHarvestBudgetPlugin,
    FundRequisitionService,
    FundAccountabilityService,
  ],
  exports: [BudgetService, FundRequisitionService, FundAccountabilityService],
})
export class BudgetModule {
  constructor(
    private readonly budgetService: BudgetService,
    private readonly worshipHarvestPlugin: WorshipHarvestBudgetPlugin,
  ) {
    this.budgetService.registerPlugin(this.worshipHarvestPlugin);
  }
}
