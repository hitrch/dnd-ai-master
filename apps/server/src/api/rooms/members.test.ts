import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from "@nestjs/common"
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import type { CharacterTemplateData, GameState } from "@dnd/shared"
import type { DataSource, Repository } from "typeorm"
import { addCharacterToState, createInitialState } from "../../engine/initialState.js"
import type { StoryMessage } from "../../model/types.js"
import type { GameData } from "../../types.js"
import { IS_PUBLIC_KEY } from "../auth/guard/decorators/public.decorator.js"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import type { UsersService } from "../users/users.service.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import { RoomMember } from "./entities/room-member.entity.js"
import { Room } from "./entities/room.entity.js"
import type { CharactersService } from "./services/characters.service.js"
import type { InvitationsService } from "./services/invitations.service.js"
import { MembersService } from "./services/members.service.js"
import type { MessagesService } from "./services/messages.service.js"
import { RoomsService } from "./services/rooms.service.js"
import { PostgresGameStore } from "./store/postgres-game-store.js"

const ownerId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const friendId = "9f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a22"
const strangerId = "af0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a33"
const roomId = "11111111-1111-4111-8111-111111111111"

const template: CharacterTemplateData = {
  maxHp: 12,
  armorClass: 16,
  initiativeModifier: 1,
  money: 15,
  skills: {},
  inventory: [{ kind: "other", name: "Верёвка", description: "15 метров" }],
}
const names: Record<string, string> = { [ownerId]: "Мирра", [friendId]: "Борин" }
const history: StoryMessage[] = [{ messageType: "game_start" }]

function stateWith(...userIds: string[]): GameState {
  return userIds.reduce((state: GameState, userId) => {
    const next = addCharacterToState(state, template, {
      userId,
      name: names[userId]!,
      appearance: "",
    })
    assert.ok(next)
    return next
  }, createInitialState())
}

// Real services and the real store (with its lock) over one fake room with a member list
function createService(
  options: {
    hasUser?: boolean
    deletedUserId?: string
    hasRoom?: boolean
    hasGameStarted?: boolean
    gameState?: GameState
    updateError?: Error
  } = {},
) {
  const db = {
    room: {
      id: roomId,
      ownerId,
      createdAt: new Date(),
      gameState: options.gameState ?? stateWith(ownerId, friendId),
      history: options.hasGameStarted === false ? [] : history,
      summary: "Раньше",
      setting: options.hasGameStarted === false ? null : "Лес",
      hasGameStarted: options.hasGameStarted ?? true,
    },
    hasRoom: options.hasRoom ?? true,
    members: [ownerId, friendId],
  }
  const control = { updateError: options.updateError }

  const usersService = {
    findUserById: async (id: string) =>
      options.hasUser === false || id === options.deletedUserId ? null : { id },
  } as unknown as UsersService
  const roomRepository = {
    exists: async () => db.hasRoom,
    // Like TypeORM: only the selected columns
    findOne: async ({ select }: { select: Record<string, boolean> }) =>
      db.hasRoom
        ? structuredClone(
            Object.fromEntries(Object.entries(db.room).filter(([key]) => select[key])),
          )
        : null,
    update: async (_id: string, data: GameData) => {
      if (control.updateError) throw control.updateError
      Object.assign(db.room, structuredClone(data))
      return { affected: 1 }
    },
    delete: async () => {
      db.hasRoom = false
      return { affected: 1 }
    },
  }
  const memberRepository = {
    exists: async ({ where }: { where: { userId: string } }) => db.members.includes(where.userId),
    delete: async ({ userId }: { userId: string }) => {
      const before = db.members.length
      db.members = db.members.filter((id) => id !== userId)
      return { affected: before - db.members.length }
    },
  }
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === Room) return roomRepository
      if (entity === RoomMember) return memberRepository
      throw new Error("Unexpected entity in the transaction")
    },
    delete: (entity: unknown, where: { userId: string }) => {
      assert.equal(entity, RoomMember)
      return memberRepository.delete(where)
    },
  }
  const dataSource = {
    transaction: (run: (m: typeof manager) => Promise<unknown>) => run(manager),
  } as unknown as DataSource

  const rooms = roomRepository as unknown as Repository<Room>
  const store = new PostgresGameStore(rooms, dataSource)
  const roomsService = new RoomsService(
    dataSource,
    usersService,
    memberRepository as unknown as Repository<RoomMember>,
    rooms,
  )
  const service = new MembersService(store, usersService, roomsService, rooms)
  return { service, store, db, control }
}

// A start succeeds only when nobody holds the room
async function assertRoomIsFree(store: PostgresGameStore) {
  await store.startAction(roomId)
  await store.cancelAction(roomId)
}

