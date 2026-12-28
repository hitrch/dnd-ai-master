import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import {
  type InvitationCreateResponse,
  type InvitationResponseItem,
  MAX_MEMBERS_PER_ROOM,
  type RoomCreateBody,
  type RoomResponse,
  type RoomUpdateBody,
  type RoomDetailsResponse,
  GameStateSchema,
} from "@dnd/shared"
import { DataSource, type Repository } from "typeorm"
import { UsersService } from "../../users/users.service.js"
import { Room } from "../entities/room.entity.js"
import { RoomMember } from "../entities/room-member.entity.js"
import { createInitialState } from "../../../engine/initialState.js"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { InjectRepository } from "@nestjs/typeorm"
import { Invitation } from "../entities/invitation.entity.js"
import { processPostgresError } from "../../common/utils/postgres-errors.js"
import { PostgresGameStore } from "../store/postgres-game-store.js"
import { RoomBusyError } from "../../../storage/errors.js"
import type { GameData } from "../../../types.js"
import { mapGameLog } from "../mappers/game-log.mapper.js"
import { mapGameView } from "../mappers/game-view.mapper.js"
import { safeParseData } from "../../../utils.js"
import { HistorySchema } from "../../../model/types.js"

@Injectable()
export class RoomsService {
  private readonly logger = new Logger(RoomsService.name)

  constructor(
    private readonly dataSource: DataSource,
    private readonly usersService: UsersService,
    private readonly postgresGameStore: PostgresGameStore,
    @InjectRepository(RoomMember) private readonly roomMemberRepository: Repository<RoomMember>,
    @InjectRepository(Room) private readonly roomRepository: Repository<Room>,
    @InjectRepository(Invitation) private readonly invitationRepository: Repository<Invitation>,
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

  async inviteToRoom(
    ownerId: string,
    roomId: string,
    targetId: string,
  ): Promise<InvitationCreateResponse> {
    const owner = await this.usersService.findUserById(ownerId)
    if (!owner) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const room = await this.getOwnedRoom(ownerId, roomId)
    if (room.hasGameStarted) throw new ConflictException("The game has already started")

    const target = await this.usersService.findUserById(targetId)
    if (!target) throw new NotFoundException("User not found")

    const isMember = await this.roomMemberRepository.exists({ where: { roomId, userId: targetId } })
    if (isMember) throw new ConflictException("The user is already a member of the room")

    try {
      const createResult = await this.invitationRepository.save({ roomId, userId: targetId })
      return {
        id: createResult.id,
        roomId,
        userId: targetId,
        createdAt: createResult.createdAt.toISOString(),
      }
    } catch (e) {
      throw processPostgresError(
        e,
        this.logger,
        "Failed to create invitation",
        "Invitation already exists",
      )
    }
  }

  async getInvitationsForUserId(userId: string): Promise<InvitationResponseItem[]> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const invitations = await this.invitationRepository.find({
      where: { userId },
      relations: { room: true },
      select: { id: true, room: { id: true, name: true }, createdAt: true },
      order: { createdAt: "DESC", id: "DESC" },
    })
    return invitations.map((invitation) => ({
      id: invitation.id,
      room: {
        id: invitation.room.id,
        name: invitation.room.name,
      },
      createdAt: invitation.createdAt.toISOString(),
    }))
  }

  async acceptInvitation(userId: string, invitationId: string): Promise<RoomResponse> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const invitation = await this.invitationRepository.findOne({
      where: { id: invitationId, userId },
    })
    if (!invitation) throw new NotFoundException("Invitation not found")

    // locking room in store
    try {
      await this.postgresGameStore.startAction(invitation.roomId)
    } catch (e) {
      if (e instanceof RoomBusyError) throw new ConflictException(e.message)
      throw e
    }

    return await this.dataSource
      .transaction(async (manager) => {
        // locking room as it's the shared wanted one
        const room = await manager.findOne(Room, {
          where: { id: invitation.roomId },
          select: { id: true, name: true, createdAt: true, hasGameStarted: true },
          lock: { mode: "pessimistic_write" },
        })
        if (!room) throw new NotFoundException("Room not found")
        if (room.hasGameStarted) throw new ConflictException("The game has already started")

        // delete stays before, so if tried to delete twice, insert won't fail with 23505 -> 500
        const deleteResult = await manager.delete(Invitation, { id: invitationId })
        if (!deleteResult.affected) throw new ConflictException("Invitation is already processed")

        const members = await manager.count(RoomMember, { where: { roomId: invitation.roomId } })
        if (members >= MAX_MEMBERS_PER_ROOM) throw new ConflictException("Room is full")

        await manager.insert(RoomMember, { roomId: invitation.roomId, userId })
        return {
          id: room.id,
          name: room.name,
          createdAt: room.createdAt.toISOString(),
        }
      })
      .finally(async () => {
        await this.postgresGameStore.cancelAction(invitation.roomId)
      })
  }

  async declineInvitation(userId: string, invitationId: string): Promise<void> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const deleteResult = await this.invitationRepository.delete({ id: invitationId, userId })
    if (!deleteResult.affected) throw new NotFoundException("Invitation not found")
  }

  async assertRoomMember(userId: string, roomId: string): Promise<void> {
    const doesRoomExist = await this.roomRepository.exists({
      where: { id: roomId },
    })
    if (!doesRoomExist) throw new NotFoundException("Room not found")

    const doesRoomHaveUser = await this.roomMemberRepository.exists({
      where: { userId, roomId },
    })
    if (!doesRoomHaveUser) throw new ForbiddenException("User is not in the room")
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

  private async getRoomUsersId(roomId: string): Promise<Pick<RoomMember, "userId">[]> {
    const roomMembers = await this.roomMemberRepository.find({
      where: { roomId },
      select: { userId: true },
    })
    if (!roomMembers.length) throw new NotFoundException("Room members not found")

    return roomMembers
  }
}
