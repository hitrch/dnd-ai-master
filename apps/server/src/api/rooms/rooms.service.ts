import { Injectable, UnauthorizedException } from "@nestjs/common"
import { type RoomCreateBody, type RoomCreateResponse } from "@dnd/shared"
import { DataSource } from "typeorm"
import { UsersService } from "../users/users.service.js"
import { Room } from "./room.entity.js"
import { RoomMember } from "./room-member.entity.js"
import { createInitialState } from "../../engine/initialState.js"
import { INVALID_ACCESS_TOKEN } from "../auth/guard/guard.types.js"

@Injectable()
export class RoomsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly usersService: UsersService,
  ) {}

  async createRoom(ownerId: string, data: RoomCreateBody): Promise<RoomCreateResponse> {
    const owner = await this.usersService.findUserById(ownerId)
    if (!owner) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    return await this.dataSource.transaction(async (manager) => {
      const roomRepository = manager.getRepository(Room)
      const gameState = createInitialState()
      const createRoomResult = await roomRepository.save({
        name: data.name,
        ownerId,
        gameState,
      })
      const roomMemberRepository = manager.getRepository(RoomMember)
      await roomMemberRepository.insert({
        roomId: createRoomResult.id,
        userId: ownerId,
      })
      return {
        id: createRoomResult.id,
        name: createRoomResult.name,
        createdAt: createRoomResult.createdAt.toISOString(),
      }
    })
  }
}
