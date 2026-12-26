import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common"
import { UsersService } from "../../users/users.service.js"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { RoomsService } from "./rooms.service.js"
import { MODEL } from "../../model/model.module.js"
import type { ModelProvider } from "../../../model/types.js"
import { PostgresGameStore } from "../store/postgres-game-store.js"
import { Master } from "../../../master/master.js"
import { maxRounds } from "../../../setup.js"
import { GameAlreadyStartedError, RoomBusyError } from "../../../storage/errors.js"
import { ModelError } from "../../../model/modelError.js"
import { type GameStartBody } from "@dnd/shared"

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name)

  constructor(
    private readonly usersService: UsersService,
    private readonly roomsService: RoomsService,
    private readonly postgresGameStore: PostgresGameStore,
    @Inject(MODEL) private readonly model: ModelProvider,
  ) {}

  async processMessage(userId: string, roomId: string, message: string): Promise<string> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    await this.roomsService.assertRoomMember(userId, roomId)
    const hasGameStarted = await this.roomsService.hasGameStartedInRoom(roomId)
    if (!hasGameStarted) throw new ConflictException("The game has not yet started")

    const master = new Master(this.postgresGameStore, roomId, this.model, Math.random, maxRounds)
    try {
      return await master.handleMessage(
        message,
        userId,
        this.roomsService.assertHasRightToActInCombat.bind(this.roomsService),
      )
    } catch (e) {
      if (e instanceof RoomBusyError) throw new ConflictException(e.message)
      if (e instanceof ModelError) {
        this.logger.error(e.message)
        throw new ServiceUnavailableException("Game master is temporarily unavailable")
      }
      throw e
    }
  }

  async startGame(userId: string, roomId: string, body: GameStartBody): Promise<string> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)
    const room = await this.roomsService.getOwnedRoom(userId, roomId)
    if (room.hasGameStarted) throw new ConflictException("The game has already started")

    const master = new Master(this.postgresGameStore, roomId, this.model, Math.random, maxRounds)
    try {
      return await master.startGame(
        body.setting,
        this.roomsService.assertAllMembersHaveCharacters.bind(this.roomsService),
      )
    } catch (e) {
      if (e instanceof RoomBusyError) throw new ConflictException(e.message)
      if (e instanceof GameAlreadyStartedError) throw new ConflictException(e.message)
      if (e instanceof ModelError) {
        this.logger.error(e.message)
        throw new ServiceUnavailableException("Game master is temporarily unavailable")
      }
      throw e
    }
  }
}
