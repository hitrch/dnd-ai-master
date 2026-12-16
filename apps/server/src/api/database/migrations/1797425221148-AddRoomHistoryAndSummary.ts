import type { MigrationInterface, QueryRunner } from "typeorm"

export class AddRoomHistoryAndSummary1797425221148 implements MigrationInterface {
  name = "AddRoomHistoryAndSummary1797425221148"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "rooms"
            ADD "history" jsonb NOT NULL DEFAULT '[]'
        `)
    await queryRunner.query(`
            ALTER TABLE "rooms"
            ADD "summary" text NOT NULL DEFAULT ''
        `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "rooms" DROP COLUMN "summary"
        `)
    await queryRunner.query(`
            ALTER TABLE "rooms" DROP COLUMN "history"
        `)
  }
}
