import type { GameLog, GameLogMessage } from "@dnd/shared"
import type { GameData } from "../../../types.js"

export function mapGameLog(gameData: Pick<GameData, "summary" | "history">): GameLog {
  const messages: GameLogMessage[] = []
  for (const message of gameData.history) {
    switch (message.messageType) {
      case "game_start":
        break
      case "tool_calls":
        break
      case "tool_results":
        break
      case "player_text": {
        messages.push({
          messageType: "player_text",
          characterId: message.characterId,
          characterName: message.characterName,
          text: message.text,
        })
        break
      }
      case "model_text": {
        messages.push({ messageType: "model_text", text: message.text })
        break
      }
      case "character_left": {
        break
      }
      default: {
        const unreachable: never = message
        throw new Error(`Unknown message type: ${JSON.stringify(unreachable)}`)
      }
    }
  }
  return {
    summary: gameData.summary,
    messages,
  }
}
