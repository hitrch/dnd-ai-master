import { Module } from "@nestjs/common"
import { AdminService } from "./admin.service.js"
import { AdminController } from "./admin.controller.js"
import { UsersModule } from "../users/users.module.js"
import { AuthModule } from "../auth/auth.module.js"
import { RoomsModule } from "../rooms/rooms.module.js"

@Module({
  imports: [UsersModule, AuthModule, RoomsModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
