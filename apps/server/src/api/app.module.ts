import { Module } from "@nestjs/common"
import { ConfigModule, ConfigService } from "@nestjs/config"
import { type Env, validate } from "./config/env.js"
import { TypeOrmModule } from "@nestjs/typeorm"
import { createDataSourceOptions } from "./database/data-source-options.js"
import { UsersModule } from "./users/users.module.js"
import { HealthModule } from "./health/health.module.js"
import { AuthModule } from "./auth/auth.module.js"
import { minutes, ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler"
import { APP_GUARD } from "@nestjs/core"
import { AdminModule } from "./admin/admin.module.js"
import { RoomsModule } from "./rooms/rooms.module.js"
import { CharacterTemplatesModule } from "./character-templates/character-templates.module.js"

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
    ThrottlerModule.forRoot({
      throttlers: [
        {
          ttl: minutes(1),
          limit: 100,
        },
      ],
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createDataSourceOptions({
          POSTGRES_HOST: config.get("POSTGRES_HOST", { infer: true }),
          POSTGRES_PORT: config.get("POSTGRES_PORT", { infer: true }),
          POSTGRES_USER: config.get("POSTGRES_USER", { infer: true }),
          POSTGRES_PASSWORD: config.get("POSTGRES_PASSWORD", { infer: true }),
          POSTGRES_DB: config.get("POSTGRES_DB", { infer: true }),
        }),
    }),
    UsersModule,
    HealthModule,
    AuthModule,
    AdminModule,
    RoomsModule,
    CharacterTemplatesModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
