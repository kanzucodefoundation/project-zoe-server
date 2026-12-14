import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAuthorizationTables1796660000009 implements MigrationInterface {
  name = 'AddAuthorizationTables1796660000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "role" (
        "id" SERIAL PRIMARY KEY,
        "tenantId" integer NOT NULL,
        "name" varchar(100) NOT NULL,
        "description" varchar(500),
        "permissions" text NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "FK_role_tenant" FOREIGN KEY ("tenantId") REFERENCES "tenant" ("id") ON DELETE RESTRICT
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_role_tenant_id" ON "role" ("tenantId", "id")
    `);

    await queryRunner.query(`
      CREATE TABLE "role_assignment" (
        "id" SERIAL PRIMARY KEY,
        "tenantId" integer NOT NULL,
        "userId" integer NOT NULL,
        "roleId" integer NOT NULL,
        "groupId" integer NOT NULL,
        "assignedById" integer,
        "assignedAt" TIMESTAMP NOT NULL DEFAULT now(),
        "revokedById" integer,
        "revokedAt" TIMESTAMP,
        CONSTRAINT "FK_role_assignment_tenant" FOREIGN KEY ("tenantId") REFERENCES "tenant" ("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_role_assignment_user" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_role_assignment_role" FOREIGN KEY ("roleId") REFERENCES "role" ("id") ON DELETE CASCADE,
        CONSTRAINT "FK_role_assignment_group" FOREIGN KEY ("groupId") REFERENCES "group" ("id") ON DELETE RESTRICT
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_role_assignment_tenant_user" ON "role_assignment" ("tenantId", "userId")
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_role_assignment_tenant_group" ON "role_assignment" ("tenantId", "groupId")
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_role_assignment_active_unique"
        ON "role_assignment" ("tenantId", "userId", "roleId", "groupId")
        WHERE "revokedAt" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "role_assignment"');
    await queryRunner.query('DROP TABLE "role"');
  }
}
