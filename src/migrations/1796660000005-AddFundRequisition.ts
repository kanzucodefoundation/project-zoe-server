import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFundRequisition1796660000005 implements MigrationInterface {
  name = 'AddFundRequisition1796660000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."fund_requisition_status_enum" AS ENUM(
        'DRAFT', 'SUBMITTED', 'APPROVED', 'DISBURSED', 'CLOSED'
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "fund_requisition" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "groupId" integer NOT NULL,
        "fiscalYear" integer NOT NULL,
        "requisitionNumber" character varying(20) NOT NULL,
        "requisitionDate" date NOT NULL,
        "periodStart" date,
        "periodEnd" date,
        "status" "public"."fund_requisition_status_enum" NOT NULL DEFAULT 'DRAFT',
        "totalRequested" numeric(15,2) NOT NULL DEFAULT 0,
        "surplusFromPrevious" numeric(15,2) NOT NULL DEFAULT 0,
        "amountDue" numeric(15,2) NOT NULL DEFAULT 0,
        "disbursedFromAccountId" integer,
        "currency" character varying(10) NOT NULL DEFAULT 'UGX',
        CONSTRAINT "PK_fund_requisition" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_fund_req_tenant_group_year_num" ON "fund_requisition" ("tenantId", "groupId", "fiscalYear", "requisitionNumber")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_fund_req_tenant_group" ON "fund_requisition" ("tenantId", "groupId")',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_requisition" ADD CONSTRAINT "FK_fund_req_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );

    await queryRunner.query(`
      CREATE TABLE "requisition_line_item" (
        "id" SERIAL NOT NULL,
        "requisitionId" integer NOT NULL,
        "accountCode" character varying(20) NOT NULL,
        "description" character varying(500) NOT NULL,
        "requestedAmount" numeric(15,2) NOT NULL,
        "approvedAmount" numeric(15,2),
        "sortOrder" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_requisition_line_item" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(
      'CREATE INDEX "IDX_req_line_item_req_sort" ON "requisition_line_item" ("requisitionId", "sortOrder")',
    );
    await queryRunner.query(
      'ALTER TABLE "requisition_line_item" ADD CONSTRAINT "FK_req_line_item_requisitionId" FOREIGN KEY ("requisitionId") REFERENCES "fund_requisition"("id") ON DELETE CASCADE',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "requisition_line_item" DROP CONSTRAINT "FK_req_line_item_requisitionId"',
    );
    await queryRunner.query('DROP INDEX "public"."IDX_req_line_item_req_sort"');
    await queryRunner.query('DROP TABLE "requisition_line_item"');

    await queryRunner.query(
      'ALTER TABLE "fund_requisition" DROP CONSTRAINT "FK_fund_req_tenantId"',
    );
    await queryRunner.query('DROP INDEX "public"."IDX_fund_req_tenant_group"');
    await queryRunner.query(
      'DROP INDEX "public"."IDX_fund_req_tenant_group_year_num"',
    );
    await queryRunner.query('DROP TABLE "fund_requisition"');

    await queryRunner.query(
      'DROP TYPE "public"."fund_requisition_status_enum"',
    );
  }
}
