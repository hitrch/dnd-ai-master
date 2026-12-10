import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { Room } from "./room.entity.js"
import { RoomMember } from "./room-member.entity.js"
import { RoomsController } from "./rooms.controller.js"
import { RoomsService } from "./rooms.service.js"
import { UsersModule } from "../users/users.module.js"

@Module({
  imports: [TypeOrmModule.forFeature([Room, RoomMember]), UsersModule],
  controllers: [RoomsController],
  providers: [RoomsService],
})
export class RoomsModule {}
