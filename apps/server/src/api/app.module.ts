import { HealthController } from "./health.controller.js"
import { HealthService } from "./health.service.js"
import { Module } from "@nestjs/common"
import { EchoController } from "./echo.controller.js"
import { ConfigModule, ConfigService } from "@nestjs/config"
import { type Env, validate } from "./env.js"
import { TypeOrmModule } from "@nestjs/typeorm"
import { createDataSourceOptions } from "./database/data-source-options.js"

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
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
  ],
  controllers: [HealthController, EchoController],
  providers: [HealthService],
})
export class AppModule {}
