import type { MigrationInterface, QueryRunner } from "typeorm"

export class CreateRooms1796740970235 implements MigrationInterface {
  name = "CreateRooms1796740970235"

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            CREATE TABLE "rooms" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "name" character varying(100) NOT NULL,
                "owner_id" uuid NOT NULL,
                "has_game_started" boolean NOT NULL DEFAULT false,
                "setting" text,
                "game_state" jsonb NOT NULL,
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "PK_0368a2d7c215f2d0458a54933f2" PRIMARY KEY ("id")
            )
        `)
    await queryRunner.query(`
            CREATE TABLE "room_members" (
                "room_id" uuid NOT NULL,
                "user_id" uuid NOT NULL,
                "joined_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "PK_d4ea360161fd5ff21a94ae9d8a6" PRIMARY KEY ("room_id", "user_id")
            )
        `)
    await queryRunner.query(`
            CREATE INDEX "IDX_b2d15baf5b46ed9659bd71fbb4" ON "room_members" ("user_id")
        `)
    await queryRunner.query(`
            ALTER TABLE "rooms"
            ADD CONSTRAINT "FK_9f38c339cb7a6e33b02f9d2c743" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `)
    await queryRunner.query(`
            ALTER TABLE "room_members"
            ADD CONSTRAINT "FK_e6cf45f179a524427ddf8bacd8e" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `)
    await queryRunner.query(`
            ALTER TABLE "room_members"
            ADD CONSTRAINT "FK_b2d15baf5b46ed9659bd71fbb43" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
            ALTER TABLE "room_members" DROP CONSTRAINT "FK_b2d15baf5b46ed9659bd71fbb43"
        `)
    await queryRunner.query(`
            ALTER TABLE "room_members" DROP CONSTRAINT "FK_e6cf45f179a524427ddf8bacd8e"
        `)
    await queryRunner.query(`
            ALTER TABLE "rooms" DROP CONSTRAINT "FK_9f38c339cb7a6e33b02f9d2c743"
        `)
    await queryRunner.query(`
            DROP INDEX "public"."IDX_b2d15baf5b46ed9659bd71fbb4"
        `)
    await queryRunner.query(`
            DROP TABLE "room_members"
        `)
    await queryRunner.query(`
            DROP TABLE "rooms"
        `)
  }
}
