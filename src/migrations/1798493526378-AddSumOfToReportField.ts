import { MigrationInterface, QueryRunner } from 'typeorm';

// Field lists that were hardcoded in ReportsService before sumOf existed
const PGA_FIELDS = ['1Sv', '2Sv', 'YXP', 'kids', 'local', 'hc1', 'hc2', 'hc3'];
const SALVATION_FIELDS = [
  'Salv-Enc',
  'Salv-YXP',
  'Salv-IH',
  'Salv-MC',
  'Salv-Oth',
];

export class AddSumOfToReportField1798493526378 implements MigrationInterface {
  name = 'AddSumOfToReportField1798493526378';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "report_field" ADD "sumOf" jsonb');
    await this.backfill(queryRunner, 'pga', PGA_FIELDS);
    await this.backfill(queryRunner, 'salvations', SALVATION_FIELDS);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "report_field" DROP COLUMN "sumOf"');
  }

  /**
   * Keep existing Sunday Service totals working. Only source fields the report
   * has are listed; with none, sumOf stays NULL and the typed value is kept.
   */
  private async backfill(
    queryRunner: QueryRunner,
    totalField: string,
    sourceFields: string[],
  ): Promise<void> {
    await queryRunner.query(
      `UPDATE "report_field" total
       SET "sumOf" = (
         SELECT jsonb_agg(source."name" ORDER BY array_position($2::text[], source."name"::text))
         FROM "report_field" source
         WHERE source."reportId" = total."reportId"
           AND source."name" = ANY($2::text[])
       )
       FROM "report" r
       WHERE r."id" = total."reportId"
         AND r."functionName" = 'whmSundayService'
         AND total."name" = $1`,
      [totalField, sourceFields],
    );
  }
}
