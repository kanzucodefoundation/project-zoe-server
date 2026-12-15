import { MigrationInterface, QueryRunner } from 'typeorm';

// Local dev note (DB_SYNCHRONIZE=true does not rename columns — it adds a new
// empty "membershipType" column alongside the old "role" column, breaking all
// leader lookups). If you pulled this branch and see no leaders anywhere, run
// these two statements against your local DB once, then restart the server:
//
//   ALTER TABLE group_membership RENAME COLUMN role TO "membershipType";
//   ALTER TYPE group_membership_role_enum RENAME TO group_membership_membershiptype_enum;

export class RenameGroupMembershipRoleColumn1796660000010
  implements MigrationInterface
{
  name = 'RenameGroupMembershipRoleColumn1796660000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "group_membership" RENAME COLUMN "role" TO "membershipType"',
    );
    await queryRunner.query(
      'ALTER TYPE "group_membership_role_enum" RENAME TO "group_membership_membershiptype_enum"',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TYPE "group_membership_membershiptype_enum" RENAME TO "group_membership_role_enum"',
    );
    await queryRunner.query(
      'ALTER TABLE "group_membership" RENAME COLUMN "membershipType" TO "role"',
    );
  }
}
