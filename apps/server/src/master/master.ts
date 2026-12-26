import type { ModelProvider, StoryMessage, ToolCall, ToolDefinition } from "../model/types.js"
import {
  applyDamage,
  applyHeal,
  applyHealingPotion,
  attack,
  changeLocation,
  deathSave,
  deleteItems,
  endCombat,
  endTurn,
  giveItems,
  rollCheck,
  spawnEnemies,
  startCombat,
  transferItems,
  updateWorldBook,
} from "../engine/engine.js"
import type { Rng } from "../engine/engine.js"
import { type Character, ToolArgsSchemas } from "@dnd/shared"
import type { GameState } from "@dnd/shared"
import { isTool } from "../utils.js"
import { toolDefinitions } from "./toolDefinitions.js"
import { modelDefinition } from "./modelDefinition.js"
import type { ActionStore, GameData, ToolResult, ToolRunResult } from "../types.js"
import { z } from "zod"
import { GameAlreadyStartedError } from "../storage/errors.js"

export type SplitHistoryForSummaryResult = {
  messagesToSummarize: StoryMessage[]
  messagesToKeep: StoryMessage[]
}

export function executeTools(tools: ToolCall[], gameState: GameState, rng: Rng): ToolRunResult {
  const results: ToolResult[] = []
  let draft = gameState
  let hasFailed = false
  const fail = (tool: string, errorText: string) => {
    results.push({ isOk: false, tool, errorText })
    hasFailed = true
  }

  for (const call of tools) {
    if (hasFailed) {
      results.push({ isOk: false, tool: call.name, errorText: "skipped: previous call failed" })
      continue
    }

    if (!isTool(call.name)) {
      fail(call.name, `Unknown tool: ${call.name}`)
      continue
    }

    switch (call.name) {
      case "roll_check": {
        const rollCheckArgs = ToolArgsSchemas.roll_check.safeParse(call.args)
        if (!rollCheckArgs.success) {
          fail(call.name, z.prettifyError(rollCheckArgs.error))
          continue
        }

        const rollCheckResult = rollCheck(draft, rollCheckArgs.data, rng)
        if (!rollCheckResult.isOk) {
          fail(call.name, rollCheckResult.errorText)
          continue
        }

        draft = rollCheckResult.state
        results.push({
          isOk: true,
          tool: "roll_check",
          args: rollCheckArgs.data,
          event: rollCheckResult.event,
        })
        break
      }
      case "apply_damage": {
        const applyDamageArgs = ToolArgsSchemas.apply_damage.safeParse(call.args)
        if (!applyDamageArgs.success) {
          fail(call.name, z.prettifyError(applyDamageArgs.error))
          continue
        }

        const applyDamageResult = applyDamage(draft, applyDamageArgs.data, rng)
        if (!applyDamageResult.isOk) {
          fail(call.name, applyDamageResult.errorText)
          continue
        }

        draft = applyDamageResult.state
        results.push({
          isOk: true,
          tool: "apply_damage",
          args: applyDamageArgs.data,
          event: applyDamageResult.event,
        })
        break
      }
      case "attack": {
        const attackArgs = ToolArgsSchemas.attack.safeParse(call.args)
        if (!attackArgs.success) {
          fail(call.name, z.prettifyError(attackArgs.error))
          continue
        }

        const attackResult = attack(draft, attackArgs.data, rng)
        if (!attackResult.isOk) {
          fail(call.name, attackResult.errorText)
          continue
        }

        draft = attackResult.state
        results.push({
          isOk: true,
          tool: "attack",
          args: attackArgs.data,
          event: attackResult.event,
        })
        break
      }
      case "death_save": {
        const deathSaveArgs = ToolArgsSchemas.death_save.safeParse(call.args)
        if (!deathSaveArgs.success) {
          fail(call.name, z.prettifyError(deathSaveArgs.error))
          continue
        }

        const deathSaveResult = deathSave(draft, deathSaveArgs.data, rng)
        if (!deathSaveResult.isOk) {
          fail(call.name, deathSaveResult.errorText)
          continue
        }

        draft = deathSaveResult.state
        results.push({
          isOk: true,
          tool: "death_save",
          args: deathSaveArgs.data,
          event: deathSaveResult.event,
        })
        break
      }
      case "apply_heal": {
        const applyHealArgs = ToolArgsSchemas.apply_heal.safeParse(call.args)
        if (!applyHealArgs.success) {
          fail(call.name, z.prettifyError(applyHealArgs.error))
          continue
        }

        const applyHealResult = applyHeal(draft, applyHealArgs.data, rng)
        if (!applyHealResult.isOk) {
          fail(call.name, applyHealResult.errorText)
          continue
        }

        draft = applyHealResult.state
        results.push({
          isOk: true,
          tool: "apply_heal",
          args: applyHealArgs.data,
          event: applyHealResult.event,
        })
        break
      }
      case "start_combat": {
        const startCombatArgs = ToolArgsSchemas.start_combat.safeParse(call.args)
        if (!startCombatArgs.success) {
          fail(call.name, z.prettifyError(startCombatArgs.error))
          continue
        }

        const startCombatResult = startCombat(draft, startCombatArgs.data, rng)
        if (!startCombatResult.isOk) {
          fail(call.name, startCombatResult.errorText)
          continue
        }

        draft = startCombatResult.state
        results.push({
          isOk: true,
          tool: "start_combat",
          args: startCombatArgs.data,
          event: startCombatResult.event,
        })
        break
      }
      case "end_combat": {
        const endCombatArgs = ToolArgsSchemas.end_combat.safeParse(call.args)
        if (!endCombatArgs.success) {
          fail(call.name, z.prettifyError(endCombatArgs.error))
          continue
        }

        const endCombatResult = endCombat(draft)
        if (!endCombatResult.isOk) {
          fail(call.name, endCombatResult.errorText)
          continue
        }

        draft = endCombatResult.state
        results.push({
          isOk: true,
          tool: "end_combat",
          args: endCombatArgs.data,
          event: endCombatResult.event,
        })
        break
      }
      case "end_turn": {
        const endTurnArgs = ToolArgsSchemas.end_turn.safeParse(call.args)
        if (!endTurnArgs.success) {
          fail(call.name, z.prettifyError(endTurnArgs.error))
          continue
        }

        const endTurnResult = endTurn(draft, endTurnArgs.data, rng)
        if (!endTurnResult.isOk) {
          fail(call.name, endTurnResult.errorText)
          continue
        }
        draft = endTurnResult.state
        results.push({
          isOk: true,
          tool: "end_turn",
          args: endTurnArgs.data,
          event: endTurnResult.event,
        })
        break
      }
      case "apply_healing_potion": {
        const applyHealingPotionArgs = ToolArgsSchemas.apply_healing_potion.safeParse(call.args)
        if (!applyHealingPotionArgs.success) {
          fail(call.name, z.prettifyError(applyHealingPotionArgs.error))
          continue
        }

        const applyHealingPotionResult = applyHealingPotion(draft, applyHealingPotionArgs.data, rng)
        if (!applyHealingPotionResult.isOk) {
          fail(call.name, applyHealingPotionResult.errorText)
          continue
        }

        draft = applyHealingPotionResult.state
        results.push({
          isOk: true,
          tool: "apply_healing_potion",
          args: applyHealingPotionArgs.data,
          event: applyHealingPotionResult.event,
        })
        break
      }
      case "transfer_items": {
        const transferItemsArgs = ToolArgsSchemas.transfer_items.safeParse(call.args)
        if (!transferItemsArgs.success) {
          fail(call.name, z.prettifyError(transferItemsArgs.error))
          continue
        }

        const transferItemsResult = transferItems(draft, transferItemsArgs.data)
        if (!transferItemsResult.isOk) {
          fail(call.name, transferItemsResult.errorText)
          continue
        }

        draft = transferItemsResult.state
        results.push({
          isOk: true,
          tool: "transfer_items",
          args: transferItemsArgs.data,
          event: transferItemsResult.event,
        })
        break
      }
      case "delete_items": {
        const deleteItemsArgs = ToolArgsSchemas.delete_items.safeParse(call.args)
        if (!deleteItemsArgs.success) {
          fail(call.name, z.prettifyError(deleteItemsArgs.error))
          continue
        }

        const deleteItemsResult = deleteItems(draft, deleteItemsArgs.data)
        if (!deleteItemsResult.isOk) {
          fail(call.name, deleteItemsResult.errorText)
          continue
        }

        draft = deleteItemsResult.state
        results.push({
          isOk: true,
          tool: "delete_items",
          args: deleteItemsArgs.data,
          event: deleteItemsResult.event,
        })
        break
      }
      case "give_items": {
        const giveItemsArgs = ToolArgsSchemas.give_items.safeParse(call.args)
        if (!giveItemsArgs.success) {
          fail(call.name, z.prettifyError(giveItemsArgs.error))
          continue
        }

        const giveItemsResult = giveItems(draft, giveItemsArgs.data)
        if (!giveItemsResult.isOk) {
          fail(call.name, giveItemsResult.errorText)
          continue
        }

        draft = giveItemsResult.state
        results.push({
          isOk: true,
          tool: "give_items",
          args: giveItemsArgs.data,
          event: giveItemsResult.event,
        })
        break
      }
      case "spawn_enemies": {
        const spawnEnemiesArgs = ToolArgsSchemas.spawn_enemies.safeParse(call.args)
        if (!spawnEnemiesArgs.success) {
          fail(call.name, z.prettifyError(spawnEnemiesArgs.error))
          continue
        }

        const spawnEnemyResult = spawnEnemies(draft, spawnEnemiesArgs.data)
        if (!spawnEnemyResult.isOk) {
          fail(call.name, spawnEnemyResult.errorText)
          continue
        }

        draft = spawnEnemyResult.state
        results.push({
          isOk: true,
          tool: "spawn_enemies",
          args: spawnEnemiesArgs.data,
          event: spawnEnemyResult.event,
        })
        break
      }
      case "change_location": {
        const changeLocationArgs = ToolArgsSchemas.change_location.safeParse(call.args)
        if (!changeLocationArgs.success) {
          fail(call.name, z.prettifyError(changeLocationArgs.error))
          continue
        }

        const changeLocationResult = changeLocation(draft, changeLocationArgs.data)
        if (!changeLocationResult.isOk) {
          fail(call.name, changeLocationResult.errorText)
          continue
        }

        draft = changeLocationResult.state
        results.push({
          isOk: true,
          tool: "change_location",
          args: changeLocationArgs.data,
          event: changeLocationResult.event,
        })
        break
      }
      case "update_world_book": {
        const updateWorldBookArgs = ToolArgsSchemas.update_world_book.safeParse(call.args)
        if (!updateWorldBookArgs.success) {
          fail(call.name, z.prettifyError(updateWorldBookArgs.error))
          continue
        }

        const updateWorldBookResult = updateWorldBook(draft, updateWorldBookArgs.data)
        if (!updateWorldBookResult.isOk) {
          fail(call.name, updateWorldBookResult.errorText)
          continue
        }

        draft = updateWorldBookResult.state
        results.push({
          isOk: true,
          tool: "update_world_book",
          args: updateWorldBookArgs.data,
          event: updateWorldBookResult.event,
        })
        break
      }
      default: {
        const unreachable: never = call.name
        throw new Error(`Unhandled tool: ${unreachable}`)
      }
    }
  }

  return { state: draft, results }
}

