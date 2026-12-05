import { Module } from "@nestjs/common"
import { AdminService } from "./admin.service.js"
import { AdminController } from "./admin.controller.js"
import { UsersModule } from "../users/users.module.js"
import { AuthModule } from "../auth/auth.module.js"

@Module({
  imports: [UsersModule, AuthModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
