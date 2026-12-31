import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRoleIsActive1798725217917 implements MigrationInterface {
  name = 'AddRoleIsActive1798725217917';

  // IF NOT EXISTS: development databases may already have the column from
  // DB_SYNCHRONIZE.
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "role" ADD COLUMN IF NOT EXISTS "isActive" boolean NOT NULL DEFAULT true',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "role" DROP COLUMN "isActive"');
  }
}
