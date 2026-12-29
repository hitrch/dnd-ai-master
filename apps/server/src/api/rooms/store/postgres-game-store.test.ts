import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import type { DataSource, FindOneOptions, Repository } from "typeorm"
import { createInitialState } from "../../../engine/initialState.js"
import type { GameData } from "../../../types.js"
import { Invitation } from "../entities/invitation.entity.js"
import { Room } from "../entities/room.entity.js"
import { RoomMember } from "../entities/room-member.entity.js"
import { RoomBusyError } from "../../../storage/errors.js"
import { PostgresGameStore } from "./postgres-game-store.js"

const roomId = "11111111-1111-4111-8111-111111111111"
const otherRoomId = "22222222-2222-4222-8222-222222222222"

function storedRow(): Record<string, unknown> {
  return {
    gameState: createInitialState(),
    history: [
      {
        messageType: "player_text",
        text: "Осматриваюсь",
        characterId: "p1",
        characterName: "Арвен",
      },
      { messageType: "model_text", text: "Вокруг тихо." },
    ],
    summary: "Герои пришли в деревню.",
    setting: "Мрачное фэнтези.",
  }
}

type Member = { roomId: string; userId: string }
type Deferred = { promise: Promise<void>; release: () => void }
function deferred(): Deferred {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

// Fake Room repository: rows by id, records every findOne/update call.
// Fake transaction: `steps` is the order of the writes, any error (also of COMMIT itself) rolls everything back.
function createStore(
  options: {
    rows?: Record<string, Record<string, unknown>>
    findError?: Error
    updateError?: Error
    findGate?: Deferred
    invitedRoomIds?: string[]
    members?: Member[]
    deleteError?: Error
    commitError?: Error
    commitGate?: Deferred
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

  const invitations = { roomIds: options.invitedRoomIds ?? [] }
  const steps: string[] = []
  const roomsInTransaction = {
    update: async (id: string, data: Record<string, unknown>) => {
      steps.push("update room")
      return repository.update(id, data)
    },
  }
  const invitationsInTransaction = {
    delete: async (where: { roomId: string }) => {
      steps.push("delete invitations")
      if (options.deleteError) throw options.deleteError
      const kept = invitations.roomIds.filter((id) => id !== where.roomId)
      const affected = invitations.roomIds.length - kept.length
      invitations.roomIds = kept
      return { affected, raw: [] }
    },
  }
  const members = { list: options.members ?? [] }
  const membersInTransaction = {
    delete: async (where: Member) => {
      steps.push("delete member")
      if (options.deleteError) throw options.deleteError
      const kept = members.list.filter(
        (m) => m.roomId !== where.roomId || m.userId !== where.userId,
      )
      const affected = members.list.length - kept.length
      members.list = kept
      return { affected, raw: [] }
    },
  }
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === Room) return roomsInTransaction
      if (entity === Invitation) return invitationsInTransaction
      if (entity === RoomMember) return membersInTransaction
      throw new Error("Unexpected entity in the transaction")
    },
    update: (_entity: unknown, id: string, data: Record<string, unknown>) =>
      roomsInTransaction.update(id, data),
    delete: (entity: unknown, where: Member) =>
      entity === RoomMember
        ? membersInTransaction.delete(where)
        : invitationsInTransaction.delete(where),
  }
  const dataSource = {
    transaction: async (run: (m: typeof manager) => Promise<unknown>) => {
      const before = { rows: { ...rows }, roomIds: invitations.roomIds, members: members.list }
      try {
        const result = await run(manager)
        steps.push("commit")
        if (options.commitGate) await options.commitGate.promise
        if (options.commitError) throw options.commitError
        return result
      } catch (e) {
        for (const id of Object.keys(rows)) delete rows[id]
        Object.assign(rows, before.rows)
        invitations.roomIds = before.roomIds
        members.list = before.members
        throw e
      }
    },
  }

  const store = new PostgresGameStore(
    repository as unknown as Repository<Room>,
    dataSource as unknown as DataSource,
  )
  return { store, rows, finds, updates, invitations, members, steps }
}

