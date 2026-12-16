import type { DataSourceOptions } from "typeorm"
import type { Env } from "../config/env.js"
import { User } from "../users/user.entity.js"
import { SnakeNamingStrategy } from "./snake-naming.strategy.js"
import { Session } from "../auth/sessions/session.entity.js"
import { Room } from "../rooms/entities/room.entity.js"
import { RoomMember } from "../rooms/entities/room-member.entity.js"
import { Invitation } from "../rooms/entities/invitation.entity.js"
import { CharacterTemplate } from "../character-templates/character-template.entity.js"

export type DatabaseEnv = Pick<
  Env,
  "POSTGRES_HOST" | "POSTGRES_PORT" | "POSTGRES_USER" | "POSTGRES_PASSWORD" | "POSTGRES_DB"
>

// The single place for database settings shared by Nest and the migrations CLI.
// Entities are listed as classes, not globs: globs depend on src vs dist and on file extensions.
export function createDataSourceOptions(env: DatabaseEnv): DataSourceOptions {
  return {
    type: "postgres",
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    username: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    database: env.POSTGRES_DB,
    synchronize: false,
    entities: [User, Session, Room, RoomMember, Invitation, CharacterTemplate],
    namingStrategy: new SnakeNamingStrategy(),
    // uuid defaults use gen_random_uuid(), built into Postgres 13+,
    // so TypeORM does not have to install the uuid-ossp extension outside of migrations.
    uuidExtension: "pgcrypto",
    installExtensions: false,
  }
}
