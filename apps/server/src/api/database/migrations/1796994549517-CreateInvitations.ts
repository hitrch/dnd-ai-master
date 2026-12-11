import type { MigrationInterface, QueryRunner } from "typeorm"

export class CreateInvitations1796994549517 implements MigrationInterface {
  name = "CreateInvitations1796994549517"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            CREATE TABLE "invitations" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "room_id" uuid NOT NULL,
                "user_id" uuid NOT NULL,
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "UQ_4b7d56f3fd37beb61e9cca748cd" UNIQUE ("room_id", "user_id"),
                CONSTRAINT "PK_5dec98cfdfd562e4ad3648bbb07" PRIMARY KEY ("id")
            )
        `)
    await queryRunner.query(`
            CREATE INDEX "IDX_fecdffec754fa4d5cea9870977" ON "invitations" ("user_id")
        `)
    await queryRunner.query(`
            ALTER TABLE "invitations"
            ADD CONSTRAINT "FK_b9282074490d518e10e061c6303" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `)
    await queryRunner.query(`
            ALTER TABLE "invitations"
            ADD CONSTRAINT "FK_fecdffec754fa4d5cea98709776" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "invitations" DROP CONSTRAINT "FK_fecdffec754fa4d5cea98709776"
        `)
    await queryRunner.query(`
            ALTER TABLE "invitations" DROP CONSTRAINT "FK_b9282074490d518e10e061c6303"
        `)
    await queryRunner.query(`
            DROP INDEX "public"."IDX_fecdffec754fa4d5cea9870977"
        `)
    await queryRunner.query(`
            DROP TABLE "invitations"
        `)
  }
}
