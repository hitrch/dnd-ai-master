import "reflect-metadata"
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { Logger } from "@nestjs/common"
import type { CharacterTemplateData } from "@dnd/shared"
import { FindOperator, type DataSource, type Repository } from "typeorm"
import { addCharacterToState, createInitialState } from "../../engine/initialState.js"
import type { StoryMessage } from "../../model/types.js"
import type { GameData } from "../../types.js"
import type { UsersService } from "../users/users.service.js"
import type { RoomMember } from "./entities/room-member.entity.js"
import type { Room } from "./entities/room.entity.js"
import { MembersService } from "./services/members.service.js"
import { RoomsService } from "./services/rooms.service.js"
import { PostgresGameStore } from "./store/postgres-game-store.js"

const bannedId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const friendId = "9f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a22"
const ownRoom = "11111111-1111-4111-8111-111111111111"
const lobby = "22222222-2222-4222-8222-222222222222"
const startedRoom = "33333333-3333-4333-8333-333333333333"
const foreignRoom = "44444444-4444-4444-8444-444444444444"

const template: CharacterTemplateData = {
  maxHp: 12,
  armorClass: 16,
  initiativeModifier: 1,
  money: 15,
  skills: {},
  inventory: [],
}

type StoredRoom = GameData & { id: string; ownerId: string; hasGameStarted: boolean }

function storedRoom(id: string, ownerId: string, hasGameStarted: boolean): StoredRoom {
  const gameState = addCharacterToState(createInitialState(), template, {
    userId: bannedId,
    name: "Борин",
    appearance: "",
  })
  assert.ok(gameState)
  const history: StoryMessage[] = hasGameStarted ? [{ messageType: "game_start" }] : []
  return { id, ownerId, hasGameStarted, gameState, history, summary: "", setting: null }
}

// Real services and the real store over several fake rooms; the user is already soft-deleted
function createService(t: TestContext, options: { failOwned?: boolean; failList?: boolean } = {}) {
  const logs: string[] = []
  t.mock.method(Logger.prototype, "error", (...args: unknown[]) => {
    logs.push(args.map(String).join(" "))
  })
  const rooms = new Map(
    [
      storedRoom(ownRoom, bannedId, true),
      storedRoom(lobby, friendId, false),
      storedRoom(startedRoom, friendId, true),
      storedRoom(foreignRoom, friendId, true),
    ].map((room) => [room.id, room]),
  )
  let members = [
    { roomId: ownRoom, userId: bannedId },
    { roomId: ownRoom, userId: friendId },
    { roomId: lobby, userId: bannedId },
    { roomId: lobby, userId: friendId },
    { roomId: startedRoom, userId: bannedId },
    { roomId: startedRoom, userId: friendId },
    { roomId: foreignRoom, userId: friendId },
  ]
  const isMember = (roomId: string, userId: string) =>
    members.some((member) => member.roomId === roomId && member.userId === userId)

  const roomRepository = {
    exists: async ({ where }: { where: { id: string } }) => rooms.has(where.id),
    findOne: async ({ where }: { where: { id: string } }) =>
      structuredClone(rooms.get(where.id) ?? null),
    update: async (id: string, data: Partial<GameData>) => {
      Object.assign(rooms.get(id)!, structuredClone(data))
      return { affected: 1 }
    },
    delete: async (where: { ownerId?: string }) => {
      assert.deepEqual(where, { ownerId: bannedId }, "one delete by the owner")
      if (options.failOwned) throw new Error("own rooms failure")
      for (const room of [...rooms.values()])
        if (room.ownerId === where.ownerId) rooms.delete(room.id)
      members = members.filter((member) => rooms.has(member.roomId)) // ON DELETE CASCADE
      return { affected: 1 }
    },
  }
  type MemberWhere = { userId: string; room?: { ownerId?: unknown } }
  const memberRepository = {
    exists: async ({ where }: { where: { roomId: string; userId: string } }) =>
      isMember(where.roomId, where.userId),
    find: async ({ where }: { where: MemberWhere }) => {
      if (options.failList) throw new Error("list failure")
      const owner = where.room?.ownerId
      return members
        .filter((member) => member.userId === where.userId)
        .map((member) => ({ ...member, room: rooms.get(member.roomId)! }))
        .filter(
          ({ room }) =>
            !(owner instanceof FindOperator && owner.type === "not") ||
            room.ownerId !== owner.value,
        )
    },
  }
  const manager = {
    getRepository: () => roomRepository,
    delete: async (_entity: unknown, where: { roomId: string; userId: string }) => {
      const before = members.length
      members = members.filter(
        (member) => member.roomId !== where.roomId || member.userId !== where.userId,
      )
      return { affected: before - members.length }
    },
  }
  const dataSource = {
    transaction: (run: (m: typeof manager) => Promise<unknown>) => run(manager),
  } as unknown as DataSource
  const usersService = { findUserById: async () => null } as unknown as UsersService

  const roomRepo = roomRepository as unknown as Repository<Room>
  const store = new PostgresGameStore(roomRepo, dataSource)
  const roomsService = new RoomsService(
    dataSource,
    usersService,
    memberRepository as unknown as Repository<RoomMember>,
    roomRepo,
  )
  const service = new MembersService(store, usersService, roomsService, roomRepo)
  return { service, store, rooms, logs, isMember }
}

