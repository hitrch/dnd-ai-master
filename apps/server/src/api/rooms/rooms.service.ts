import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import { type RoomCreateBody, type RoomResponse, type RoomUpdateBody } from "@dnd/shared"
import { DataSource, type Repository } from "typeorm"
import { UsersService } from "../users/users.service.js"
import { Room } from "./room.entity.js"
import { RoomMember } from "./room-member.entity.js"
import { createInitialState } from "../../engine/initialState.js"
import { INVALID_ACCESS_TOKEN } from "../auth/guard/guard.types.js"
import { InjectRepository } from "@nestjs/typeorm"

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

  // The room if the user owns it; throws 404 if there is no such room, 403 if the user is not the owner.
  // Only the selected columns are loaded: the return type lists them so that nothing else is read by mistake.
  private async getOwnedRoom(
    userId: string,
    roomId: string,
  ): Promise<Pick<Room, "id" | "ownerId" | "createdAt">> {
    const room = await this.roomRepository.findOne({
      where: { id: roomId },
      select: { id: true, ownerId: true, createdAt: true },
    })
    if (!room) throw new NotFoundException("Room not found")
    if (room.ownerId !== userId) throw new ForbiddenException("Not the owner of the room")

    return room
  }
}
