import { MigrationInterface, QueryRunner } from 'typeorm';

const ROLES: Array<{
  name: string;
  description: string;
  permissions: string[];
}> = [
  {
    name: 'Fellowship Leader',
    description: 'Leads an MC or fellowship group',
    permissions: [
      'VIEW_GROUP',
      'MANAGE_MEMBERS',
      'RECORD_FELLOWSHIP_ATTENDANCE',
      'VIEW_FELLOWSHIP_ATTENDANCE',
      'SUBMIT_FELLOWSHIP_REPORT',
    ],
  },
  {
    name: 'Location Pastor',
    description: 'Oversees a physical location / campus',
    permissions: [
      'VIEW_GROUP',
      'VIEW_CHILD_GROUPS',
      'MANAGE_GROUP',
      'MANAGE_MEMBERS',
      'RECORD_SERVICE_ATTENDANCE',
      'VIEW_SERVICE_ATTENDANCE',
      'RECORD_FELLOWSHIP_ATTENDANCE',
      'VIEW_FELLOWSHIP_ATTENDANCE',
      'SUBMIT_FELLOWSHIP_REPORT',
      'VIEW_FELLOWSHIP_REPORTS',
      'SUBMIT_LOCATION_REPORT',
      'VIEW_LOCATION_REPORTS',
      'VIEW_FINANCE',
      'VIEW_BUDGET',
      'CREATE_BUDGET',
      'EDIT_BUDGET',
      'SUBMIT_BUDGET',
      'CREATE_REQUISITION',
      'SUBMIT_ACCOUNTABILITY',
    ],
  },
  {
    name: 'FOB Leader',
    description: 'Leads a cluster of locations (FOB / Zone structure)',
    permissions: [
      'VIEW_GROUP',
      'VIEW_CHILD_GROUPS',
      'VIEW_FELLOWSHIP_REPORTS',
      'VIEW_LOCATION_REPORTS',
      'VIEW_FINANCE',
      'VIEW_BUDGET',
      'VIEW_FINANCE_REPORTS',
      'REVIEW_BUDGET',
      'REVIEW_REQUISITION',
      'REVIEW_ACCOUNTABILITY',
    ],
  },
  {
    name: 'Regional Leader',
    description: 'Leads a region; can approve budgets and requisitions',
    permissions: [
      'VIEW_GROUP',
      'VIEW_CHILD_GROUPS',
      'VIEW_FELLOWSHIP_REPORTS',
      'VIEW_LOCATION_REPORTS',
      'VIEW_FINANCE',
      'VIEW_BUDGET',
      'VIEW_FINANCE_REPORTS',
      'REVIEW_BUDGET',
      'REVIEW_REQUISITION',
      'REVIEW_ACCOUNTABILITY',
      'APPROVE_BUDGET',
      'APPROVE_REQUISITION',
      'APPROVE_ACCOUNTABILITY',
    ],
  },
  {
    name: 'Location Finance Admin',
    description: 'Handles finance administration for a location',
    permissions: [
      'VIEW_FINANCE',
      'VIEW_BUDGET',
      'CREATE_BUDGET',
      'EDIT_BUDGET',
      'SUBMIT_BUDGET',
      'CREATE_REQUISITION',
      'SUBMIT_ACCOUNTABILITY',
    ],
  },
  {
    name: 'FOB Finance Admin',
    description: 'Handles finance review for a FOB cluster',
    permissions: [
      'VIEW_FINANCE',
      'VIEW_BUDGET',
      'VIEW_FINANCE_REPORTS',
      'REVIEW_BUDGET',
      'REVIEW_REQUISITION',
      'REVIEW_ACCOUNTABILITY',
    ],
  },
  {
    name: 'Tenant Admin',
    description: 'Full administrative access across the tenant',
    permissions: [
      'MANAGE_ROLES',
      'MANAGE_ROLE_ASSIGNMENTS',
      'MANAGE_CHART_OF_ACCOUNTS',
      'VIEW_GROUP',
      'VIEW_CHILD_GROUPS',
      'VIEW_FELLOWSHIP_REPORTS',
      'VIEW_LOCATION_REPORTS',
      'VIEW_FINANCE_REPORTS',
      'VIEW_FINANCE',
      'VIEW_BUDGET',
      'VIEW_SERVICE_ATTENDANCE',
      'VIEW_FELLOWSHIP_ATTENDANCE',
    ],
  },
];

