import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { Room } from "./entities/room.entity.js"
import { RoomMember } from "./entities/room-member.entity.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import { RoomsService } from "./rooms.service.js"
import { UsersModule } from "../users/users.module.js"
import { Invitation } from "./entities/invitation.entity.js"
import { InvitationsController } from "./controllers/invitations.controller.js"
import { PostgresGameStore } from "./postgres-game-store.js"
import { ModelModule } from "../model/model.module.js"

@Module({
  imports: [TypeOrmModule.forFeature([Room, RoomMember, Invitation]), UsersModule, ModelModule],
  controllers: [RoomsController, InvitationsController],
  providers: [RoomsService, PostgresGameStore],
})
export class RoomsModule {}
