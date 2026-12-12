import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBudget1796660000004 implements MigrationInterface {
  name = 'AddBudget1796660000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."budget_status_enum" AS ENUM(
        'DRAFT', 'SUBMITTED', 'APPROVED', 'ACTIVE', 'CLOSED'
      )
    `);
    await queryRunner.query(`
      CREATE TYPE "public"."budget_line_item_unit_type_enum" AS ENUM(
        'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL', 'ONE_OFF'
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "budget" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "groupId" integer NOT NULL,
        "fiscalYear" integer NOT NULL,
        "fiscalYearStartMonth" integer NOT NULL DEFAULT 1,
        "currency" character varying(10) NOT NULL DEFAULT 'UGX',
        "status" "public"."budget_status_enum" NOT NULL DEFAULT 'DRAFT',
        CONSTRAINT "PK_budget" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_budget_tenant_group_year" ON "budget" ("tenantId", "groupId", "fiscalYear")',
    );
    await queryRunner.query(
      'ALTER TABLE "budget" ADD CONSTRAINT "FK_budget_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );

    await queryRunner.query(`
      CREATE TABLE "budget_line_item" (
        "id" SERIAL NOT NULL,
        "budgetId" integer NOT NULL,
        "accountCode" character varying(20) NOT NULL,
        "description" character varying(500) NOT NULL,
        "unitType" "public"."budget_line_item_unit_type_enum" NOT NULL,
        "quantity" numeric(15,2),
        "unitCost" numeric(15,2),
        "budgetedAmount" numeric(15,2) NOT NULL,
        "assumptions" character varying(1000),
        "expectedMonth" integer,
        "sortOrder" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_budget_line_item" PRIMARY KEY ("id"),
        CONSTRAINT "chk_expected_month" CHECK (
          ("unitType" = 'ONE_OFF' AND "expectedMonth" IS NOT NULL)
          OR
          ("unitType" != 'ONE_OFF' AND "expectedMonth" IS NULL)
        )
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_budget_line_item_budget_sort" ON "budget_line_item" ("budgetId", "sortOrder")',
    );
    await queryRunner.query(
      'ALTER TABLE "budget_line_item" ADD CONSTRAINT "FK_budget_line_item_budgetId" FOREIGN KEY ("budgetId") REFERENCES "budget"("id") ON DELETE CASCADE',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "budget_line_item" DROP CONSTRAINT "FK_budget_line_item_budgetId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_budget_line_item_budget_sort"',
    );
    await queryRunner.query('DROP TABLE "budget_line_item"');

    await queryRunner.query(
      'ALTER TABLE "budget" DROP CONSTRAINT "FK_budget_tenantId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_budget_tenant_group_year"',
    );
    await queryRunner.query('DROP TABLE "budget"');

    await queryRunner.query(
      'DROP TYPE "public"."budget_line_item_unit_type_enum"',
    );
    await queryRunner.query('DROP TYPE "public"."budget_status_enum"');
  }
}
