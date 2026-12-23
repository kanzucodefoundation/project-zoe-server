import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPreviousYearExpenditureToBudgetLineItem1798061526378
  implements MigrationInterface
{
  name = 'AddPreviousYearExpenditureToBudgetLineItem1798061526378';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "budget_line_item" ADD "previousYearExpenditure" numeric(15,2)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "budget_line_item" DROP COLUMN "previousYearExpenditure"',
    );
  }
}
