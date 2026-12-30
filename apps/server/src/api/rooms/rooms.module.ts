import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { Room } from "./entities/room.entity.js"
import { RoomMember } from "./entities/room-member.entity.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import { RoomsService } from "./services/rooms.service.js"
import { UsersModule } from "../users/users.module.js"
import { Invitation } from "./entities/invitation.entity.js"
import { InvitationsController } from "./controllers/invitations.controller.js"
import { PostgresGameStore } from "./store/postgres-game-store.js"
import { ModelModule } from "../model/model.module.js"
import { MessagesService } from "./services/messages.service.js"
import { CharactersService } from "./services/characters.service.js"
import { CharacterTemplatesModule } from "../character-templates/character-templates.module.js"
import { InvitationsService } from "./services/invitations.service.js"
import { MembersService } from "./services/members.service.js"

@Module({
  imports: [
    TypeOrmModule.forFeature([Room, RoomMember, Invitation]),
    UsersModule,
    ModelModule,
    CharacterTemplatesModule,
  ],
  controllers: [RoomsController, InvitationsController],
  providers: [
    RoomsService,
    PostgresGameStore,
    MessagesService,
    CharactersService,
    InvitationsService,
    MembersService,
  ],
  exports: [MembersService],
})
export class RoomsModule {}
