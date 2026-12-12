import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { Room } from "./room.entity.js"
import { RoomMember } from "./room-member.entity.js"
import { RoomsController } from "./rooms.controller.js"
import { RoomsService } from "./rooms.service.js"
import { UsersModule } from "../users/users.module.js"
import { Invitation } from "./invitation.entity.js"
import { InvitationsController } from "./invitations.controller.js"

@Module({
  imports: [TypeOrmModule.forFeature([Room, RoomMember, Invitation]), UsersModule],
  controllers: [RoomsController, InvitationsController],
  providers: [RoomsService],
})
export class RoomsModule {}
