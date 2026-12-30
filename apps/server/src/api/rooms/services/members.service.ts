import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import { PostgresGameStore } from "../store/postgres-game-store.js"
import { RoomBusyError } from "../../../storage/errors.js"
import { removeCharacter } from "../../../engine/engine.js"
import { UsersService } from "../../users/users.service.js"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { RoomsService } from "./rooms.service.js"
import type { GameData } from "../../../types.js"
import { InjectRepository } from "@nestjs/typeorm"
import { Room } from "../entities/room.entity.js"
import { Repository } from "typeorm"

@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name)

  constructor(
    private readonly postgresGameStore: PostgresGameStore,
    private readonly usersService: UsersService,
    private readonly roomsService: RoomsService,
    @InjectRepository(Room) private readonly roomRepository: Repository<Room>,
  ) {}

  async leaveRoom(userId: string, roomId: string): Promise<void> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const room = await this.roomRepository.findOne({
      where: { id: roomId },
      select: { ownerId: true },
    })
    if (!room) throw new NotFoundException("Room not found")
    if (room.ownerId === userId) {
      await this.roomsService.deleteRoomById(userId, roomId)
    } else {
      await this.deleteRoomMember(userId, roomId)
    }
  }

  async kickRoomMember(ownerId: string, userId: string, roomId: string): Promise<void> {
    const owner = await this.usersService.findUserById(ownerId)
    if (!owner) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)
    await this.roomsService.getOwnedRoom(ownerId, roomId)
    const isUserInRoom = await this.roomsService.isRoomMember(userId, roomId)
    if (!isUserInRoom) throw new NotFoundException("User is not in the room")

    if (ownerId === userId) throw new ForbiddenException("Cannot kick the owner")
    await this.deleteRoomMember(userId, roomId)
  }

  async removeUserFromAllRooms(userId: string): Promise<void> {
    try {
      await this.roomsService.deleteAllOwnedRoomsForUser(userId)
    } catch (e) {
      this.logger.error(
        `Failed to delete rooms owned by user ${userId}`,
        e instanceof Error ? e.stack : String(e),
      )
    }

    let memberRoomIds: string[] = []
    try {
      memberRoomIds = await this.roomsService.getAllParticipatedRoomIdsForUser(userId)
    } catch (e) {
      this.logger.error(
        `Failed to get rooms of user ${userId}`,
        e instanceof Error ? e.stack : String(e),
      )
    }

    for (const roomId of memberRoomIds) {
      try {
        await this.deleteRoomMember(userId, roomId)
      } catch (e) {
        this.logger.error(
          `Failed to remove user ${userId} from room ${roomId}`,
          e instanceof Error ? e.stack : String(e),
        )
      }
    }
  }

  private async deleteRoomMember(userId: string, roomId: string): Promise<void> {
    await this.roomsService.assertRoomMember(userId, roomId)

    let gameData: GameData
    try {
      gameData = await this.postgresGameStore.startAction(roomId)
    } catch (e) {
      if (e instanceof RoomBusyError) throw new ConflictException(e.message)
      throw e
    }

    try {
      // for double click case. the second request will get 403 instead of 500
      await this.roomsService.assertRoomMember(userId, roomId)

      const player = gameData.gameState.players.find((player) => player.id === userId)
      if (player) {
        const history = [...gameData.history]
        if (await this.roomsService.hasGameStartedInRoom(roomId)) {
          history.push({ messageType: "character_left", characterName: player.name })
        }
        gameData = {
          ...gameData,
          gameState: removeCharacter(gameData.gameState, player.id),
          history,
        }
      }

      await this.postgresGameStore.commitMemberLeave(roomId, userId, gameData)
    } catch (e) {
      await this.postgresGameStore.cancelAction(roomId)
      throw e
    }
  }
}
