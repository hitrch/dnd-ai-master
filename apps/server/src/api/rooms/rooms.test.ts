import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import {
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from "@nestjs/common"
import {
  RoomsResponseSchema,
  RoomCreateBodySchema,
  RoomNameSchema,
  RoomResponseSchema,
  RoomUpdateBodySchema,
  GameStateSchema,
} from "@dnd/shared"
import type {
  DataSource,
  EntityManager,
  EntityTarget,
  FindManyOptions,
  FindOneOptions,
  FindOptionsWhere,
  Repository,
} from "typeorm"
import { UuidPipe } from "../common/uuid.pipe.js"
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
    // createRoom works only through the transaction's manager, never through the injected repositories.
    service: new RoomsService(
      dataSource,
      usersService,
      {} as Repository<RoomMember>,
      {} as Repository<Room>,
    ),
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
const API_PARAMETERS = "swagger/apiParameters"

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
  return {
    service: new RoomsService({} as DataSource, usersService, repository, {} as Repository<Room>),
    finds,
  }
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

// --- PATCH /rooms/:id ---

const strangerId = "44444444-4444-4444-8444-444444444444"

test("RoomNameSchema: one rule for room names: trim, then 1..100", () => {
  assert.equal(RoomNameSchema.parse("  Таверна  "), "Таверна")
  assert.equal(RoomNameSchema.safeParse("   ").success, false)
  assert.equal(RoomNameSchema.safeParse("x".repeat(100)).success, true)
  assert.equal(RoomNameSchema.safeParse("x".repeat(101)).success, false)
})

test("RoomUpdateBodySchema: same name rule as creation, other fields are stripped", () => {
  assert.deepEqual(RoomUpdateBodySchema.parse({ name: " Пещера ", ownerId: strangerId }), {
    name: "Пещера",
  })
  assert.equal(RoomUpdateBodySchema.safeParse({}).success, false)
  assert.equal(RoomUpdateBodySchema.safeParse({ name: "   " }).success, false)
  assert.equal(RoomUpdateBodySchema.safeParse({ name: "x".repeat(101) }).success, false)
})

type UpdateCall = [where: FindOptionsWhere<Room>, values: Record<string, unknown>]

// Fake Room repository: one stored room (or none); records findOne options and update calls.
function renameService(options: { user?: User | null; room?: Room | null } = {}) {
  const stored =
    options.room === undefined
      ? ({ id: roomId, ownerId, createdAt, name: "Таверна" } as Room)
      : options.room
  const finds: FindOneOptions<Room>[] = []
  const updates: UpdateCall[] = []
  const deletes: FindOptionsWhere<Room>[] = []
  const lookups: string[] = []
  const roomRepository = {
    findOne: async (findOptions: FindOneOptions<Room>) => {
      finds.push(findOptions)
      return stored
    },
    update: async (where: FindOptionsWhere<Room>, values: Record<string, unknown>) => {
      updates.push([where, values])
      return { affected: 1, raw: [], generatedMaps: [] }
    },
    delete: async (where: FindOptionsWhere<Room>) => {
      deletes.push(where)
      return { affected: 1, raw: [] }
    },
  } as unknown as Repository<Room>
  const usersService = {
    findUserById: async (id: string) => {
      lookups.push(id)
      return options.user === undefined ? owner : options.user
    },
  } as unknown as UsersService
  return {
    service: new RoomsService(
      {} as DataSource,
      usersService,
      {} as Repository<RoomMember>,
      roomRepository,
    ),
    finds,
    updates,
    deletes,
    lookups,
  }
}

test("RoomsService.updateRoom: the owner renames; only the name is written; the response has the new name", async () => {
  const { service, updates } = renameService()

  const result = await service.updateRoom(ownerId, roomId, { name: "Подземелье" })

  assert.deepEqual(updates, [[{ id: roomId }, { name: "Подземелье" }]])
  assert.deepEqual(result, {
    id: roomId,
    name: "Подземелье",
    createdAt: "2026-12-10T12:00:00.000Z",
  })
  assert.equal(RoomResponseSchema.safeParse(result).success, true)
})

test("RoomsService.updateRoom: the same name again is not an error", async () => {
  const { service, updates } = renameService()

  const result = await service.updateRoom(ownerId, roomId, { name: "Таверна" })

  assert.equal(result.name, "Таверна")
  assert.equal(updates.length, 1)
})

test("RoomsService.updateRoom: looks the room up by the path id without loading the game state", async () => {
  const { service, finds, lookups } = renameService()

  await service.updateRoom(ownerId, roomId, { name: "Подземелье" })

  assert.deepEqual(lookups, [ownerId], "the user comes from the token")
  assert.equal(finds.length, 1)
  assert.deepEqual(finds[0]?.where, { id: roomId })
  const select = finds[0]?.select as Record<string, unknown> | undefined
  assert.ok(select, "columns must be selected explicitly")
  assert.equal(select.gameState, undefined, "game state must not be read")
  assert.equal(select.setting, undefined)
  for (const column of ["id", "ownerId", "createdAt"]) {
    assert.equal(select[column], true, `${column} is needed`)
  }
})

test("RoomsService.updateRoom: not the owner -> 403, nothing written", async () => {
  const { service, updates } = renameService()

  await assert.rejects(
    service.updateRoom(strangerId, roomId, { name: "Захват" }),
    (error: unknown) => {
      assert.ok(error instanceof ForbiddenException, "expected ForbiddenException")
      assert.equal(error.getStatus(), 403)
      return true
    },
  )
  assert.deepEqual(updates, [])
})

test("RoomsService.updateRoom: unknown room -> 404, nothing written", async () => {
  const { service, updates } = renameService({ room: null })

  await assert.rejects(service.updateRoom(ownerId, roomId, { name: "Нет" }), (error: unknown) => {
    assert.ok(error instanceof NotFoundException, "expected NotFoundException")
    assert.equal(error.getStatus(), 404)
    return true
  })
  assert.deepEqual(updates, [])
})

test("RoomsService.updateRoom: user no longer exists -> 401 before the room is read", async () => {
  const { service, finds, updates } = renameService({ user: null })

  await assert.rejects(service.updateRoom(ownerId, roomId, { name: "Нет" }), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException, "expected UnauthorizedException")
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.deepEqual(finds, [])
  assert.deepEqual(updates, [])
})

test("RoomsController.updateRoom: PATCH /rooms/:id, :id via UuidPipe, body via RoomUpdateBodySchema", () => {
  const handler = RoomsController.prototype.updateRoom

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.PATCH)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "updateRoom") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  const idArg = args.find((arg) => arg.data === "id")
  assert.ok(idArg, "the id path param must be bound with @Param('id')")
  assert.deepEqual(idArg.pipes, [UuidPipe])

  const bodyPipe = args
    .flatMap((arg) => arg.pipes)
    .find((pipe) => pipe instanceof ZodValidationPipe)
  assert.ok(
    bodyPipe instanceof ZodValidationPipe,
    "the body must be validated by ZodValidationPipe",
  )
  assert.deepEqual(bodyPipe.transform({ name: " Пещера " }), { name: "Пещера" })
  assert.throws(() => bodyPipe.transform({ name: "   " }))
})

