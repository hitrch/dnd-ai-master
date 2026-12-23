import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import type { FindOneOptions, Repository } from "typeorm"
import { createInitialState } from "../../../engine/initialState.js"
import type { GameData } from "../../../types.js"
import type { Room } from "../entities/room.entity.js"
import { RoomBusyError } from "../../../storage/errors.js"
import { PostgresGameStore } from "./postgres-game-store.js"

const roomId = "11111111-1111-4111-8111-111111111111"
const otherRoomId = "22222222-2222-4222-8222-222222222222"

function storedRow(): Record<string, unknown> {
  return {
    gameState: createInitialState(),
    history: [
      { messageType: "player_text", text: "Осматриваюсь" },
      { messageType: "model_text", text: "Вокруг тихо." },
    ],
    summary: "Герои пришли в деревню.",
    setting: "Мрачное фэнтези.",
  }
}

type Deferred = { promise: Promise<void>; release: () => void }
function deferred(): Deferred {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

// Fake Room repository: rows by id, records every findOne/update call.
function createStore(
  options: {
    rows?: Record<string, Record<string, unknown>>
    findError?: Error
    updateError?: Error
    findGate?: Deferred
  } = {},
) {
  const rows = options.rows ?? { [roomId]: storedRow() }
  const finds: FindOneOptions<Room>[] = []
  const updates: { id: unknown; data: Record<string, unknown> }[] = []

  const repository = {
    findOne: async (findOptions: FindOneOptions<Room>) => {
      finds.push(findOptions)
      if (options.findGate) await options.findGate.promise
      if (options.findError) throw options.findError
      const where = findOptions.where as { id: string }
      const row = rows[where.id]
      return row ? structuredClone(row) : null
    },
    update: async (id: string, data: Record<string, unknown>) => {
      updates.push({ id, data })
      if (options.updateError) throw options.updateError
      const exists = Object.hasOwn(rows, id)
      if (exists) rows[id] = { ...rows[id], ...data }
      return { affected: exists ? 1 : 0, raw: [], generatedMaps: [] }
    },
  }

  const store = new PostgresGameStore(repository as unknown as Repository<Room>)
  return { store, rows, finds, updates }
}

function newData(): GameData {
  const gameState = createInitialState()
  gameState.location = { name: "Таверна", description: "Шумно и тепло." }
  return {
    gameState,
    history: [{ messageType: "player_text", text: "Захожу в таверну" }],
    summary: "Новое саммари.",
    setting: "Мрачное фэнтези.",
  }
}

// --- startAction ---

test("startAction: returns state, history, summary and setting from the row", async () => {
  const { store } = createStore()
  const data = await store.startAction(roomId)
  assert.deepEqual(data, storedRow())
})

test("startAction: selects only the game data columns of the room by id", async () => {
  const { store, finds } = createStore()
  await store.startAction(roomId)
  assert.equal(finds.length, 1)
  assert.deepEqual(finds[0]?.where, { id: roomId })
  assert.deepEqual(finds[0]?.select, {
    gameState: true,
    history: true,
    summary: true,
    setting: true,
  })
})

test("startAction: no setting before the game starts — null", async () => {
  const { store } = createStore({ rows: { [roomId]: { ...storedRow(), setting: null } } })
  assert.equal((await store.startAction(roomId)).setting, null)
})

test("startAction: a second start on a locked room is rejected without reading the database", async () => {
  const { store, finds } = createStore()
  await store.startAction(roomId)
  await assert.rejects(store.startAction(roomId), RoomBusyError)
  assert.equal(finds.length, 1)
})

test("startAction: two concurrent starts — the lock is taken before the read, only one wins", async () => {
  const gate = deferred()
  const { store, finds } = createStore({ findGate: gate })
  const first = store.startAction(roomId)
  const second = store.startAction(roomId)
  gate.release()
  const results = await Promise.allSettled([first, second])
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1)
  assert.equal(results.filter((r) => r.status === "rejected").length, 1)
  assert.equal(finds.length, 1)
})

test("startAction: different rooms do not block each other", async () => {
  const { store } = createStore({ rows: { [roomId]: storedRow(), [otherRoomId]: storedRow() } })
  await store.startAction(roomId)
  await assert.doesNotReject(store.startAction(otherRoomId))
})

test("startAction: unknown room — error, and the lock is released", async () => {
  const { store, rows } = createStore({ rows: {} })
  await assert.rejects(store.startAction(roomId), /not found/)
  rows[roomId] = storedRow()
  await assert.doesNotReject(store.startAction(roomId))
})

