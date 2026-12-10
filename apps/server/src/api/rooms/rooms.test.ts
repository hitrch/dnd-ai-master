import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import { RequestMethod, UnauthorizedException } from "@nestjs/common"
import {
  RoomsResponseSchema,
  RoomCreateBodySchema,
  RoomResponseSchema,
  GameStateSchema,
} from "@dnd/shared"
import type { DataSource, EntityManager, EntityTarget, FindManyOptions, Repository } from "typeorm"
import type { UsersService } from "../users/users.service.js"
import type { User } from "../users/user.entity.js"
import { INVALID_ACCESS_TOKEN } from "../auth/guard/guard.types.js"
import { IS_PUBLIC_KEY } from "../auth/guard/public.decorator.js"
import { ZodValidationPipe } from "../common/zod-validation.pipe.js"
import { Room } from "./room.entity.js"
import { RoomMember } from "./room-member.entity.js"
import { RoomsService } from "./rooms.service.js"
import { RoomsController } from "./rooms.controller.js"

const ownerId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const roomId = "11111111-1111-4111-8111-111111111111"
const createdAt = new Date("2026-12-10T12:00:00.000Z")

const owner: User = {
  id: ownerId,
  email: "owner@mail.ru",
  passwordHash: "$argon2id$secret-hash",
  role: "user",
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  deletedAt: null,
}

type Op = [operation: "saveRoom" | "insertMember", data: Record<string, unknown>, manager: unknown]

// Fake DataSource.transaction with rollback over in-memory rooms and members.
// Repositories come only from the transaction's manager; the service gets no other repository.
function createService(options: { user?: User | null; failMember?: boolean } = {}) {
  const rooms: Record<string, unknown>[] = []
  const members: Record<string, unknown>[] = []
  const ops: Op[] = []
  const managers: EntityManager[] = []
  const events: string[] = []
  const lookups: string[] = []

  const dataSource = {
    transaction: async (work: (manager: EntityManager) => Promise<unknown>) => {
      const snapshot = { rooms: rooms.length, members: members.length }
      const manager = {
        getRepository: (entity: EntityTarget<unknown>) => {
          if (entity === Room) {
            return {
              save: async (data: Record<string, unknown>) => {
                ops.push(["saveRoom", data, manager])
                // What Postgres fills in: generated id, CreateDateColumn, column default.
                const row = { ...data, id: roomId, createdAt, hasGameStarted: false, setting: null }
                rooms.push(row)
                return row
              },
            }
          }
          if (entity === RoomMember) {
            return {
              insert: async (data: Record<string, unknown>) => {
                ops.push(["insertMember", data, manager])
                if (options.failMember) throw new Error("connection lost")
                members.push(data)
                return { identifiers: [], generatedMaps: [], raw: [] }
              },
            }
          }
          throw new Error("unexpected repository")
        },
      } as unknown as EntityManager
      managers.push(manager)
      try {
        const result = await work(manager)
        events.push("commit")
        return result
      } catch (error) {
        rooms.length = snapshot.rooms
        members.length = snapshot.members
        events.push("rollback")
        throw error
      }
    },
  } as unknown as DataSource
  const usersService = {
    findUserById: async (id: string) => {
      lookups.push(id)
      return options.user === undefined ? owner : options.user
    },
  } as unknown as UsersService

  return {
    // createRoom works only through the transaction's manager, never through the injected repository.
    service: new RoomsService(dataSource, usersService, {} as Repository<RoomMember>),
    rooms,
    members,
    ops,
    managers,
    events,
    lookups,
  }
}

// --- RoomCreateBodySchema ---

test("RoomCreateBodySchema: trims the name, then checks 1..100", () => {
  assert.deepEqual(RoomCreateBodySchema.parse({ name: "  Таверна  " }), { name: "Таверна" })
  assert.equal(RoomCreateBodySchema.safeParse({ name: "" }).success, false)
  assert.equal(RoomCreateBodySchema.safeParse({ name: "   " }).success, false, "spaces only")
  assert.equal(RoomCreateBodySchema.safeParse({ name: "\t\n" }).success, false, "whitespace only")
  assert.equal(RoomCreateBodySchema.safeParse({ name: "x".repeat(100) }).success, true)
  assert.equal(RoomCreateBodySchema.safeParse({ name: "x".repeat(101) }).success, false)
  assert.equal(
    RoomCreateBodySchema.safeParse({ name: ` ${"x".repeat(100)} ` }).success,
    true,
    "the limit applies after trim",
  )
})

test("RoomCreateBodySchema: name is required and must be a string; other fields are stripped", () => {
  assert.equal(RoomCreateBodySchema.safeParse({}).success, false)
  assert.equal(RoomCreateBodySchema.safeParse({ name: 42 }).success, false)
  assert.equal(RoomCreateBodySchema.safeParse({ name: null }).success, false)
  assert.deepEqual(RoomCreateBodySchema.parse({ name: "Таверна", ownerId: "someone-else" }), {
    name: "Таверна",
  })
})

