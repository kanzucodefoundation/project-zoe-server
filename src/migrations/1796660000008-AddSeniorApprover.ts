import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSeniorApprover1796660000008 implements MigrationInterface {
  name = 'AddSeniorApprover1796660000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "maker_checker_config" ADD COLUMN "seniorApproverUserId" integer',
    );
    await queryRunner.query(
      'ALTER TABLE "maker_checker_config" ADD COLUMN "seniorApproverMinAmount" numeric(15,2)',
    );
    await queryRunner.query(
      'ALTER TYPE "public"."maker_checker_action_enum" ADD VALUE IF NOT EXISTS \'SENIOR_APPROVED\'',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "maker_checker_config" DROP COLUMN "seniorApproverMinAmount"',
    );
    await queryRunner.query(
      'ALTER TABLE "maker_checker_config" DROP COLUMN "seniorApproverUserId"',
    );
    // PostgreSQL does not support removing enum values; leave the enum value in place on rollback.
  }
}