test("startAction: database failure — the same error goes up, and the lock is released", async () => {
  const failure = new Error("connection lost")
  const { store } = createStore({ findError: failure })
  await assert.rejects(store.startAction(roomId), (e) => e === failure)
  await assert.rejects(store.cancelAction(roomId), /no active action/)
})

test("startAction: broken gameState in the row — validation error, and the lock is released", async () => {
  const row = storedRow()
  row.gameState = { location: 5 }
  const { store, rows } = createStore({ rows: { [roomId]: row } })
  await assert.rejects(store.startAction(roomId), /Validation failed/)
  rows[roomId] = storedRow()
  await assert.doesNotReject(store.startAction(roomId))
})

test("startAction: broken history in the row — validation error, and the lock is released", async () => {
  const row = storedRow()
  row.history = [{ messageType: "unknown_kind", text: "?" }]
  const { store, rows } = createStore({ rows: { [roomId]: row } })
  await assert.rejects(store.startAction(roomId), /Validation failed/)
  rows[roomId] = storedRow()
  await assert.doesNotReject(store.startAction(roomId))
})

test("startAction: the validation error names the room", async () => {
  const row = storedRow()
  row.history = "not an array"
  const { store } = createStore({ rows: { [roomId]: row } })
  await assert.rejects(store.startAction(roomId), (e: Error) => e.message.includes(roomId))
})

// --- commitAction ---

test("commitAction: one update by id with exactly gameState, history and summary, the setting is not written", async () => {
  const { store, updates, finds } = createStore()
  await store.startAction(roomId)
  const data = newData()
  await store.commitAction(roomId, data)
  assert.equal(updates.length, 1)
  assert.equal(updates[0]?.id, roomId)
  assert.deepEqual(updates[0]?.data, {
    gameState: data.gameState,
    history: data.history,
    summary: data.summary,
  })
  assert.equal(finds.length, 1, "commit does not read the room")
})

test("commitAction: releases the lock — the next action can start and sees the written data", async () => {
  const { store } = createStore()
  await store.startAction(roomId)
  const data = newData()
  await store.commitAction(roomId, data)
  const next = await store.startAction(roomId)
  assert.deepEqual(next, data)
})

test("commitAction: without an active action — rejected, nothing is written", async () => {
  const { store, updates } = createStore()
  await assert.rejects(store.commitAction(roomId, newData()), /no active action/)
  assert.equal(updates.length, 0)
})

test("commitAction: twice in a row — the second is rejected", async () => {
  const { store, updates } = createStore()
  await store.startAction(roomId)
  await store.commitAction(roomId, newData())
  await assert.rejects(store.commitAction(roomId, newData()), /no active action/)
  assert.equal(updates.length, 1)
})

test("commitAction: room deleted during the action (no rows affected) — error, the lock stays for cancel", async () => {
  const { store, rows } = createStore()
  await store.startAction(roomId)
  delete rows[roomId]
  await assert.rejects(store.commitAction(roomId, newData()), /no rows affected/)
  await assert.doesNotReject(store.cancelAction(roomId))
})

test("commitAction: database failure — the same error goes up, the lock stays for cancel", async () => {
  const failure = new Error("connection lost")
  const { store } = createStore({ updateError: failure })
  await store.startAction(roomId)
  await assert.rejects(store.commitAction(roomId, newData()), (e) => e === failure)
  await assert.rejects(store.startAction(roomId), RoomBusyError)
  await assert.doesNotReject(store.cancelAction(roomId))
  await assert.doesNotReject(store.startAction(roomId))
})

// --- cancelAction ---

test("cancelAction: releases the lock, nothing is written", async () => {
  const { store, updates } = createStore()
  await store.startAction(roomId)
  await store.cancelAction(roomId)
  assert.equal(updates.length, 0)
  await assert.doesNotReject(store.startAction(roomId))
})

test("cancelAction: without an active action — a rejected promise, not a synchronous throw", async () => {
  const { store } = createStore()
  let result: Promise<void> | undefined
  assert.doesNotThrow(() => {
    result = store.cancelAction(roomId)
  })
  await assert.rejects(result!, /no active action/)
})

test("cancelAction: does not touch the database", async () => {
  const { store, finds, updates } = createStore()
  await store.startAction(roomId)
  await store.cancelAction(roomId)
  assert.equal(finds.length, 1)
  assert.equal(updates.length, 0)
})

test("cancelAction: twice in a row — the second is rejected", async () => {
  const { store } = createStore()
  await store.startAction(roomId)
  await store.cancelAction(roomId)
  await assert.rejects(store.cancelAction(roomId), /no active action/)
})