export function findStartOfLastActions(messages: StoryMessage[], actionCount: number) {
  let actionIndex = 0
  let actionsFound = 0

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (!message) throw new Error(`Message index out of bounds: ${i}`)
    if (message.messageType === "player_text" || message.messageType === "game_start") {
      actionsFound++
      actionIndex = i
      if (actionsFound === actionCount) break
    }
  }

  return actionIndex
}

export function compactHistory(
  messages: StoryMessage[],
  actionsToKeepFull: number,
): StoryMessage[] {
  const firstFullActionIndex = findStartOfLastActions(messages, actionsToKeepFull)

  if (firstFullActionIndex) {
    return messages.filter(
      (m, index) =>
        index >= firstFullActionIndex ||
        m.messageType === "player_text" ||
        m.messageType === "model_text" ||
        m.messageType === "game_start",
    )
  }

  return messages
}

export function addAuthorNames(messages: StoryMessage[], characters: Character[]): StoryMessage[] {
  return messages.map((message) => {
    return message.messageType === "player_text"
      ? {
          ...message,
          text:
            `${characters.find((character) => character.id === message.characterId)?.name ?? "Unknown"}: ` +
            message.text,
        }
      : message
  })
}

export function splitHistoryForSummary(
  messages: StoryMessage[],
  actionsToKeepFull: number,
  oldActionsToSummarize: number,
): SplitHistoryForSummaryResult {
  const endOfCompactedMessages = findStartOfLastActions(messages, actionsToKeepFull)
  const messagesToSummarize: StoryMessage[] = messages.slice(0, endOfCompactedMessages)
  let oldActionsCount = 0

  for (const message of messagesToSummarize) {
    if (message.messageType === "player_text" || message.messageType === "game_start") {
      oldActionsCount++
    }
  }

  if (oldActionsCount >= oldActionsToSummarize) {
    return {
      messagesToSummarize,
      messagesToKeep: messages.slice(endOfCompactedMessages),
    }
  }

  return { messagesToSummarize: [], messagesToKeep: messages }
}

