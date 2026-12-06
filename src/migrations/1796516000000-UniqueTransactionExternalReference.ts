import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniqueTransactionExternalReference1796516000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    // Partial index: only rows with a non-null externalReference are
    // constrained. Cash and manual entries have no reference and must
    // remain unconstrained.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_transaction_tenant_account_ref"
      ON "transaction" ("tenantId", "accountId", "externalReference")
      WHERE "externalReference" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "UQ_transaction_tenant_account_ref"',
    );
  }
}
