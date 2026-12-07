import { Module } from '@nestjs/common';
import { BudgetService } from './budget.service';
import { BudgetController } from './budget.controller';
import { AuditModule } from '../audit/audit.module';
import { MakerCheckerModule } from '../maker-checker/maker-checker.module';
import { WorshipHarvestBudgetPlugin } from '../finance/plugins/worship-harvest-budget.plugin';

@Module({
  imports: [AuditModule, MakerCheckerModule],
  controllers: [BudgetController],
  providers: [BudgetService, WorshipHarvestBudgetPlugin],
  exports: [BudgetService],
})
export class BudgetModule {
  constructor(
    private readonly budgetService: BudgetService,
    private readonly worshipHarvestPlugin: WorshipHarvestBudgetPlugin,
  ) {
    this.budgetService.registerPlugin(this.worshipHarvestPlugin);
  }
}
