import type { MigrationInterface, QueryRunner } from "typeorm"

export class CreateCharacterTemplates1797085281975 implements MigrationInterface {
  name = "CreateCharacterTemplates1797085281975"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            CREATE TABLE "character_templates" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "title" character varying(50) NOT NULL,
                "description" character varying(500) NOT NULL,
                "data" jsonb NOT NULL,
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "UQ_40390bc7efcaeacd9f78154e5bf" UNIQUE ("title"),
                CONSTRAINT "PK_0e1988d22f915e178654339d1d3" PRIMARY KEY ("id")
            )
        `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            DROP TABLE "character_templates"
        `)
  }
}
