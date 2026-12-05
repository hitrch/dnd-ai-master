import { Module } from "@nestjs/common"
import { AuthService } from "./auth.service.js"
import { UsersModule } from "../users/users.module.js"
import { AuthController } from "./auth.controller.js"
import { JwtModule } from "@nestjs/jwt"
import { ConfigService } from "@nestjs/config"
import type { Env } from "../config/env.js"
import { JwtAuthGuard } from "./guard/jwt-auth.guard.js"
import { APP_GUARD } from "@nestjs/core"
import { SessionsService } from "./sessions/sessions.service.js"
import { TypeOrmModule } from "@nestjs/typeorm"
import { Session } from "./sessions/session.entity.js"

@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        signOptions: {
          expiresIn: config.get("JWT_EXPIRES_IN_SECONDS", { infer: true }),
        },
        secret: config.get("JWT_SECRET_KEY", { infer: true }),
      }),
    }),
    TypeOrmModule.forFeature([Session]),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: JwtAuthGuard }, SessionsService],
  exports: [SessionsService],
})
export class AuthModule {}