export class Master {
  private readonly roomId: string
  private readonly store: ActionStore
  private readonly model: ModelProvider
  private readonly rng: Rng
  private readonly maxRounds: number
  private readonly actionsToKeepFull: number
  private readonly oldActionsToSummarize: number

  constructor(
    store: ActionStore,
    roomId: string,
    model: ModelProvider,
    rng: Rng = Math.random,
    // Max model calls (rounds) per player message; the action is cancelled when exceeded.
    // Not related to combat rounds.
    maxRounds: number = 5,
    // Last n actions will be kept fully, while others compacted
    actionsToKeepFull: number = 2,
    // Once m old (compacted) actions pile up, all of them are folded into the story summary
    oldActionsToSummarize: number = 3,
  ) {
    if (!Number.isInteger(maxRounds) || maxRounds <= 0)
      throw new Error("Max rounds must be an integer greater than 0")
    if (!Number.isInteger(actionsToKeepFull) || actionsToKeepFull <= 0)
      throw new Error("Actions kept full must be an integer greater than 0")
    if (!Number.isInteger(oldActionsToSummarize) || oldActionsToSummarize <= 0)
      throw new Error("Actions to summarize must be an integer greater than 0")

    this.store = store
    this.roomId = roomId
    this.model = model
    this.rng = rng
    this.maxRounds = maxRounds
    this.actionsToKeepFull = actionsToKeepFull
    this.oldActionsToSummarize = oldActionsToSummarize
  }