test("MembersService.leaveRoom: in a started game the character goes away and the master gets a mark", async () => {
  const { service, store, db } = createService()

  await service.leaveRoom(friendId, roomId)

  assert.deepEqual(db.members, [ownerId])
  assert.deepEqual(
    db.room.gameState.players.map((player) => player.id),
    [ownerId],
  )
  assert.deepEqual(db.room.history, [
    ...history,
    { messageType: "character_left", characterName: "Борин" },
  ])
  assert.equal(db.room.summary, "Раньше")
  await assertRoomIsFree(store)
})

test("MembersService.leaveRoom: before the start the character goes away without a mark", async () => {
  const { service, db } = createService({ hasGameStarted: false })

  await service.leaveRoom(friendId, roomId)

  assert.deepEqual(db.members, [ownerId])
  assert.equal(db.room.gameState.players.length, 1)
  assert.deepEqual(db.room.history, [])
})

test("MembersService.leaveRoom: a member without a character leaves, the state is the same", async () => {
  const gameState = stateWith(ownerId)
  const { service, db } = createService({ hasGameStarted: false, gameState })

  await service.leaveRoom(friendId, roomId)

  assert.deepEqual(db.members, [ownerId])
  assert.deepEqual(db.room.gameState, gameState)
  assert.deepEqual(db.room.history, [])
})

test("MembersService.leaveRoom: leaving on their own turn passes it on", async () => {
  const base = stateWith(ownerId, friendId)
  const gameState: GameState = {
    ...base,
    enemies: [
      {
        id: "enemy-1",
        name: "Гоблин",
        hp: 7,
        maxHp: 7,
        money: 0,
        armorClass: 13,
        inventory: [],
        initiativeModifier: 2,
        skills: {},
      },
    ],
    combat: { order: [friendId, "enemy-1", ownerId], round: 1, activeCreatureId: friendId },
  }
  const { service, db } = createService({ gameState })

  await service.leaveRoom(friendId, roomId)

  assert.deepEqual(db.room.gameState.combat, {
    order: ["enemy-1", ownerId],
    round: 1,
    activeCreatureId: "enemy-1",
  })
})

test("MembersService.leaveRoom: the owner leaves — the whole room is deleted", async () => {
  const { service, db } = createService()
  await service.leaveRoom(ownerId, roomId)
  assert.equal(db.hasRoom, false)
})

test("MembersService.leaveRoom: 401 / 404 / 403 change nothing and leave the room free", async () => {
  const cases = [
    [{ hasUser: false }, friendId, UnauthorizedException],
    [{ hasRoom: false }, friendId, NotFoundException],
    [{}, strangerId, ForbiddenException],
  ] as const

  for (const [options, userId, expected] of cases) {
    const { service, store, db } = createService(options)
    const before = structuredClone(db)
    await assert.rejects(service.leaveRoom(userId, roomId), expected)
    assert.deepEqual(db, before)
    if (db.hasRoom) await assertRoomIsFree(store)
  }
})

test("MembersService.leaveRoom: a busy room is 409 and the running action keeps its lock", async () => {
  const { service, store, db } = createService()
  await store.startAction(roomId)

  await assert.rejects(service.leaveRoom(friendId, roomId), ConflictException)

  assert.deepEqual(db.members, [ownerId, friendId])
  // rejects if the lock was taken away
  await store.cancelAction(roomId)
})

test("MembersService.leaveRoom: left between the check and the lock — 403, one mark only", async () => {
  const { service, store, db } = createService()
  const startAction = store.startAction.bind(store)
  // The other request finishes right before this one takes the room
  store.startAction = async (id) => {
    store.startAction = startAction
    await service.leaveRoom(friendId, roomId)
    return startAction(id)
  }

  await assert.rejects(service.leaveRoom(friendId, roomId), ForbiddenException)

  assert.equal(db.room.history.length, history.length + 1)
  await assertRoomIsFree(store)
})

test("MembersService.leaveRoom: a failed write is not disguised and releases the room", async () => {
  const failure = new Error("connection lost")
  const { service, db, control } = createService({ updateError: failure })

  await assert.rejects(service.leaveRoom(friendId, roomId), failure)
  assert.deepEqual(db.members, [ownerId, friendId])

  control.updateError = undefined
  await service.leaveRoom(friendId, roomId)
  assert.deepEqual(db.members, [ownerId])
})

