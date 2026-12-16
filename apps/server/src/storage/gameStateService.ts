/* eslint-disable @typescript-eslint/require-await -- async only to satisfy ActionStore; this in-memory store is replaced by the TypeORM one in 1.1.8 */
import type { GameState } from "@dnd/shared"
import { randomUUID } from "node:crypto"
import type { ActionStore, GameData } from "../types.js"

export class GameStateService implements ActionStore {
  private readonly rooms: Map<string, { data: GameData; isLocked: boolean }> = new Map()

  async createRoom(gameState: GameState): Promise<string> {
    const id = randomUUID()
    this.rooms.set(id, {
      data: {
        gameState: structuredClone(gameState),
        history: [],
        summary: "",
      },
      isLocked: false,
    })
    return id
  }

  async getRoomById(id: string): Promise<GameData | undefined> {
    return structuredClone(this.rooms.get(id)?.data)
  }

  async deleteRoomById(id: string): Promise<boolean> {
    //todo here delete from db
    return this.rooms.delete(id)
  }

  async startAction(id: string): Promise<GameData> {
    const room = this.rooms.get(id)
    if (!room) throw new Error(`Room with id ${id} not found`)
    if (room.isLocked) throw new Error(`Room with id ${id} has active action`)
    room.isLocked = true
    return structuredClone(room.data)
  }

  async commitAction(id: string, data: GameData): Promise<void> {
    const room = this.rooms.get(id)
    if (!room) throw new Error(`Room with id ${id} not found`)
    if (!room.isLocked) throw new Error(`Room with id ${id} has no active action`)
    this.rooms.set(id, { data: structuredClone(data), isLocked: false })
  }

  async cancelAction(id: string): Promise<void> {
    const room = this.rooms.get(id)
    if (!room) throw new Error(`Room with id ${id} not found`)
    if (!room.isLocked) throw new Error(`Room with id ${id} has no active action`)
    this.rooms.set(id, { data: room.data, isLocked: false })
  }
}
