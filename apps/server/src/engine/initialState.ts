import type { GameState } from "@dnd/shared"

export function createInitialState(): GameState {
  return {
    location: {
      name: "Место сбора",
      description:
        "Тихое место, где искатели приключений собираются перед дорогой. Путь ещё не выбран.",
    },
    worldBook: [],
    players: [],
    enemies: [],
    combat: null,
  }
}
