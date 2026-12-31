import { MigrationInterface, QueryRunner } from 'typeorm';

const TENANT_ADMIN_PERMISSIONS = [
  'MANAGE_ROLES',
  'MANAGE_ROLE_ASSIGNMENTS',
  'MANAGE_CHART_OF_ACCOUNTS',
  'VIEW_GROUP',
  'VIEW_CHILD_GROUPS',
  'MANAGE_GROUP',
  'MANAGE_MEMBERS',
  'VIEW_FELLOWSHIP_REPORTS',
  'VIEW_LOCATION_REPORTS',
  'VIEW_FINANCE_REPORTS',
  'VIEW_FINANCE',
  'VIEW_BUDGET',
  'VIEW_SERVICE_ATTENDANCE',
  'VIEW_FELLOWSHIP_ATTENDANCE',
];

// Active users holding the legacy RoleAdmin role. Scoped by the user's own
// tenant: legacy roles are looked up by name only, so a user_roles row can
// point at another tenant's RoleAdmin.
const LEGACY_ADMINS = `
  SELECT DISTINCT u.id AS "userId", u."tenantId"
  FROM "user" u
  JOIN user_roles ur ON ur."userId" = u.id
  JOIN roles r ON r.id = ur."rolesId"
  WHERE r.role = 'RoleAdmin'
    AND r."isActive" = true
    AND u."isActive" = true
    AND u."tenantId" IS NOT NULL
`;

/**
 * Gives every legacy RoleAdmin user a Tenant Admin assignment at each root
 * group of their tenant, so they keep access now that endpoints check
 * AuthorizationService.
 */
export class BackfillTenantAdminAssignments1798725217918
  implements MigrationInterface
{
  name = 'BackfillTenantAdminAssignments1798725217918';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Starter roles were only ever seeded for WHM and newly created tenants.
    await queryRunner.query(
      `INSERT INTO "role" ("tenantId", name, description, permissions)
       SELECT DISTINCT a."tenantId", 'Tenant Admin',
              'Full administrative access across the tenant', $1::text
       FROM (${LEGACY_ADMINS}) a
       WHERE NOT EXISTS (
         SELECT 1 FROM "role" r
         WHERE r."tenantId" = a."tenantId" AND r.name = 'Tenant Admin'
       )`,
      [TENANT_ADMIN_PERMISSIONS.join(',')],
    );

    // Revoked assignments count as existing, so a deliberate revocation is
    // not undone.
    await queryRunner.query(
      `INSERT INTO role_assignment ("tenantId", "userId", "roleId", "groupId")
       SELECT a."tenantId", a."userId", r.id, g.id
       FROM (${LEGACY_ADMINS}) a
       JOIN (
         SELECT "tenantId", MIN(id) AS id FROM "role"
         WHERE name = 'Tenant Admin'
         GROUP BY "tenantId"
       ) r ON r."tenantId" = a."tenantId"
       JOIN "group" g ON g."tenantId" = a."tenantId" AND g."parentId" IS NULL
       WHERE NOT EXISTS (
         SELECT 1 FROM role_assignment ra
         WHERE ra."tenantId" = a."tenantId"
           AND ra."userId" = a."userId"
           AND ra."roleId" = r.id
           AND ra."groupId" = g.id
       )`,
    );

    const missed = await queryRunner.query(
      `SELECT a."userId", a."tenantId"
       FROM (${LEGACY_ADMINS}) a
       WHERE NOT EXISTS (
         SELECT 1 FROM "group" g
         WHERE g."tenantId" = a."tenantId" AND g."parentId" IS NULL
       )`,
    );
    for (const { userId, tenantId } of missed) {
      console.warn(
        `[BackfillTenantAdmin] User ${userId} not assigned: tenant ${tenantId} has no root group`,
      );
    }
  }

  // Intentionally a no-op: backfilled rows cannot be told apart from ones the
  // seeds created, and removing them could lock tenants out.
  public async down(): Promise<void> {
    return;
  }
}
