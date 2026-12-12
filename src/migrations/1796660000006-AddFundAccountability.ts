import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFundAccountability1796660000006 implements MigrationInterface {
  name = 'AddFundAccountability1796660000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."fund_accountability_status_enum" AS ENUM(
        'DRAFT', 'SUBMITTED', 'APPROVED'
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "fund_accountability" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "requisitionId" integer NOT NULL,
        "groupId" integer NOT NULL,
        "amountReceived" numeric(15,2) NOT NULL DEFAULT 0,
        "additionalFundsReceived" numeric(15,2) NOT NULL DEFAULT 0,
        "closingBalance" numeric(15,2) NOT NULL DEFAULT 0,
        "status" "public"."fund_accountability_status_enum" NOT NULL DEFAULT 'DRAFT',
        CONSTRAINT "PK_fund_accountability" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_fund_accountability_tenant_req" ON "fund_accountability" ("tenantId", "requisitionId")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_fund_accountability_tenant_group" ON "fund_accountability" ("tenantId", "groupId")',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_accountability" ADD CONSTRAINT "FK_fund_accountability_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_accountability" ADD CONSTRAINT "FK_fund_accountability_requisitionId" FOREIGN KEY ("requisitionId") REFERENCES "fund_requisition"("id")',
    );

    await queryRunner.query(`
      CREATE TABLE "accountability_line_item" (
        "id" SERIAL NOT NULL,
        "accountabilityId" integer NOT NULL,
        "requisitionLineItemId" integer,
        "accountCode" character varying(20) NOT NULL,
        "description" character varying(500) NOT NULL,
        "amountBudgeted" numeric(15,2) NOT NULL DEFAULT 0,
        "amountExpended" numeric(15,2) NOT NULL DEFAULT 0,
        "variance" numeric(15,2) NOT NULL DEFAULT 0,
        "sortOrder" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_accountability_line_item" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(
      'CREATE INDEX "IDX_acc_line_item_acc_sort" ON "accountability_line_item" ("accountabilityId", "sortOrder")',
    );
    await queryRunner.query(
      'ALTER TABLE "accountability_line_item" ADD CONSTRAINT "FK_acc_line_item_accountabilityId" FOREIGN KEY ("accountabilityId") REFERENCES "fund_accountability"("id") ON DELETE CASCADE',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "accountability_line_item" DROP CONSTRAINT "FK_acc_line_item_accountabilityId"',
    );
    await queryRunner.query('DROP INDEX "public"."IDX_acc_line_item_acc_sort"');
    await queryRunner.query('DROP TABLE "accountability_line_item"');

    await queryRunner.query(
      'ALTER TABLE "fund_accountability" DROP CONSTRAINT "FK_fund_accountability_requisitionId"',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_accountability" DROP CONSTRAINT "FK_fund_accountability_tenantId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_fund_accountability_tenant_group"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_fund_accountability_tenant_req"',
    );
    await queryRunner.query('DROP TABLE "fund_accountability"');

    await queryRunner.query(
      'DROP TYPE "public"."fund_accountability_status_enum"',
    );
  }
}
