import { test } from "node:test"
import assert from "node:assert/strict"
import { GameStateSchema } from "@dnd/shared"
import { GameStateService } from "./gameStateService.js"
import type { GameData } from "../types.js"

const makeState = () =>
  GameStateSchema.parse({
    location: { name: "Подножие башни", description: "Каменная башня, у входа дубовая дверь." },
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
        skills: { stealth: 5, athletics: 1 },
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
        name: "Гоблин-часовой",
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

// What a freshly created room holds
const fresh = (): GameData => ({
  gameState: makeState(),
  history: [],
  summary: "",
  setting: null,
})

test("created room can be read back with the state, an empty history and no summary", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  assert.deepEqual(await service.getRoomById(id), fresh())
})

test("each created room gets a unique id", async () => {
  const service = new GameStateService()
  const a = await service.createRoom(makeState())
  const b = await service.createRoom(makeState())
  assert.notEqual(a, b)
})

test("mutating the read copy does not change the stored data", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())

  const copy = await service.getRoomById(id)
  assert.ok(copy)
  copy.gameState.players[0]!.hp = 0
  copy.gameState.players[0]!.skills.stealth = 99
  copy.history.push({
    messageType: "player_text",
    text: "x",
    characterId: "p1",
    characterName: "Арвен",
  })
  copy.summary = "x"

  assert.deepEqual(await service.getRoomById(id), fresh())
})

test("mutating the input after creation does not change the stored state", async () => {
  const service = new GameStateService()
  const input = makeState()
  const id = await service.createRoom(input)

  input.players[0]!.hp = 0
  input.enemies.pop()

  assert.deepEqual(await service.getRoomById(id), fresh())
})

test("reading an unknown room returns undefined", async () => {
  const service = new GameStateService()
  assert.equal(await service.getRoomById("missing"), undefined)
})

test("deleting an existing room returns true and the room is gone", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  assert.equal(await service.deleteRoomById(id), true)
  assert.equal(await service.getRoomById(id), undefined)
})

test("deleting an unknown room returns false", async () => {
  const service = new GameStateService()
  assert.equal(await service.deleteRoomById("missing"), false)
})

test("deleting one room leaves the others intact", async () => {
  const service = new GameStateService()
  const a = await service.createRoom(makeState())
  const b = await service.createRoom(makeState())
  await service.deleteRoomById(a)
  assert.deepEqual(await service.getRoomById(b), fresh())
})

// --- actions (transaction: start -> commit | cancel) ---

// Data after one action: changed state, history and summary
const damaged = (): GameData => {
  const s = makeState()
  s.enemies[0]!.hp = 3
  return {
    gameState: s,
    history: [
      {
        messageType: "player_text",
        text: "Бью гоблина",
        characterId: "p1",
        characterName: "Арвен",
      },
      { messageType: "model_text", text: "Гоблин ранен" },
    ],
    summary: "Герой пришёл к башне",
    setting: null,
  }
}

test("start returns a draft equal to the current data", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  assert.deepEqual(await service.startAction(id), fresh())
})

test("mutating the draft does not change the stored data", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  const draft = await service.startAction(id)
  draft.gameState.enemies[0]!.hp = 0
  draft.history.push({
    messageType: "player_text",
    text: "x",
    characterId: "p1",
    characterName: "Арвен",
  })
  draft.summary = "x"
  assert.deepEqual(await service.getRoomById(id), fresh())
})

test("start in an unknown room is rejected", async () => {
  const service = new GameStateService()
  await assert.rejects(service.startAction("missing"), /not found/)
})

test("second start while an action is active is rejected", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  await assert.rejects(service.startAction(id), /active action/)
})

test("an active action in one room does not block another room", async () => {
  const service = new GameStateService()
  const a = await service.createRoom(makeState())
  const b = await service.createRoom(makeState())
  await service.startAction(a)
  await assert.doesNotReject(service.startAction(b))
})

test("commit stores the new state, history and summary together", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  await service.commitAction(id, damaged())
  assert.deepEqual(await service.getRoomById(id), damaged())
})

test("commit releases the lock: a new action starts from the committed data", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  await service.commitAction(id, damaged())
  assert.deepEqual(await service.startAction(id), damaged())
})

test("mutating the committed object afterwards does not change the stored data", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  const next = damaged()
  await service.commitAction(id, next)
  next.gameState.enemies[0]!.hp = 0
  next.history.pop()
  next.summary = "x"
  assert.deepEqual(await service.getRoomById(id), damaged())
})

test("cancel keeps the previous data and releases the lock", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  const draft = await service.startAction(id)
  draft.gameState.enemies[0]!.hp = 0
  draft.history.push({
    messageType: "player_text",
    text: "x",
    characterId: "p1",
    characterName: "Арвен",
  })
  draft.summary = "x"
  await service.cancelAction(id)
  assert.deepEqual(await service.getRoomById(id), fresh())
  assert.deepEqual(await service.startAction(id), fresh())
})

test("reading during an action returns the last committed data", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  assert.deepEqual(await service.getRoomById(id), fresh())
})

test("the start of the game stores the data with the setting and releases the room", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  const data = { ...fresh(), setting: "Dark fantasy" }
  await service.commitGameStart(id, data)
  assert.deepEqual(await service.startAction(id), data)
})

test("commit without an active action is rejected and changes nothing", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await assert.rejects(service.commitAction(id, damaged()), /no active action/)
  assert.deepEqual(await service.getRoomById(id), fresh())
})

test("cancel without an active action is rejected", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await assert.rejects(service.cancelAction(id), /no active action/)
})

test("committing the same action twice is rejected", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  await service.commitAction(id, damaged())
  await assert.rejects(service.commitAction(id, fresh()), /no active action/)
  assert.deepEqual(await service.getRoomById(id), damaged())
})

test("commit after the room was deleted is rejected and does not resurrect it", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  await service.deleteRoomById(id)
  await assert.rejects(service.commitAction(id, damaged()), /not found/)
  assert.equal(await service.getRoomById(id), undefined)
})

test("cancel after the room was deleted is rejected and does not resurrect it", async () => {
  const service = new GameStateService()
  const id = await service.createRoom(makeState())
  await service.startAction(id)
  await service.deleteRoomById(id)
  await assert.rejects(service.cancelAction(id), /not found/)
  assert.equal(await service.getRoomById(id), undefined)
})