function newData(): GameData {
  const gameState = createInitialState()
  gameState.location = { name: "Таверна", description: "Шумно и тепло." }
  return {
    gameState,
    history: [
      {
        messageType: "player_text",
        text: "Захожу в таверну",
        characterId: "p1",
        characterName: "Арвен",
      },
    ],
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

// --- commitGameStart ---

test("commitGameStart: writes the game data, the setting and the started flag", async () => {
  const { store, updates } = createStore()
  await store.startAction(roomId)
  const data = newData()
  await store.commitGameStart(roomId, data)
  assert.deepEqual(updates, [{ id: roomId, data: { ...data, hasGameStarted: true } }])
})

test("commitGameStart: deletes the invitations of this room only", async () => {
  const { store, invitations } = createStore({ invitedRoomIds: [roomId, otherRoomId, roomId] })
  await store.startAction(roomId)
  await store.commitGameStart(roomId, newData())
  assert.deepEqual(invitations.roomIds, [otherRoomId])
})

// acceptInvitation locks the room first, then deletes the invitation: the opposite order here is a deadlock
test("commitGameStart: the room is updated before the invitations, in one transaction", async () => {
  const { store, steps } = createStore({ invitedRoomIds: [roomId] })
  await store.startAction(roomId)
  await store.commitGameStart(roomId, newData())
  assert.deepEqual(steps, ["update room", "delete invitations", "commit"])
})

test("commitGameStart: releases the lock", async () => {
  const { store } = createStore()
  await store.startAction(roomId)
  await store.commitGameStart(roomId, newData())
  await assert.doesNotReject(store.startAction(roomId))
})

test("commitGameStart: the room stays locked until COMMIT is done", async () => {
  const commitGate = deferred()
  const { store, steps } = createStore({ commitGate })
  await store.startAction(roomId)
  const commit = store.commitGameStart(roomId, newData())
  while (!steps.includes("commit")) await new Promise((resolve) => setImmediate(resolve))
  try {
    await assert.rejects(store.startAction(roomId), RoomBusyError)
  } finally {
    commitGate.release()
    await commit
  }
})

test("commitGameStart: any failure — the same error goes up, rolled back, the lock stays for cancel", async () => {
  const failure = new Error("connection lost")
  for (const key of ["updateError", "deleteError", "commitError"] as const) {
    const { store, rows, invitations } = createStore({ [key]: failure, invitedRoomIds: [roomId] })
    await store.startAction(roomId)
    await assert.rejects(store.commitGameStart(roomId, newData()), (e) => e === failure, key)
    assert.deepEqual(rows[roomId], storedRow(), key)
    assert.deepEqual(invitations.roomIds, [roomId], key)
    await assert.doesNotReject(store.cancelAction(roomId), key)
  }
})

test("commitGameStart: room deleted during the action — error, the lock stays for cancel", async () => {
  const { store, rows } = createStore()
  await store.startAction(roomId)
  delete rows[roomId]
  await assert.rejects(store.commitGameStart(roomId, newData()), /no rows affected/)
  await assert.doesNotReject(store.cancelAction(roomId))
})

test("commitGameStart: no setting — error before the database, the lock stays for cancel", async () => {
  const { store, steps } = createStore()
  await store.startAction(roomId)
  await assert.rejects(store.commitGameStart(roomId, { ...newData(), setting: null }), /setting/)
  assert.deepEqual(steps, [])
  await assert.doesNotReject(store.cancelAction(roomId))
})

test("commitGameStart: without an active action — rejected, nothing is written", async () => {
  const { store, steps } = createStore()
  await assert.rejects(store.commitGameStart(roomId, newData()), /no active action/)
  assert.deepEqual(steps, [])
})

// --- commitMemberLeave ---

const leaving: Member = { roomId, userId: "u1" }
const staying: Member = { roomId, userId: "u2" }
const inOtherRoom: Member = { roomId: otherRoomId, userId: "u1" }

test("commitMemberLeave: writes gameState, history and summary, not the setting or the started flag", async () => {
  const { store, updates } = createStore({ members: [leaving] })
  await store.startAction(roomId)
  const data = newData()
  await store.commitMemberLeave(roomId, "u1", data)
  assert.deepEqual(updates, [
    {
      id: roomId,
      data: { gameState: data.gameState, history: data.history, summary: data.summary },
    },
  ])
})

test("commitMemberLeave: deletes only this user from only this room", async () => {
  const { store, members } = createStore({ members: [leaving, staying, inOtherRoom] })
  await store.startAction(roomId)
  await store.commitMemberLeave(roomId, "u1", newData())
  assert.deepEqual(members.list, [staying, inOtherRoom])
})

// acceptInvitation locks the room first, then touches the members: the same order here
test("commitMemberLeave: the room is updated before the member, in one transaction", async () => {
  const { store, steps } = createStore({ members: [leaving] })
  await store.startAction(roomId)
  await store.commitMemberLeave(roomId, "u1", newData())
  assert.deepEqual(steps, ["update room", "delete member", "commit"])
})

test("commitMemberLeave: the room stays locked until COMMIT is done, then it is free", async () => {
  const commitGate = deferred()
  const { store, steps } = createStore({ commitGate, members: [leaving] })
  await store.startAction(roomId)
  const commit = store.commitMemberLeave(roomId, "u1", newData())
  while (!steps.includes("commit")) await new Promise((resolve) => setImmediate(resolve))
  try {
    await assert.rejects(store.startAction(roomId), RoomBusyError)
  } finally {
    commitGate.release()
    await commit
  }
  await assert.doesNotReject(store.startAction(roomId))
})

test("commitMemberLeave: any failure — the same error goes up, rolled back, the lock stays for cancel", async () => {
  const failure = new Error("connection lost")
  for (const key of ["updateError", "deleteError", "commitError"] as const) {
    const { store, rows, members } = createStore({ [key]: failure, members: [leaving] })
    await store.startAction(roomId)
    await assert.rejects(
      store.commitMemberLeave(roomId, "u1", newData()),
      (e) => e === failure,
      key,
    )
    assert.deepEqual(rows[roomId], storedRow(), key)
    assert.deepEqual(members.list, [leaving], key)
    await assert.doesNotReject(store.cancelAction(roomId), key)
  }
})

test("commitMemberLeave: not a member — error, the room is rolled back, the lock stays for cancel", async () => {
  const { store, rows } = createStore({ members: [staying] })
  await store.startAction(roomId)
  await assert.rejects(store.commitMemberLeave(roomId, "u1", newData()), /u1/)
  assert.deepEqual(rows[roomId], storedRow())
  await assert.doesNotReject(store.cancelAction(roomId))
})

test("commitMemberLeave: room deleted during the action — error, the lock stays for cancel", async () => {
  const { store, rows } = createStore({ members: [leaving] })
  await store.startAction(roomId)
  delete rows[roomId]
  await assert.rejects(store.commitMemberLeave(roomId, "u1", newData()), /no rows affected/)
  await assert.doesNotReject(store.cancelAction(roomId))
})

test("commitMemberLeave: without an active action — rejected, nothing is written", async () => {
  const { store, steps } = createStore({ members: [leaving] })
  await assert.rejects(store.commitMemberLeave(roomId, "u1", newData()), /no active action/)
  assert.deepEqual(steps, [])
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
