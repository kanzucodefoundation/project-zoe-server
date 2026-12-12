import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserApiKey1796532427570 implements MigrationInterface {
  name = 'AddUserApiKey1796532427570';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "user_api_key" (
        "id" SERIAL NOT NULL,
        "userId" integer NOT NULL,
        "keyHash" text NOT NULL,
        "label" character varying(100),
        "createdAt" TIMESTAMP NOT NULL,
        "lastUsedAt" TIMESTAMP,
        "revokedAt" TIMESTAMP,
        "tenantId" integer NOT NULL,
        CONSTRAINT "PK_user_api_key" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_user_api_key_tenantId" ON "user_api_key" ("tenantId")',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_user_api_key_keyHash" ON "user_api_key" ("keyHash")',
    );
    await queryRunner.query(
      'ALTER TABLE "user_api_key" ADD CONSTRAINT "FK_user_api_key_userId" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE',
    );
    await queryRunner.query(
      'ALTER TABLE "user_api_key" ADD CONSTRAINT "FK_user_api_key_tenantId" FOREIGN KEY ("tenantId") REFERENCES "tenant"("id")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "user_api_key" DROP CONSTRAINT "FK_user_api_key_tenantId"',
    );
    await queryRunner.query(
      'ALTER TABLE "user_api_key" DROP CONSTRAINT "FK_user_api_key_userId"',
    );
    await queryRunner.query('DROP INDEX "public"."IDX_user_api_key_keyHash"');
    await queryRunner.query('DROP INDEX "public"."IDX_user_api_key_tenantId"');
    await queryRunner.query('DROP TABLE "user_api_key"');
  }
}
