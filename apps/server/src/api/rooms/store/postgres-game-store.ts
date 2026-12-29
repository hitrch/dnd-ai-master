import type { ActionStore, GameData } from "../../../types.js"
import { InjectRepository } from "@nestjs/typeorm"
import { Room } from "../entities/room.entity.js"
import { type Repository, type QueryDeepPartialEntity, DataSource } from "typeorm"
import { Injectable } from "@nestjs/common"
import { GameStateSchema } from "@dnd/shared"
import { HistorySchema } from "../../../model/types.js"
import { safeParseData } from "../../../utils.js"
import { RoomBusyError } from "../../../storage/errors.js"
import { Invitation } from "../entities/invitation.entity.js"
import { RoomMember } from "../entities/room-member.entity.js"

@Injectable()
export class PostgresGameStore implements ActionStore {
  private readonly lockedRoomIds: Set<string> = new Set()

  constructor(
    @InjectRepository(Room) private readonly roomRepository: Repository<Room>,
    private readonly dataSource: DataSource,
  ) {}

  // Master calls cancelAction only after a successful start, so a failed read must release the lock here
  async startAction(roomId: string): Promise<GameData> {
    if (this.lockedRoomIds.has(roomId))
      throw new RoomBusyError(`Room with id ${roomId} has active action`)

    this.lockedRoomIds.add(roomId)
    try {
      return await this.readGameData(roomId)
    } catch (e) {
      this.lockedRoomIds.delete(roomId)
      throw e
    }
  }

  async commitGameStart(roomId: string, data: GameData): Promise<void> {
    if (!this.lockedRoomIds.has(roomId))
      throw new Error(`Room with id ${roomId} has no active action`)
    if (!data.setting) throw new Error(`Room with id ${roomId} has no setting on start`)

    await this.dataSource.transaction(async (manager) => {
      // The room goes before the invitations, as in acceptInvitation: the opposite order can deadlock with it
      const updateResult = await manager.getRepository(Room).update(roomId, {
        gameState: data.gameState,
        // QueryDeepPartialEntity recurses into jsonb and rejects `unknown` in args/event; the data is already typed
        history: data.history as QueryDeepPartialEntity<Room>["history"],
        summary: data.summary,
        setting: data.setting,
        hasGameStarted: true,
      })
      if (!updateResult.affected)
        throw new Error(`Failed to update room with id ${roomId}: no rows affected`)

      await manager.getRepository(Invitation).delete({ roomId })
    })
    this.lockedRoomIds.delete(roomId)
  }

  async commitMemberLeave(roomId: string, userId: string, data: GameData): Promise<void> {
    if (!this.lockedRoomIds.has(roomId))
      throw new Error(`Room with id ${roomId} has no active action`)

    await this.dataSource.transaction(async (manager) => {
      const updateResult = await manager.getRepository(Room).update(roomId, {
        gameState: data.gameState,
        // QueryDeepPartialEntity recurses into jsonb and rejects `unknown` in args/event; the data is already typed
        history: data.history as QueryDeepPartialEntity<Room>["history"],
        summary: data.summary,
      })
      if (!updateResult.affected)
        throw new Error(`Failed to update room with id ${roomId}: no rows affected`)

      const deleteResult = await manager.delete(RoomMember, { roomId, userId })
      if (!deleteResult.affected)
        throw new Error(`Failed to remove user with id ${userId} from the room`)
    })
    this.lockedRoomIds.delete(roomId)
  }

  // On failure the lock stays: Master calls cancelAction, which releases it
  async commitAction(roomId: string, data: GameData): Promise<void> {
    if (!this.lockedRoomIds.has(roomId))
      throw new Error(`Room with id ${roomId} has no active action`)

    const updateResult = await this.roomRepository.update(roomId, {
      gameState: data.gameState,
      // QueryDeepPartialEntity recurses into jsonb and rejects `unknown` in args/event; the data is already typed
      history: data.history as QueryDeepPartialEntity<Room>["history"],
      summary: data.summary,
    })
    if (!updateResult.affected)
      throw new Error(`Failed to update room with id ${roomId}: no rows affected`)

    this.lockedRoomIds.delete(roomId)
  }

  cancelAction(roomId: string): Promise<void> {
    if (!this.lockedRoomIds.has(roomId)) {
      return Promise.reject(Error(`Room with id ${roomId} has no active action`))
    }

    this.lockedRoomIds.delete(roomId)
    return Promise.resolve()
  }

  private async readGameData(roomId: string): Promise<GameData> {
    const room = await this.roomRepository.findOne({
      where: { id: roomId },
      select: { gameState: true, history: true, summary: true, setting: true },
    })
    if (!room) {
      throw new Error(`Room with id ${roomId} not found`)
    }

    const gameState = safeParseData(room.gameState, GameStateSchema, `roomId ${roomId}`)
    const history = safeParseData(room.history, HistorySchema, `roomId ${roomId}`)
    return {
      gameState,
      history,
      summary: room.summary,
      setting: room.setting,
    }
  }
}
