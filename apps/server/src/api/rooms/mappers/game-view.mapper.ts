import type { GameState, GameStateView } from "@dnd/shared"
import { translateEnemyHpToState } from "../../../engine/engine.js"

export function mapGameView(state: GameState): GameStateView {
  return {
    location: state.location,
    players: state.players,
    combat: state.combat,
    enemies: state.enemies.map((enemy) => ({
      id: enemy.id,
      name: enemy.name,
      health: translateEnemyHpToState(enemy.hp, enemy.maxHp),
    })),
  }
}