test("RoomResponseSchema: createdAt is an ISO string, not a Date", () => {
  const valid = { id: roomId, name: "Таверна", createdAt: createdAt.toISOString() }

  assert.equal(RoomResponseSchema.safeParse(valid).success, true)
  assert.equal(RoomResponseSchema.safeParse({ ...valid, createdAt }).success, false)
  assert.equal(RoomResponseSchema.safeParse({ ...valid, id: "abc" }).success, false)
})

// --- RoomsService.createRoom ---

test("RoomsService.createRoom: room and owner membership are written in one transaction", async () => {
  const { service, ops, managers, events, rooms, members } = createService()

  await service.createRoom(ownerId, { name: "Таверна" })

  assert.equal(managers.length, 1, "exactly one transaction")
  assert.deepEqual(
    ops.map(([operation, , manager]) => [operation, manager]),
    [
      ["saveRoom", managers[0]],
      ["insertMember", managers[0]],
    ],
  )
  assert.deepEqual(events, ["commit"])
  assert.equal(rooms.length, 1)
  assert.deepEqual(members, [{ roomId, userId: ownerId }], "the owner is a member of the new room")
})

test("RoomsService.createRoom: the room gets the name, the owner and the initial game state", async () => {
  const { service, ops } = createService()

  await service.createRoom(ownerId, { name: "Таверна" })

  const saved = ops[0]![1]
  assert.equal(saved.name, "Таверна")
  assert.equal(saved.ownerId, ownerId)
  assert.equal(GameStateSchema.safeParse(saved.gameState).success, true)
  assert.deepEqual((saved.gameState as { players: unknown[] }).players, [])
})

test("RoomsService.createRoom: returns exactly id, name, createdAt as the client receives them", async () => {
  const { service } = createService()

  const result = await service.createRoom(ownerId, { name: "Таверна" })

  assert.deepEqual(result, {
    id: roomId,
    name: "Таверна",
    createdAt: "2026-12-10T12:00:00.000Z",
  })
  assert.equal(RoomResponseSchema.safeParse(result).success, true)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, "survives JSON unchanged")
})

test("RoomsService.createRoom: the owner is looked up by the id from the token", async () => {
  const { service, lookups } = createService()

  await service.createRoom(ownerId, { name: "Таверна" })

  assert.deepEqual(lookups, [ownerId])
})

test("RoomsService.createRoom: owner no longer exists -> 401 before any transaction", async () => {
  const { service, managers, ops } = createService({ user: null })

  await assert.rejects(service.createRoom(ownerId, { name: "Таверна" }), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException, "expected UnauthorizedException")
    assert.equal(error.getStatus(), 401)
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.equal(managers.length, 0, "no transaction must be opened")
  assert.deepEqual(ops, [])
})

test("RoomsService.createRoom: membership failing -> error propagates and the room is rolled back", async () => {
  const { service, events, rooms, members } = createService({ failMember: true })

  await assert.rejects(service.createRoom(ownerId, { name: "Таверна" }), /connection lost/)

  assert.deepEqual(events, ["rollback"], "the error must leave the transaction callback")
  assert.equal(rooms.length, 0, "no room without its owner as a member")
  assert.equal(members.length, 0)
})

test("RoomsService.createRoom: two rooms get two separate game states", async () => {
  const { service, ops } = createService()

  await service.createRoom(ownerId, { name: "Первая" })
  await service.createRoom(ownerId, { name: "Вторая" })

  assert.notEqual(ops[0]![1].gameState, ops[2]![1].gameState)
})

// --- RoomsController ---

test("RoomsController.createRoom: POST /rooms, protected by the global guard (no @Public)", () => {
  const handler = RoomsController.prototype.createRoom

  assert.equal(Reflect.getMetadata(PATH_METADATA, RoomsController), "rooms")
  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, RoomsController), undefined)
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, handler), undefined)
})

test("RoomsController.createRoom: the body is validated with RoomCreateBodySchema", () => {
  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "createRoom") as Record<
      string,
      { index: number; pipes: unknown[] }
    >,
  )
  const bodyArg = args.find((arg) => arg.index === 0)

  assert.ok(bodyArg, "the body must be the first argument")
  assert.equal(bodyArg.pipes.length, 1)
  const pipe = bodyArg.pipes[0]
  assert.ok(pipe instanceof ZodValidationPipe)
  assert.deepEqual(pipe.transform({ name: "  Таверна " }), { name: "Таверна" })
  assert.throws(() => pipe.transform({ name: "   " }))
})

