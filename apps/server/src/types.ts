import type { GameRecord, GameState } from "@dnd/shared"
import type { StoryMessage } from "./model/types.js"

export interface ActionStore {
  startAction: (roomId: string) => Promise<GameData>
  commitAction: (roomId: string, data: GameData) => Promise<void>
  commitGameStart: (roomId: string, data: GameData) => Promise<void>
  cancelAction: (roomId: string) => Promise<void>
}

export type ToolResult =
  ({ isOk: true } & GameRecord) | { isOk: false; tool: string; errorText: string }

export type ToolRunResult = {
  results: ToolResult[]
  state: GameState
}

export type GameData = {
  gameState: GameState
  history: StoryMessage[]
  summary: string
  setting: string | null
}
