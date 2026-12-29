import { test } from "node:test"
import assert from "node:assert/strict"
import { GameLogSchema } from "@dnd/shared"
import { createInitialState } from "../../../engine/initialState.js"
import type { StoryMessage } from "../../../model/types.js"
import type { GameData } from "../../../types.js"
import { mapGameLog } from "./game-log.mapper.js"

function createGameData(history: StoryMessage[], summary = ""): GameData {
  return { gameState: createInitialState(), history, summary, setting: "Dark forest" }
}

function createHistory(): StoryMessage[] {
  return [
    { messageType: "game_start" },
    { messageType: "model_text", text: "You enter a cave" },
    {
      messageType: "player_text",
      characterId: "player-1",
      characterName: "Mira",
      text: "I look around",
    },
    { messageType: "tool_calls", calls: [{ name: "roll_check", args: { dc: 15 } }] },
    {
      messageType: "tool_results",
      results: [
        { isOk: true, tool: "roll_check", args: { dc: 15 }, event: { total: 9 } },
        { isOk: false, tool: "attack", errorText: "Secret error" },
      ],
    },
    { messageType: "model_text", text: "You see nothing" },
    { messageType: "character_left", characterName: "Mira" },
    {
      messageType: "player_text",
      characterId: "player-2",
      characterName: "Boris",
      text: "I light a torch",
    },
  ]
}

test("mapGameLog: only player and master texts are left, in the same order", () => {
  assert.deepEqual(mapGameLog(createGameData(createHistory())).messages, [
    { messageType: "model_text", text: "You enter a cave" },
    {
      messageType: "player_text",
      characterId: "player-1",
      characterName: "Mira",
      text: "I look around",
    },
    { messageType: "model_text", text: "You see nothing" },
    {
      messageType: "player_text",
      characterId: "player-2",
      characterName: "Boris",
      text: "I light a torch",
    },
  ])
})

test("mapGameLog: the summary is passed as is and nothing else from the game data is exposed", () => {
  assert.deepEqual(mapGameLog(createGameData([], "The heroes met in a tavern")), {
    summary: "The heroes met in a tavern",
    messages: [],
  })
})

test("mapGameLog: an empty game gives an empty summary and no messages", () => {
  assert.deepEqual(mapGameLog(createGameData([])), { summary: "", messages: [] })
})

test("mapGameLog: an unknown message type is rejected instead of being exposed", () => {
  const unknown = { messageType: "secret_note", text: "The innkeeper is a spy" }

  assert.throws(() => mapGameLog(createGameData([unknown as unknown as StoryMessage])))
})

test("mapGameLog: the source history is not changed", () => {
  const gameData = createGameData(createHistory())
  mapGameLog(gameData)

  assert.deepEqual(gameData.history, createHistory())
})

test("mapGameLog: the log matches GameLogSchema without extra fields", () => {
  const log = mapGameLog(createGameData(createHistory(), "Summary"))

  // parse drops unknown keys, so equality means that there are none
  assert.deepEqual(GameLogSchema.parse(log), log)
})

test("GameLogSchema: a player message requires the author's id and name, a master message does not", () => {
  const parse = (message: unknown) =>
    GameLogSchema.safeParse({ summary: "", messages: [message] }).success

  assert.equal(parse({ messageType: "player_text", characterName: "Mira", text: "Hi" }), false)
  assert.equal(parse({ messageType: "player_text", characterId: "player-9", text: "Hi" }), false)
  assert.equal(
    parse({
      messageType: "player_text",
      characterId: "player-1",
      characterName: "Mira",
      text: "Hi",
    }),
    true,
  )
  assert.equal(parse({ messageType: "model_text", text: "Hi" }), true)
})
