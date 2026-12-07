import { WorshipHarvestBudgetPlugin } from './worship-harvest-budget.plugin';
import { Budget } from '../../budgeting/entities/budget.entity';
import { BudgetLineItem } from '../../budgeting/entities/budget-line-item.entity';
import { BudgetLineItemUnitType } from '../../budgeting/enums/budget.enum';

function makeLineItem(
  accountCode: string,
  budgetedAmount: number,
): BudgetLineItem {
  const li = new BudgetLineItem();
  li.accountCode = accountCode;
  li.budgetedAmount = budgetedAmount;
  li.description = accountCode;
  li.unitType = BudgetLineItemUnitType.ANNUAL;
  return li;
}

describe('WorshipHarvestBudgetPlugin', () => {
  let plugin: WorshipHarvestBudgetPlugin;
  const budget = new Budget();

  beforeEach(() => {
    plugin = new WorshipHarvestBudgetPlugin();
  });

  describe('computeAllocationSummary()', () => {
    it('computes operationalIncome as 30% of tithe/offertory + 90% of donations', () => {
      const lineItems = [
        makeLineItem('Y100', 1_000_000), // tithe
        makeLineItem('Y200', 500_000), // offertory
        makeLineItem('Y600', 200_000), // donation
      ];

      // tithesOffertory = 1_000_000 + 500_000 = 1_500_000
      // donations = 200_000
      // operationalIncome = 1_500_000 * 0.3 + 200_000 * 0.9 = 450_000 + 180_000 = 630_000

      const summary = plugin.computeAllocationSummary(budget, lineItems);

      expect(summary.operationalIncome).toBeCloseTo(630_000, 2);
    });

    it('bucket percentages sum to 100% of operationalIncome', () => {
      const lineItems = [
        makeLineItem('Y100', 1_000_000),
        makeLineItem('Y300', 800_000),
        makeLineItem('Y600', 400_000),
      ];

      const summary = plugin.computeAllocationSummary(budget, lineItems);

      const totalBuckets = summary.buckets.reduce(
        (sum, b) => sum + b.amount,
        0,
      );
      expect(totalBuckets).toBeCloseTo(summary.operationalIncome, 2);

      const totalPercentage = summary.buckets.reduce(
        (sum, b) => sum + b.percentage,
        0,
      );
      expect(totalPercentage).toBe(100);
    });

    it('with zero income, all buckets return 0 without throwing', () => {
      const summary = plugin.computeAllocationSummary(budget, []);

      expect(summary.operationalIncome).toBe(0);
      expect(summary.buckets.every((b) => b.amount === 0)).toBe(true);
    });

    it('accounts for all WHM tithe/offertory codes (Y100-Y900 excluding Y600)', () => {
      const titheCodes = ['Y100', 'Y200', 'Y300', 'Y500', 'Y700', 'Y900'];
      const lineItems = titheCodes.map((code) => makeLineItem(code, 100_000));

      // total tithe = 600_000; operationalIncome = 600_000 * 0.3 = 180_000
      const summary = plugin.computeAllocationSummary(budget, lineItems);

      expect(summary.operationalIncome).toBeCloseTo(180_000, 2);
    });

    it('Y600 is counted as donations (90%), not tithes (30%)', () => {
      const withY600 = plugin.computeAllocationSummary(budget, [
        makeLineItem('Y600', 100_000),
      ]);
      const withY100 = plugin.computeAllocationSummary(budget, [
        makeLineItem('Y100', 100_000),
      ]);

      // Y600 at 90%: 90_000
      expect(withY600.operationalIncome).toBeCloseTo(90_000, 2);
      // Y100 at 30%: 30_000
      expect(withY100.operationalIncome).toBeCloseTo(30_000, 2);
    });

    it('non-income account codes are ignored', () => {
      const lineItems = [
        makeLineItem('E111', 2_000_000), // expense code — should be ignored
        makeLineItem('Y100', 1_000_000),
      ];

      const summary = plugin.computeAllocationSummary(budget, lineItems);

      // Only Y100 contributes: 1_000_000 * 0.3 = 300_000
      expect(summary.operationalIncome).toBeCloseTo(300_000, 2);
    });
  });
});
