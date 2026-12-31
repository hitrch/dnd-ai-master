import type { MigrationInterface, QueryRunner } from "typeorm"

export class AddUserNickname1798726179642 implements MigrationInterface {
  name = "AddUserNickname1798726179642"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
        ALTER TABLE "users"
            ADD "nickname" citext
    `)
    await queryRunner.query(`
        UPDATE "users"
        SET "nickname" = 'user_' || left(replace(gen_random_uuid()::text, '-', ''), 12)
    `)
    await queryRunner.query(`
        ALTER TABLE "users"
        ALTER COLUMN "nickname" SET NOT NULL
    `)
    await queryRunner.query(`
        ALTER TABLE "users"
            ADD CONSTRAINT "UQ_ad02a1be8707004cb805a4b5023" UNIQUE ("nickname")
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
        ALTER TABLE "users" DROP CONSTRAINT "UQ_ad02a1be8707004cb805a4b5023"
    `)
    await queryRunner.query(`
        ALTER TABLE "users" DROP COLUMN "nickname"
    `)
  }
}