test("RoomsController.createRoom: passes the current user and the body, returns the service result", async () => {
  const received: unknown[] = []
  const response = { id: roomId, name: "Таверна", createdAt: createdAt.toISOString() }
  const service = {
    createRoom: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as RoomsService

  const result = await new RoomsController(service).createRoom({ name: "Таверна" }, ownerId)

  assert.deepEqual(received, [[ownerId, { name: "Таверна" }]])
  assert.equal(result, response)
})

// @nestjs/swagger does not export its metadata keys (DECORATORS lives under dist/, closed by "exports").
const API_RESPONSE = "swagger/apiResponse"

test("RoomsController.createRoom: Swagger documents 201, 400 and 401", () => {
  const responses = Reflect.getMetadata(
    API_RESPONSE,
    RoomsController.prototype.createRoom,
  ) as Record<string, unknown>

  assert.deepEqual(Object.keys(responses).sort(), ["201", "400", "401"])
})

// --- GET /rooms ---

const otherRoomId = "22222222-2222-4222-8222-222222222222"

function member(id: string, name: string, created: string): RoomMember {
  return {
    roomId: id,
    userId: ownerId,
    joinedAt: new Date("2026-12-10T13:00:00.000Z"),
    room: {
      id,
      name,
      ownerId: "33333333-3333-4333-8333-333333333333",
      hasGameStarted: false,
      setting: null,
      gameState: { secret: "must not leak" },
      createdAt: new Date(created),
    } as unknown as Room,
  } as RoomMember
}

// Fake RoomMember repository: returns the given rows in the given order (the database sorts)
// and records every find options object.
function listService(options: { user?: User | null; rows?: RoomMember[] } = {}) {
  const finds: FindManyOptions<RoomMember>[] = []
  const repository = {
    find: async (findOptions: FindManyOptions<RoomMember>) => {
      finds.push(findOptions)
      return options.rows ?? []
    },
  } as unknown as Repository<RoomMember>
  const usersService = {
    findUserById: async () => (options.user === undefined ? owner : options.user),
  } as unknown as UsersService
  return { service: new RoomsService({} as DataSource, usersService, repository), finds }
}

test("RoomsService.getRoomsForUserId: room ids, not the member's user id; exactly id, name, createdAt", async () => {
  const { service } = listService({
    rows: [
      member(otherRoomId, "Вторая", "2026-12-10T12:00:00.000Z"),
      member(roomId, "Первая", "2026-12-09T12:00:00.000Z"),
    ],
  })

  const result = await service.getRoomsForUserId(ownerId)

  assert.deepEqual(result, [
    { id: otherRoomId, name: "Вторая", createdAt: "2026-12-10T12:00:00.000Z" },
    { id: roomId, name: "Первая", createdAt: "2026-12-09T12:00:00.000Z" },
  ])
  assert.equal(RoomsResponseSchema.safeParse(result).success, true)
  assert.ok(!JSON.stringify(result).includes("must not leak"), "game state must not leak")
})

test("RoomsService.getRoomsForUserId: searches memberships of the token's user, newest room first, id breaks ties", async () => {
  const { service, finds } = listService()

  await service.getRoomsForUserId(ownerId)

  assert.equal(finds.length, 1, "one query for the whole list")
  const [find] = finds
  assert.deepEqual(find?.where, { userId: ownerId })
  assert.deepEqual(find?.order, { room: { createdAt: "DESC", id: "DESC" } })
  assert.deepEqual(
    Object.keys(find?.order?.room ?? {}),
    ["createdAt", "id"],
    "createdAt is the first key",
  )
})

test("RoomsService.getRoomsForUserId: no memberships -> empty list, not an error", async () => {
  const { service } = listService({ rows: [] })

  assert.deepEqual(await service.getRoomsForUserId(ownerId), [])
})

test("RoomsService.getRoomsForUserId: user no longer exists -> 401 before the room query", async () => {
  const { service, finds } = listService({ user: null })

  await assert.rejects(service.getRoomsForUserId(ownerId), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException, "expected UnauthorizedException")
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.equal(finds.length, 0)
})

test("RoomsResponseSchema: accepts an empty list, rejects a Date createdAt", () => {
  assert.equal(RoomsResponseSchema.safeParse([]).success, true)
  assert.equal(
    RoomsResponseSchema.safeParse([{ id: roomId, name: "Таверна", createdAt }]).success,
    false,
  )
})

test("RoomsController.getRoomsForUserId: GET /rooms, protected, Swagger documents 200 and 401", () => {
  const handler = RoomsController.prototype.getRoomsForUserId

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.GET)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "/")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["200", "401"])
})

test("RoomsController.getRoomsForUserId: passes the current user, returns the service result", async () => {
  const received: unknown[] = []
  const service = {
    getRoomsForUserId: async (...args: unknown[]) => {
      received.push(args)
      return []
    },
  } as unknown as RoomsService

  assert.deepEqual(await new RoomsController(service).getRoomsForUserId(ownerId), [])
  assert.deepEqual(received, [[ownerId]])
})
