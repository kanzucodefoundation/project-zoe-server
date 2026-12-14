import { MigrationInterface, QueryRunner } from 'typeorm';

export class RenameGroupMembershipRoleColumn1796660000010
  implements MigrationInterface
{
  name = 'RenameGroupMembershipRoleColumn1796660000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "group_membership" RENAME COLUMN "role" TO "membershipType"',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "group_membership" RENAME COLUMN "membershipType" TO "role"',
    );
  }
}
