import { test } from "node:test"
import assert from "node:assert/strict"
import { GameStateSchema } from "@dnd/shared"
import { executeTools } from "../master/master.js"
import { HistorySchema, type StoryMessage } from "./types.js"

const state = GameStateSchema.parse({
  location: { name: "Подножие башни", description: "Каменная башня." },
  worldBook: [],
  players: [
    {
      id: "p1",
      name: "Арвен",
      hp: 12,
      maxHp: 12,
      armorClass: 14,
      money: 0,
      inventory: [],
      skills: { stealth: 5 },
      initiativeModifier: 3,
      saveRollFails: 0,
      saveRollSuccesses: 0,
      isStabilizedAfterSave: false,
      appearance: "Высокий, в сером плаще",
    },
  ],
  enemies: [
    {
      id: "e1",
      name: "Гоблин",
      hp: 7,
      maxHp: 7,
      armorClass: 15,
      money: 0,
      inventory: [],
      skills: {},
      initiativeModifier: 2,
    },
  ],
  combat: null,
})

// A history as Master builds it: real engine results, one ok and one refused
function realHistory(): StoryMessage[] {
  const { results } = executeTools(
    [
      { name: "apply_damage", args: { targetId: "e1", diceCount: 1, diceSides: 4, bonus: 0 } },
      { name: "apply_damage", args: { targetId: "ghost", diceCount: 1, diceSides: 4, bonus: 0 } },
    ],
    state,
    () => 0.5,
  )
  return [
    { messageType: "player_text", text: "Бью гоблина", characterId: "p1", characterName: "Арвен" },
    {
      messageType: "tool_calls",
      calls: [
        { name: "apply_damage", args: { targetId: "e1" }, signature: "sig" },
        { name: "apply_damage", args: { targetId: "ghost" } },
      ],
    },
    { messageType: "tool_results", results },
    { messageType: "model_text", text: "Гоблин ранен" },
  ]
}

// What comes back from a jsonb column: a JSON round trip
const fromDb = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

const rejects = (value: unknown) => assert.equal(HistorySchema.safeParse(value).success, false)

test("HistorySchema: a real history survives the database round trip unchanged", () => {
  const history = realHistory()
  // the engine refused the second call, so both result branches are covered
  const results = history[2]!
  assert.ok(results.messageType === "tool_results")
  assert.deepEqual(
    results.results.map((r) => r.isOk),
    [true, false],
  )

  assert.deepEqual(HistorySchema.parse(fromDb(history)), fromDb(history))
})

test("HistorySchema: an empty history is valid", () => {
  assert.deepEqual(HistorySchema.parse([]), [])
})

test("HistorySchema: the start of the game is a mark without a text", () => {
  assert.deepEqual(HistorySchema.parse([{ messageType: "game_start" }]), [
    { messageType: "game_start" },
  ])
})

test("HistorySchema: a call without a signature gets no signature key", () => {
  const [message] = HistorySchema.parse([
    { messageType: "tool_calls", calls: [{ name: "roll_check", args: {} }] },
  ])
  assert.ok(message?.messageType === "tool_calls")
  assert.equal(Object.hasOwn(message.calls[0], "signature"), false)
})

test("HistorySchema: not an array is rejected", () => {
  rejects({ messageType: "player_text", text: "x" })
  rejects(null)
  rejects("[]")
})

test("HistorySchema: an unknown message type is rejected", () => {
  rejects([{ messageType: "system", text: "x" }])
  rejects([{ text: "x" }])
})

test("HistorySchema: text messages need a string text", () => {
  rejects([{ messageType: "player_text", characterId: "p1", characterName: "Арвен" }])
  rejects([{ messageType: "model_text", text: 1 }])
})

test("HistorySchema: a player's message needs its author's id and name", () => {
  rejects([{ messageType: "player_text", text: "x", characterName: "Арвен" }])
  rejects([{ messageType: "player_text", text: "x", characterId: "p1" }])
})

test("HistorySchema: the mark of a left character needs the name", () => {
  const mark = { messageType: "character_left", characterName: "Гром" }
  assert.deepEqual(HistorySchema.parse([mark]), [mark])
  rejects([{ messageType: "character_left" }])
})

test("HistorySchema: tool_calls needs at least one well-formed call", () => {
  rejects([{ messageType: "tool_calls", calls: [] }])
  rejects([{ messageType: "tool_calls" }])
  rejects([{ messageType: "tool_calls", calls: [{ args: {} }] }])
  rejects([{ messageType: "tool_calls", calls: [{ name: "x", args: "{}" }] }])
  rejects([{ messageType: "tool_calls", calls: [{ name: "x", args: {}, signature: 1 }] }])
})

test("HistorySchema: several calls are accepted", () => {
  const calls = [
    { name: "a", args: {} },
    { name: "b", args: { x: 1 } },
    { name: "c", args: {} },
  ]
  const [message] = HistorySchema.parse([{ messageType: "tool_calls", calls }])
  assert.ok(message?.messageType === "tool_calls")
  assert.deepEqual(message.calls, calls)
})

test("HistorySchema: tool results are checked by their envelope", () => {
  const ok = { isOk: true, tool: "x", args: {}, event: {} }
  const failed = { isOk: false, tool: "x", errorText: "no" }
  assert.doesNotThrow(() =>
    HistorySchema.parse([{ messageType: "tool_results", results: [ok, failed] }]),
  )

  const results = (r: unknown) => [{ messageType: "tool_results", results: [r] }]
  rejects([{ messageType: "tool_results", results: ok }])
  rejects(results({ ...ok, event: null }))
  rejects(results({ ...ok, event: "hit" }))
  rejects(results({ ...ok, args: undefined }))
  rejects(results({ isOk: true, tool: "x", errorText: "no" }))
  rejects(results({ isOk: false, tool: "x" }))
  rejects(results({ ...failed, isOk: "false" }))
  rejects(results({ ...ok, tool: undefined }))
})

test("HistorySchema: the event is opaque, its fields are not checked", () => {
  const event = { damage: { hpBefore: "seven" }, anything: [1, 2] }
  const [message] = HistorySchema.parse([
    { messageType: "tool_results", results: [{ isOk: true, tool: "x", args: {}, event }] },
  ])
  assert.ok(message?.messageType === "tool_results")
  const result = message.results[0]!
  assert.ok(result.isOk)
  assert.deepEqual(result.event, event)
})
