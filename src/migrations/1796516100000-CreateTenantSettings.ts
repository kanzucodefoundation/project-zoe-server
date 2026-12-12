import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTenantSettings1796516100000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "tenant_setting" (
        "id"          SERIAL PRIMARY KEY,
        "tenantId"    integer NOT NULL,
        "name"        varchar(100) NOT NULL,
        "value"       text,
        "description" text,
        "module"      varchar(50),
        "createdAt"   TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "FK_tenant_setting_tenant"
          FOREIGN KEY ("tenantId") REFERENCES "tenant" ("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_tenant_setting_tenant_name"
      ON "tenant_setting" ("tenantId", "name")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "tenant_setting"');
  }
}