export class SeedWhmRolesAndMigrateLeaders1796660000011
  implements MigrationInterface
{
  name = 'SeedWhmRolesAndMigrateLeaders1796660000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Resolve WHM tenant
    const tenantRows = await queryRunner.query(
      "SELECT id FROM tenant WHERE name = 'worshipharvest' LIMIT 1",
    );
    if (!tenantRows || tenantRows.length === 0) {
      console.warn(
        '[SeedWhmRoles] WHM tenant not found — skipping seed migration.',
      );
      return;
    }
    const tenantId: number = tenantRows[0].id;

    // ---- Part A: Seed roles ------------------------------------------------

    const roleIdByName: Record<string, number> = {};

    for (const role of ROLES) {
      const existing = await queryRunner.query(
        'SELECT id FROM "role" WHERE "tenantId" = $1 AND name = $2 LIMIT 1',
        [tenantId, role.name],
      );
      if (existing && existing.length > 0) {
        roleIdByName[role.name] = existing[0].id;
        console.log(
          `[SeedWhmRoles] Role already exists, skipping: ${role.name}`,
        );
        continue;
      }

      const permissionsValue = role.permissions.join(',');
      const inserted = await queryRunner.query(
        `INSERT INTO "role" ("tenantId", name, description, permissions, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, NOW(), NOW())
         RETURNING id`,
        [tenantId, role.name, role.description, permissionsValue],
      );
      roleIdByName[role.name] = inserted[0].id;
      console.log(`[SeedWhmRoles] Inserted role: ${role.name}`);
    }

    // ---- Part B: Migrate GroupMembership Leaders ---------------------------

    const leaders = await queryRunner.query(
      `SELECT gm."contactId", gm."groupId", gc.purpose, gc.name AS category_name
       FROM group_membership gm
       JOIN "group" g ON g.id = gm."groupId"
       JOIN group_category gc ON gc.id = g."categoryId"
       WHERE g."tenantId" = $1
         AND gm."membershipType" = 'Leader'
         AND gm."isActive" = true`,
      [tenantId],
    );

    let created = 0;
    let skipped = 0;

    for (const row of leaders) {
      // Map to role name
      let roleName: string | null = null;
      if (row.purpose === 'fellowship') {
        roleName = 'Fellowship Leader';
      } else if (row.purpose === 'location') {
        roleName = 'Location Pastor';
      } else if (row.purpose === 'structure') {
        const categoryNameLower: string = (
          row.category_name || ''
        ).toLowerCase();
        if (
          categoryNameLower.includes('region') ||
          categoryNameLower.includes('regional')
        ) {
          roleName = 'Regional Leader';
        } else {
          roleName = 'FOB Leader';
        }
      } else {
        console.log(
          `[SeedWhmRoles] Skipping leader: unknown purpose '${row.purpose}' for groupId=${row.groupId}`,
        );
        skipped++;
        continue;
      }

      const roleId = roleIdByName[roleName];
      if (!roleId) {
        console.log(
          `[SeedWhmRoles] Role ID not found for '${roleName}' — skipping groupId=${row.groupId}`,
        );
        skipped++;
        continue;
      }

      // Resolve User from contactId
      const userRows = await queryRunner.query(
        'SELECT id FROM "user" WHERE "contactId" = $1 AND "tenantId" = $2 LIMIT 1',
        [row.contactId, tenantId],
      );
      if (!userRows || userRows.length === 0) {
        skipped++;
        continue;
      }
      const userId: number = userRows[0].id;

      // Check for existing active assignment
      const existing = await queryRunner.query(
        `SELECT id FROM role_assignment
         WHERE "tenantId" = $1
           AND "userId" = $2
           AND "roleId" = $3
           AND "groupId" = $4
           AND "revokedAt" IS NULL
         LIMIT 1`,
        [tenantId, userId, roleId, row.groupId],
      );
      if (existing && existing.length > 0) {
        skipped++;
        continue;
      }

      await queryRunner.query(
        `INSERT INTO role_assignment
           ("tenantId", "userId", "roleId", "groupId", "assignedById", "assignedAt", "revokedAt")
         VALUES ($1, $2, $3, $4, NULL, NOW(), NULL)`,
        [tenantId, userId, roleId, row.groupId],
      );
      created++;
    }

    console.log(
      `[SeedWhmRoles] Migration complete — assignments created: ${created}, skipped: ${skipped}`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const tenantRows = await queryRunner.query(
      "SELECT id FROM tenant WHERE name = 'worshipharvest' LIMIT 1",
    );
    if (!tenantRows || tenantRows.length === 0) {
      return;
    }
    const tenantId: number = tenantRows[0].id;

    // Remove only migration-created assignments (assignedById IS NULL)
    await queryRunner.query(
      'DELETE FROM role_assignment WHERE "tenantId" = $1 AND "assignedById" IS NULL',
      [tenantId],
    );

    // Remove all roles for this tenant
    await queryRunner.query('DELETE FROM "role" WHERE "tenantId" = $1', [
      tenantId,
    ]);
  }
}
