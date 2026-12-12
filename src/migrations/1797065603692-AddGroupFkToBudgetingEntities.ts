import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGroupFkToBudgetingEntities1797065603692
  implements MigrationInterface
{
  name = 'AddGroupFkToBudgetingEntities1797065603692';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "budget" ADD CONSTRAINT "FK_321874f0e50c70cd6664195561f" FOREIGN KEY ("groupId") REFERENCES "group"("id") ON DELETE RESTRICT ON UPDATE NO ACTION',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_requisition" ADD CONSTRAINT "FK_6c9ba2a213b2b97cf8582c150ed" FOREIGN KEY ("groupId") REFERENCES "group"("id") ON DELETE RESTRICT ON UPDATE NO ACTION',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_accountability" ADD CONSTRAINT "FK_63f092507558d7324b5972ba71e" FOREIGN KEY ("groupId") REFERENCES "group"("id") ON DELETE RESTRICT ON UPDATE NO ACTION',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "fund_accountability" DROP CONSTRAINT "FK_63f092507558d7324b5972ba71e"',
    );
    await queryRunner.query(
      'ALTER TABLE "fund_requisition" DROP CONSTRAINT "FK_6c9ba2a213b2b97cf8582c150ed"',
    );
    await queryRunner.query(
      'ALTER TABLE "budget" DROP CONSTRAINT "FK_321874f0e50c70cd6664195561f"',
    );
  }
}
