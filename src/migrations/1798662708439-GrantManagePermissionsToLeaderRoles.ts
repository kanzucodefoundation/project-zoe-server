import { MigrationInterface, QueryRunner } from 'typeorm';

const GRANTS: Array<{ role: string; permissions: string[] }> = [
  { role: 'FOB Leader', permissions: ['MANAGE_MEMBERS'] },
  { role: 'Regional Leader', permissions: ['MANAGE_MEMBERS'] },
  { role: 'Tenant Admin', permissions: ['MANAGE_GROUP', 'MANAGE_MEMBERS'] },
];

/**
 * Adds the group/member management permissions these starter roles need now
 * that GroupPermissionsService is gone. Applies to every tenant that has the
 * roles, and only appends, so permissions customised by a tenant are kept.
 */
export class GrantManagePermissionsToLeaderRoles1798662708439
  implements MigrationInterface
{
  name = 'GrantManagePermissionsToLeaderRoles1798662708439';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { role, permissions } of GRANTS) {
      for (const permission of permissions) {
        // permissions is a TypeORM simple-array: comma-separated text
        await queryRunner.query(
          `UPDATE "role"
           SET permissions = CASE
                 WHEN permissions = '' THEN $2::text
                 ELSE permissions || ',' || $2::text
               END,
               "updatedAt" = NOW()
           WHERE name = $1
             AND NOT ($2::text = ANY(string_to_array(permissions, ',')))`,
          [role, permission],
        );
      }
    }
  }

  // Also removes these permissions from a role that already had them before
  // up() ran, since that is not recorded.
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { role, permissions } of GRANTS) {
      for (const permission of permissions) {
        await queryRunner.query(
          `UPDATE "role"
           SET permissions = array_to_string(
                 array_remove(string_to_array(permissions, ','), $2::text), ','
               ),
               "updatedAt" = NOW()
           WHERE name = $1
             AND $2::text = ANY(string_to_array(permissions, ','))`,
          [role, permission],
        );
      }
    }
  }
}
