import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { Room } from "./room.entity.js"
import { RoomMember } from "./room-member.entity.js"

@Module({
  imports: [TypeOrmModule.forFeature([Room, RoomMember])],
  controllers: [],
  providers: [],
})
export class RoomsModule {}