test("MembersService.kickRoomMember: the member and the character go away, the master gets a mark", async () => {
  const { service, store, db } = createService()

  await service.kickRoomMember(ownerId, friendId, roomId)

  assert.deepEqual(db.members, [ownerId])
  assert.deepEqual(
    db.room.gameState.players.map((player) => player.id),
    [ownerId],
  )
  assert.deepEqual(db.room.history, [
    ...history,
    { messageType: "character_left", characterName: "Борин" },
  ])
  await assertRoomIsFree(store)
})

test("MembersService.kickRoomMember: works before the start, also without a character", async () => {
  const { service, db } = createService({ hasGameStarted: false, gameState: stateWith(ownerId) })
  await service.kickRoomMember(ownerId, friendId, roomId)
  assert.deepEqual(db.members, [ownerId])
  assert.deepEqual(db.room.history, [])
})

test("MembersService.kickRoomMember: a member whose account is deleted can still be kicked", async () => {
  const { service, db } = createService({ deletedUserId: friendId })
  await service.kickRoomMember(ownerId, friendId, roomId)
  assert.deepEqual(db.members, [ownerId])
})

test("MembersService.kickRoomMember: refusals change nothing and leave the room free", async () => {
  const cases = [
    ["deleted owner", { deletedUserId: ownerId }, ownerId, friendId, UnauthorizedException],
    ["no room", { hasRoom: false }, ownerId, friendId, NotFoundException],
    ["not the owner", {}, friendId, ownerId, ForbiddenException],
    // the rights go first: a stranger must not learn who is in the room
    ["not the owner, no such member", {}, friendId, strangerId, ForbiddenException],
    ["the owner kicks themselves", {}, ownerId, ownerId, ForbiddenException],
    ["no such member", {}, ownerId, strangerId, NotFoundException],
  ] as const

  for (const [name, options, askingId, targetId, expected] of cases) {
    const { service, store, db } = createService(options)
    const before = structuredClone(db)
    await assert.rejects(service.kickRoomMember(askingId, targetId, roomId), expected, name)
    assert.deepEqual(db, before, name)
    if (db.hasRoom) await assertRoomIsFree(store)
  }
})

test("MembersService.kickRoomMember: a busy room is 409 and the running action keeps its lock", async () => {
  const { service, store, db } = createService()
  await store.startAction(roomId)
  await assert.rejects(service.kickRoomMember(ownerId, friendId, roomId), ConflictException)
  assert.deepEqual(db.members, [ownerId, friendId])
  await store.cancelAction(roomId)
})

test("RoomsController.leaveRoom: closed POST :id/leave, 204, id validated", () => {
  const handler = RoomsController.prototype.leaveRoom

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/leave")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), HttpStatus.NO_CONTENT)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "leaveRoom") as Record<
      string,
      { data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])
})

test("RoomsController.leaveRoom: Swagger documents 204, 400, 401, 403, 404, 409", () => {
  const responses = Reflect.getMetadata(
    "swagger/apiResponse",
    RoomsController.prototype.leaveRoom,
  ) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["204", "400", "401", "403", "404", "409"])
})

test("RoomsController.kickRoomMember: closed DELETE :id/members/:userId, 204, both ids validated", () => {
  const handler = RoomsController.prototype.kickRoomMember

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.DELETE)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/members/:userId")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), HttpStatus.NO_CONTENT)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "kickRoomMember") as Record<
      string,
      { data: unknown; pipes: unknown[] }
    >,
  )
  for (const name of ["id", "userId"])
    assert.deepEqual(args.find((arg) => arg.data === name)?.pipes, [UuidPipe], name)

  const responses = Reflect.getMetadata("swagger/apiResponse", handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["204", "400", "401", "403", "404", "409"])
})

test("RoomsController.kickRoomMember: passes the owner, the target and the room in that order", async () => {
  const received: unknown[] = []
  const members = {
    kickRoomMember: async (...args: unknown[]) => {
      received.push(args)
    },
  } as unknown as MembersService
  const controller = new RoomsController(
    {} as RoomsService,
    {} as MessagesService,
    {} as CharactersService,
    {} as InvitationsService,
    members,
  )

  assert.equal(await controller.kickRoomMember(ownerId, roomId, friendId), undefined)
  assert.deepEqual(received, [[ownerId, friendId, roomId]])
})

test("RoomsController.leaveRoom: passes user and room, returns no body", async () => {
  const received: unknown[] = []
  const members = {
    leaveRoom: async (...args: unknown[]) => {
      received.push(args)
    },
  } as unknown as MembersService
  const controller = new RoomsController(
    {} as RoomsService,
    {} as MessagesService,
    {} as CharactersService,
    {} as InvitationsService,
    members,
  )

  assert.equal(await controller.leaveRoom(friendId, roomId), undefined)
  assert.deepEqual(received, [[friendId, roomId]])
})
