import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAuditLog1796660000001 implements MigrationInterface {
  name = 'AddAuditLog1796660000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."audit_log_action_enum" AS ENUM('CREATED', 'UPDATED', 'DELETED')
    `);
    await queryRunner.query(`
      CREATE TABLE "audit_log" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "entityType" character varying(100) NOT NULL,
        "entityId" integer NOT NULL,
        "action" "public"."audit_log_action_enum" NOT NULL,
        "field" character varying(100),
        "previousValue" jsonb,
        "newValue" jsonb,
        "performedById" integer NOT NULL,
        "performedByName" character varying(200) NOT NULL,
        "performedAt" TIMESTAMP NOT NULL DEFAULT now(),
        "metadata" jsonb,
        CONSTRAINT "PK_audit_log" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_audit_log_tenant_entity" ON "audit_log" ("tenantId", "entityType", "entityId")',
    );
    await queryRunner.query(
      'ALTER TABLE "audit_log" ADD CONSTRAINT "FK_audit_log_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "audit_log" DROP CONSTRAINT "FK_audit_log_tenantId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_audit_log_tenant_entity"',
    );
    await queryRunner.query('DROP TABLE "audit_log"');
    await queryRunner.query('DROP TYPE "public"."audit_log_action_enum"');
  }
}
