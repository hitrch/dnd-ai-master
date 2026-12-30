import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import {
  type RoomCreateBody,
  type RoomResponse,
  type RoomUpdateBody,
  type RoomDetailsResponse,
  GameStateSchema,
} from "@dnd/shared"
import { DataSource, Not, type Repository } from "typeorm"
import { UsersService } from "../../users/users.service.js"
import { Room } from "../entities/room.entity.js"
import { RoomMember } from "../entities/room-member.entity.js"
import { createInitialState } from "../../../engine/initialState.js"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { InjectRepository } from "@nestjs/typeorm"
import type { GameData } from "../../../types.js"
import { mapGameLog } from "../mappers/game-log.mapper.js"
import { mapGameView } from "../mappers/game-view.mapper.js"
import { safeParseData } from "../../../utils.js"
import { HistorySchema } from "../../../model/types.js"

@Injectable()
export class RoomsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly usersService: UsersService,
    @InjectRepository(RoomMember) private readonly roomMemberRepository: Repository<RoomMember>,
    @InjectRepository(Room) private readonly roomRepository: Repository<Room>,
  ) {}

  async createRoom(ownerId: string, data: RoomCreateBody): Promise<RoomResponse> {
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

  async getRoomsForUserId(userId: string): Promise<RoomResponse[]> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    return (
      await this.roomMemberRepository.find({
        where: { userId: user.id },
        relations: { room: true },
        select: { room: { id: true, name: true, createdAt: true } },
        order: { room: { createdAt: "DESC", id: "DESC" } },
      })
    ).map((roomMember) => ({
      id: roomMember.room.id,
      name: roomMember.room.name,
      createdAt: roomMember.room.createdAt.toISOString(),
    }))
  }

  async updateRoom(
    currentUserId: string,
    roomId: string,
    roomInfo: RoomUpdateBody,
  ): Promise<RoomResponse> {
    const user = await this.usersService.findUserById(currentUserId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const room = await this.getOwnedRoom(currentUserId, roomId)
    await this.roomRepository.update({ id: roomId }, { name: roomInfo.name })
    return {
      id: room.id,
      name: roomInfo.name,
      createdAt: room.createdAt.toISOString(),
    }
  }

  async deleteRoomById(userId: string, roomId: string): Promise<void> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    await this.getOwnedRoom(userId, roomId)
    await this.roomRepository.delete({ id: roomId })
  }

  async assertRoomMember(userId: string, roomId: string): Promise<void> {
    const doesRoomExist = await this.roomRepository.exists({
      where: { id: roomId },
    })
    if (!doesRoomExist) throw new NotFoundException("Room not found")
    if (!(await this.isRoomMember(userId, roomId)))
      throw new ForbiddenException("User is not in the room")
  }

  async isRoomMember(userId: string, roomId: string): Promise<boolean> {
    return await this.roomMemberRepository.exists({
      where: { userId, roomId },
    })
  }

  async hasGameStartedInRoom(roomId: string): Promise<boolean> {
    const room = await this.roomRepository.findOne({
      where: { id: roomId },
      select: { hasGameStarted: true },
    })
    if (!room) throw new NotFoundException("Room not found")

    return room.hasGameStarted
  }

  // The room if the user owns it; throws 404 if there is no such room, 403 if the user is not the owner.
  // Only the selected columns are loaded: the return type lists them so that nothing else is read by mistake.
  async getOwnedRoom(
    userId: string,
    roomId: string,
  ): Promise<Pick<Room, "id" | "ownerId" | "createdAt" | "hasGameStarted">> {
    const room = await this.roomRepository.findOne({
      where: { id: roomId },
      select: { id: true, ownerId: true, createdAt: true, hasGameStarted: true },
    })
    if (!room) throw new NotFoundException("Room not found")
    if (room.ownerId !== userId) throw new ForbiddenException("Not the owner of the room")

    return room
  }

  async assertAllMembersHaveCharacters(roomId: string, gameData: GameData): Promise<void> {
    const partialRoomUsers = await this.getRoomUsersId(roomId)
    const playersId = gameData.gameState.players.map((player) => player.id)

    for (const roomUserId of partialRoomUsers) {
      if (!playersId.includes(roomUserId.userId))
        throw new ConflictException("Not all users created players")
    }
  }

  assertHasRightToActInCombat(userId: string, gameData: GameData): void {
    const combat = gameData.gameState.combat
    // enemy turn so skip
    if (
      combat &&
      !gameData.gameState.players.some((player) => player.id === combat.activeCreatureId)
    )
      return
    if (combat && combat.activeCreatureId !== userId)
      throw new ConflictException(`It's not your turn`)
  }

  async getRoomDetails(userId: string, roomId: string): Promise<RoomDetailsResponse> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)
    await this.assertRoomMember(userId, roomId)

    const room = await this.roomRepository.findOne({
      where: { id: roomId },
    })
    if (!room) throw new NotFoundException("Room not found")

    const roomMembers = await this.roomMemberRepository.find({
      where: { roomId },
      select: { userId: true },
      order: { joinedAt: "ASC", userId: "ASC" },
    })
    const gameState = safeParseData(room.gameState, GameStateSchema, `(room with id ${roomId})`)
    const history = safeParseData(room.history, HistorySchema, `(room with id ${roomId})`)
    return {
      room: {
        id: room.id,
        name: room.name,
        ownerId: room.ownerId,
        hasGameStarted: room.hasGameStarted,
        setting: room.setting,
        members: roomMembers.map((member) => ({ userId: member.userId })),
        game: mapGameView(gameState),
      },
      log: mapGameLog({
        summary: room.summary,
        history,
      }),
    }
  }

  async deleteAllOwnedRoomsForUser(userId: string): Promise<void> {
    await this.roomRepository.delete({ ownerId: userId })
  }

  async getAllParticipatedRoomIdsForUser(userId: string): Promise<string[]> {
    return (
      await this.roomMemberRepository.find({
        where: { userId, room: { ownerId: Not(userId) } },
        select: { roomId: true },
      })
    ).map((roomMember) => roomMember.roomId)
  }

  private async getRoomUsersId(roomId: string): Promise<Pick<RoomMember, "userId">[]> {
    const roomMembers = await this.roomMemberRepository.find({
      where: { roomId },
      select: { userId: true },
    })
    if (!roomMembers.length) throw new NotFoundException("Room members not found")

    return roomMembers
  }
}
