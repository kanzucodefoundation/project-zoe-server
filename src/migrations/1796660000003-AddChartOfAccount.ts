import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddChartOfAccount1796660000003 implements MigrationInterface {
  name = 'AddChartOfAccount1796660000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."chart_of_account_type_enum" AS ENUM('ASSET', 'INCOME', 'EXPENSE', 'LIABILITY')
    `);
    await queryRunner.query(`
      CREATE TABLE "chart_of_account" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "code" character varying(20) NOT NULL,
        "name" character varying(200) NOT NULL,
        "description" character varying(500),
        "type" "public"."chart_of_account_type_enum" NOT NULL,
        "parentCode" character varying(20),
        "isActive" boolean NOT NULL DEFAULT true,
        CONSTRAINT "PK_chart_of_account" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_chart_of_account_tenant_code" ON "chart_of_account" ("tenantId", "code")',
    );
    await queryRunner.query(
      'ALTER TABLE "chart_of_account" ADD CONSTRAINT "FK_chart_of_account_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "chart_of_account" DROP CONSTRAINT "FK_chart_of_account_tenantId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_chart_of_account_tenant_code"',
    );
    await queryRunner.query('DROP TABLE "chart_of_account"');
    await queryRunner.query('DROP TYPE "public"."chart_of_account_type_enum"');
  }
}