test("RoomsController.updateRoom: Swagger documents :id as a UUID and 200, 400, 401, 403, 404", () => {
  const handler = RoomsController.prototype.updateRoom

  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["200", "400", "401", "403", "404"])

  const params = Reflect.getMetadata(API_PARAMETERS, handler) as {
    name: string
    schema?: { format?: string }
  }[]
  assert.equal(params.find((p) => p.name === "id")?.schema?.format, "uuid")
})

test("RoomsController.updateRoom: passes current user, room id and body to the service in that order", async () => {
  const received: unknown[] = []
  const response = { id: roomId, name: "Пещера", createdAt: createdAt.toISOString() }
  const service = {
    updateRoom: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as RoomsService

  const result = await new RoomsController(service).updateRoom(ownerId, roomId, { name: "Пещера" })

  assert.deepEqual(received, [[ownerId, roomId, { name: "Пещера" }]])
  assert.equal(result, response)
})

// --- DELETE /rooms/:id ---

test("RoomsService.deleteRoomById: the owner deletes the room by its id, nothing is returned", async () => {
  const { service, deletes, updates, finds } = renameService()

  assert.equal(await service.deleteRoomById(ownerId, roomId), undefined)

  assert.deepEqual(deletes, [{ id: roomId }])
  assert.deepEqual(updates, [])
  assert.deepEqual(finds[0]?.where, { id: roomId })
  assert.equal(
    (finds[0]?.select as Record<string, unknown> | undefined)?.gameState,
    undefined,
    "game state must not be read",
  )
})

test("RoomsService.deleteRoomById: not the owner -> 403, nothing deleted", async () => {
  const { service, deletes } = renameService()

  await assert.rejects(service.deleteRoomById(strangerId, roomId), (error: unknown) => {
    assert.ok(error instanceof ForbiddenException, "expected ForbiddenException")
    assert.equal(error.getStatus(), 403)
    return true
  })
  assert.deepEqual(deletes, [])
})

test("RoomsService.deleteRoomById: unknown (or already deleted) room -> 404, nothing deleted", async () => {
  const { service, deletes } = renameService({ room: null })

  await assert.rejects(service.deleteRoomById(ownerId, roomId), (error: unknown) => {
    assert.ok(error instanceof NotFoundException, "expected NotFoundException")
    assert.equal(error.getStatus(), 404)
    return true
  })
  assert.deepEqual(deletes, [])
})

test("RoomsService.deleteRoomById: user no longer exists -> 401 before the room is read", async () => {
  const { service, finds, deletes, lookups } = renameService({ user: null })

  await assert.rejects(service.deleteRoomById(ownerId, roomId), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException, "expected UnauthorizedException")
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.deepEqual(lookups, [ownerId])
  assert.deepEqual(finds, [])
  assert.deepEqual(deletes, [])
})

test("RoomsController.deleteRoomById: DELETE /rooms/:id, 204, :id via UuidPipe, Swagger codes", () => {
  const handler = RoomsController.prototype.deleteRoomById

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.DELETE)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 204)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "deleteRoomById") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])

  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["204", "400", "401", "403", "404"])
  const params = Reflect.getMetadata(API_PARAMETERS, handler) as {
    name: string
    schema?: { format?: string }
  }[]
  assert.equal(params.find((p) => p.name === "id")?.schema?.format, "uuid")
})

test("RoomsController.deleteRoomById: waits for the service, so its errors reach Nest", async () => {
  const received: unknown[] = []
  const service = {
    deleteRoomById: async (...args: unknown[]) => {
      received.push(args)
      await Promise.resolve()
      throw new NotFoundException("Room not found")
    },
  } as unknown as RoomsService

  await assert.rejects(
    new RoomsController(service).deleteRoomById(ownerId, roomId),
    NotFoundException,
  )
  assert.deepEqual(received, [[ownerId, roomId]])
})
