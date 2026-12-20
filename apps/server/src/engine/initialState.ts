import {
  type CharacterTemplateData,
  type GameState,
  getItemsIdsFromState,
  type Item,
} from "@dnd/shared"
import { generateUniqueIdsForEntities } from "./engine.js"

type additionalCharacterData = {
  userId: string
  name: string
  appearance: string
}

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

export function addCharacterToState(
  state: GameState,
  characterTemplate: CharacterTemplateData,
  additionalCharacterData: additionalCharacterData,
): GameState | null {
  if (state.players.some((p) => p.id === additionalCharacterData.userId)) return null

  const itemIdsFromState: string[] = getItemsIdsFromState(state)
  const inventoryWithIds: Item[] = generateUniqueIdsForEntities(
    characterTemplate.inventory,
    "item",
    itemIdsFromState,
  )
  return {
    ...state,
    players: [
      ...state.players,
      {
        ...characterTemplate,
        inventory: inventoryWithIds,
        name: additionalCharacterData.name,
        appearance: additionalCharacterData.appearance,
        saveRollFails: 0,
        saveRollSuccesses: 0,
        isStabilizedAfterSave: false,
        id: additionalCharacterData.userId,
        hp: characterTemplate.maxHp,
      },
    ],
  }
}
