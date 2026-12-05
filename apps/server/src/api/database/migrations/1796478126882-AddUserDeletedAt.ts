import type { MigrationInterface, QueryRunner } from "typeorm"

export class AddUserDeletedAt1796478126882 implements MigrationInterface {
  name = "AddUserDeletedAt1796478126882"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "users"
            ADD "deleted_at" TIMESTAMP WITH TIME ZONE
        `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "users" DROP COLUMN "deleted_at"
        `)
  }
}
