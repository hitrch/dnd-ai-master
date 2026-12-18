import { Inject, Injectable, UnauthorizedException } from "@nestjs/common"
import { UsersService } from "../../users/users.service.js"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { RoomsService } from "./rooms.service.js"
import { MODEL } from "../../model/model.module.js"
import type { ModelProvider } from "../../../model/types.js"
import { PostgresGameStore } from "../store/postgres-game-store.js"
import { Master } from "../../../master/master.js"
import { maxRounds } from "../../../setup.js"

@Injectable()
export class MessagesService {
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
    const master = new Master(this.postgresGameStore, roomId, this.model, Math.random, maxRounds)
    return await master.handleMessage(message)
  }
}