test("removeUserFromAllRooms: own rooms are deleted, other rooms are left, the rest is untouched", async (t) => {
  const { service, rooms, logs, isMember } = createService(t)
  const foreignBefore = structuredClone(rooms.get(foreignRoom))

  await service.removeUserFromAllRooms(bannedId)

  assert.deepEqual([...rooms.keys()], [lobby, startedRoom, foreignRoom])
  for (const roomId of [lobby, startedRoom]) {
    assert.equal(isMember(roomId, bannedId), false)
    assert.equal(isMember(roomId, friendId), true)
    assert.deepEqual(rooms.get(roomId)!.gameState.players, [])
  }
  assert.deepEqual(rooms.get(lobby)!.history, [], "no mark before the start")
  assert.deepEqual(rooms.get(startedRoom)!.history, [
    { messageType: "game_start" },
    { messageType: "character_left", characterName: "Борин" },
  ])
  assert.deepEqual(rooms.get(foreignRoom), foreignBefore)
  assert.deepEqual(logs, [])
})

test("removeUserFromAllRooms: a busy room is skipped and keeps its lock, the others are left", async (t) => {
  const { service, store, logs, isMember } = createService(t)
  await store.startAction(lobby)

  await service.removeUserFromAllRooms(bannedId)

  assert.equal(isMember(lobby, bannedId), true)
  assert.equal(isMember(startedRoom, bannedId), false, "the room after the busy one")
  assert.equal(logs.length, 1)
  await store.cancelAction(lobby) // throws if the lock of the running action was released
})

test("removeUserFromAllRooms: the log names the room and the user", async (t) => {
  const { service, store, logs } = createService(t)
  await store.startAction(lobby)

  await service.removeUserFromAllRooms(bannedId)

  assert.ok(logs[0]?.includes(lobby), "room id")
  assert.ok(logs[0]?.includes(bannedId), "user id")
})

test("removeUserFromAllRooms: own rooms fail -> other rooms are left, the owner stays in their own", async (t) => {
  const { service, rooms, logs, isMember } = createService(t, { failOwned: true })

  await service.removeUserFromAllRooms(bannedId)

  assert.equal(rooms.has(ownRoom), true)
  assert.equal(isMember(ownRoom, bannedId), true, "a room must not lose its owner's membership")
  assert.equal(isMember(lobby, bannedId), false)
  assert.equal(isMember(startedRoom, bannedId), false)
  assert.equal(logs.length, 1)
})

test("removeUserFromAllRooms: the list of rooms fails -> logged, does not throw", async (t) => {
  const { service, rooms, logs } = createService(t, { failList: true })

  await service.removeUserFromAllRooms(bannedId)

  assert.equal(rooms.has(ownRoom), false)
  assert.equal(logs.length, 1)
})
