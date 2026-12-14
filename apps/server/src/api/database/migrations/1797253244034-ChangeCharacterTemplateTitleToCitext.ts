import type { MigrationInterface, QueryRunner } from "typeorm"

export class ChangeCharacterTemplateTitleToCitext1797253244034 implements MigrationInterface {
  name = "ChangeCharacterTemplateTitleToCitext1797253244034"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "character_templates"
            ALTER COLUMN "title" TYPE citext
        `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "character_templates"
            ALTER COLUMN "title" TYPE character varying(50)
        `)
  }
}
