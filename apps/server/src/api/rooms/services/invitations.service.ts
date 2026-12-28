import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import { Room } from "../entities/room.entity.js"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { RoomMember } from "../entities/room-member.entity.js"
import { PostgresGameStore } from "../store/postgres-game-store.js"
import { InjectRepository } from "@nestjs/typeorm"
import { Invitation } from "../entities/invitation.entity.js"
import { DataSource, type Repository } from "typeorm"
import { UsersService } from "../../users/users.service.js"
import {
  type InvitationCreateResponse,
  type InvitationResponseItem,
  MAX_MEMBERS_PER_ROOM,
  type RoomResponse,
} from "@dnd/shared"
import { RoomBusyError } from "../../../storage/errors.js"
import { processPostgresError } from "../../common/utils/postgres-errors.js"
import { RoomsService } from "./rooms.service.js"

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name)

  constructor(
    private readonly dataSource: DataSource,
    private readonly usersService: UsersService,
    private readonly roomsService: RoomsService,
    private readonly postgresGameStore: PostgresGameStore,
    @InjectRepository(RoomMember) private readonly roomMemberRepository: Repository<RoomMember>,
    @InjectRepository(Invitation) private readonly invitationRepository: Repository<Invitation>,
  ) {}

  async inviteToRoom(
    ownerId: string,
    roomId: string,
    targetId: string,
  ): Promise<InvitationCreateResponse> {
    const owner = await this.usersService.findUserById(ownerId)
    if (!owner) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    const room = await this.roomsService.getOwnedRoom(ownerId, roomId)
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
}
