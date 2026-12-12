import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMakerChecker1796660000002 implements MigrationInterface {
  name = 'AddMakerChecker1796660000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."maker_checker_entity_type_enum" AS ENUM('BUDGET', 'REQUISITION', 'ACCOUNTABILITY')
    `);
    await queryRunner.query(`
      CREATE TYPE "public"."maker_checker_action_enum" AS ENUM(
        'SUBMITTED', 'REVIEWED', 'APPROVED', 'REJECTED', 'RETURNED_FOR_REVISION', 'DISBURSED'
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "maker_checker_log" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "entityType" "public"."maker_checker_entity_type_enum" NOT NULL,
        "entityId" integer NOT NULL,
        "action" "public"."maker_checker_action_enum" NOT NULL,
        "level" integer NOT NULL,
        "performedById" integer NOT NULL,
        "performedByName" character varying(200) NOT NULL,
        "notes" character varying(1000),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_maker_checker_log" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_maker_checker_log_entity" ON "maker_checker_log" ("tenantId", "entityType", "entityId")',
    );
    await queryRunner.query(
      'ALTER TABLE "maker_checker_log" ADD CONSTRAINT "FK_maker_checker_log_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );

    await queryRunner.query(`
      CREATE TABLE "maker_checker_config" (
        "id" SERIAL NOT NULL,
        "tenantId" integer NOT NULL,
        "groupId" integer NOT NULL,
        "entityType" "public"."maker_checker_entity_type_enum" NOT NULL,
        "reviewerUserId" integer NOT NULL,
        "approverUserId" integer NOT NULL,
        "currency" character varying(10) NOT NULL DEFAULT 'UGX',
        "createdById" integer NOT NULL,
        "createdByName" character varying(200) NOT NULL,
        "updatedById" integer NOT NULL,
        "updatedByName" character varying(200) NOT NULL,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_maker_checker_config" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_maker_checker_config_unique" ON "maker_checker_config" ("tenantId", "groupId", "entityType")',
    );
    await queryRunner.query(
      'ALTER TABLE "maker_checker_config" ADD CONSTRAINT "FK_maker_checker_config_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "maker_checker_config" DROP CONSTRAINT "FK_maker_checker_config_tenantId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_maker_checker_config_unique"',
    );
    await queryRunner.query('DROP TABLE "maker_checker_config"');

    await queryRunner.query(
      'ALTER TABLE "maker_checker_log" DROP CONSTRAINT "FK_maker_checker_log_tenantId"',
    );
    await queryRunner.query(
      'DROP INDEX "public"."IDX_maker_checker_log_entity"',
    );
    await queryRunner.query('DROP TABLE "maker_checker_log"');

    await queryRunner.query('DROP TYPE "public"."maker_checker_action_enum"');
    await queryRunner.query(
      'DROP TYPE "public"."maker_checker_entity_type_enum"',
    );
  }
}