  async startGame(
    setting: string,
    assertCanStart: (roomId: string, data: GameData) => Promise<void>,
  ): Promise<string> {
    const gameData = await this.store.startAction(this.roomId)
    const messages: StoryMessage[] = [{ messageType: "game_start" }]
    try {
      if (gameData.setting) {
        throw new GameAlreadyStartedError("Game already started")
      }
      await assertCanStart(this.roomId, gameData)

      gameData.setting = setting
      const startingTools = toolDefinitions.filter((tool) => tool.name === "change_location")
      const response = await this.processAction(
        gameData,
        messages,
        startingTools,
        modelDefinition.startInstruction,
      )
      await this.store.commitGameStart(this.roomId, gameData)
      return response
    } catch (e) {
      await this.store.cancelAction(this.roomId)
      throw e
    }
  }

  async handleMessage(
    text: string,
    characterId: string,
    assertCanProcess: (userId: string, data: GameData) => void,
  ): Promise<string> {
    const gameData = await this.store.startAction(this.roomId)
    try {
      if (!gameData.gameState.players.some((character) => character.id === characterId))
        throw new Error(`Character with id ${characterId} not found`)
      assertCanProcess(characterId, gameData)

      const messages: StoryMessage[] = [{ messageType: "player_text", text, characterId }]
      const response = await this.processAction(gameData, messages, toolDefinitions)
      await this.store.commitAction(this.roomId, gameData)
      return response
    } catch (e) {
      await this.store.cancelAction(this.roomId)
      throw e
    }
  }

  private async processAction(
    gameData: GameData,
    messages: StoryMessage[],
    tools: ToolDefinition[],
    startInstruction?: string,
  ): Promise<string> {
    for (let i = 0; i < this.maxRounds; i++) {
      const gameSetting = gameData.setting
        ? `Game takes place in following setting: ${gameData.setting}\n`
        : ""
      const startGameInstruction = startInstruction
        ? `Game start instruction: ${startInstruction}\n`
        : ""
      const instructions =
        modelDefinition.modelInstruction +
        (gameData.summary ? "\n" + "Story so far: " + gameData.summary : "") +
        "\n" +
        gameSetting +
        startGameInstruction +
        "Current game state: " +
        JSON.stringify(gameData.gameState)
      const modelResponse = await this.model.generate(
        addAuthorNames([...gameData.history, ...messages], gameData.gameState.players),
        tools,
        instructions,
      )
      messages.push(modelResponse)
      switch (modelResponse.messageType) {
        case "model_text": {
          gameData.history.push(...messages)
          gameData.history = compactHistory(gameData.history, this.actionsToKeepFull)
          const { messagesToSummarize, messagesToKeep } = splitHistoryForSummary(
            gameData.history,
            this.actionsToKeepFull,
            this.oldActionsToSummarize,
          )

          if (messagesToSummarize.length) {
            try {
              const summarizationModelResponse = await this.model.generate(
                addAuthorNames(messagesToSummarize, gameData.gameState.players),
                [],
                modelDefinition.summaryInstruction + "\n" + `Summary so far: ${gameData.summary}`,
              )
              if (summarizationModelResponse.messageType === "model_text") {
                gameData.summary = summarizationModelResponse.text
                gameData.history = messagesToKeep
              } else {
                throw new Error(
                  `Invalid summarization model response: ${JSON.stringify(summarizationModelResponse)}`,
                )
              }
            } catch (e) {
              console.error("Failed to summarize history", e)
            }
          }

          return modelResponse.text
        }
        case "tool_calls": {
          const executionResult = executeTools(modelResponse.calls, gameData.gameState, this.rng)
          gameData.gameState = executionResult.state
          messages.push({ messageType: "tool_results", results: executionResult.results })
          break
        }
        default: {
          const unreachable: never = modelResponse
          throw new Error(`Invalid model response: ${JSON.stringify(unreachable)}`)
        }
      }
    }
    throw new Error(`Max round reached ${this.maxRounds}`)
  }
}
