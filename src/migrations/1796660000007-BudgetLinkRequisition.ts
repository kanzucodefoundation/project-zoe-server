import { MigrationInterface, QueryRunner } from 'typeorm';

export class BudgetLinkRequisition1796660000007 implements MigrationInterface {
  name = 'BudgetLinkRequisition1796660000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Remove ACTIVE from budget_status_enum (dev synchronize may have already done this)
    const hasActive = await queryRunner.query(`
      SELECT 1 FROM pg_enum
      WHERE enumtypid = 'budget_status_enum'::regtype AND enumlabel = 'ACTIVE'
    `);
    if (hasActive.length > 0) {
      await queryRunner.query(
        'UPDATE "budget" SET "status" = \'APPROVED\' WHERE "status" = \'ACTIVE\'',
      );
      await queryRunner.query(
        'ALTER TYPE "public"."budget_status_enum" RENAME TO "budget_status_enum_old"',
      );
      await queryRunner.query(
        "CREATE TYPE \"public\".\"budget_status_enum\" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'CLOSED')",
      );
      await queryRunner.query(
        'ALTER TABLE "budget" ALTER COLUMN "status" DROP DEFAULT',
      );
      await queryRunner.query(
        'ALTER TABLE "budget" ALTER COLUMN "status" TYPE "public"."budget_status_enum" USING "status"::text::"public"."budget_status_enum"',
      );
      await queryRunner.query(
        'ALTER TABLE "budget" ALTER COLUMN "status" SET DEFAULT \'DRAFT\'',
      );
      await queryRunner.query(
        'DROP TYPE "public"."budget_status_enum_old" CASCADE',
      );
    }

    // 2. Partial unique index: one APPROVED budget per location per fiscal year
    const hasIndex = await queryRunner.query(`
      SELECT 1 FROM pg_indexes
      WHERE indexname = 'IDX_budget_one_approved_per_location_year'
    `);
    if (hasIndex.length === 0) {
      await queryRunner.query(`
        CREATE UNIQUE INDEX "IDX_budget_one_approved_per_location_year"
        ON "budget" ("tenantId", "groupId", "fiscalYear")
        WHERE status = 'APPROVED'
      `);
    }

    // 3. Link requisitions to their budget
    const hasColumn = await queryRunner.query(`
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'fund_requisition' AND column_name = 'budgetId'
    `);
    if (hasColumn.length === 0) {
      await queryRunner.query(
        'ALTER TABLE "fund_requisition" ADD COLUMN "budgetId" integer',
      );
      await queryRunner.query(`
        ALTER TABLE "fund_requisition"
        ADD CONSTRAINT "FK_fund_requisition_budget"
        FOREIGN KEY ("budgetId") REFERENCES "budget"("id")
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "fund_requisition" DROP CONSTRAINT "FK_fund_requisition_budget"',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_requisition" DROP COLUMN "budgetId"',
    );

    await queryRunner.query(
      'DROP INDEX "public"."IDX_budget_one_approved_per_location_year"',
    );

    await queryRunner.query(
      'ALTER TYPE "public"."budget_status_enum" RENAME TO "budget_status_enum_old"',
    );
    await queryRunner.query(
      "CREATE TYPE \"public\".\"budget_status_enum\" AS ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'CLOSED')",
    );
    await queryRunner.query(
      'ALTER TABLE "budget" ALTER COLUMN "status" DROP DEFAULT',
    );
    await queryRunner.query(
      'ALTER TABLE "budget" ALTER COLUMN "status" TYPE "public"."budget_status_enum" USING "status"::text::"public"."budget_status_enum"',
    );
    await queryRunner.query(
      'ALTER TABLE "budget" ALTER COLUMN "status" SET DEFAULT \'DRAFT\'',
    );
    await queryRunner.query(
      'DROP TYPE "public"."budget_status_enum_old" CASCADE',
    );
  }
}
