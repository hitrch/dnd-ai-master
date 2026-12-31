import "reflect-metadata"
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { inspect } from "node:util"
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from "@nestjs/common"
import {
  InvitationCreateBodySchema,
  InvitationCreateResponseSchema,
  InvitationResponseItemSchema,
  InvitationsResponseSchema,
  MAX_MEMBERS_PER_ROOM,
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
import { QueryFailedError } from "typeorm"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import type { UsersService } from "../users/users.service.js"
import type { User } from "../users/user.entity.js"
import { INVALID_ACCESS_TOKEN } from "../auth/guard/guard.types.js"
import { IS_PUBLIC_KEY } from "../auth/guard/decorators/public.decorator.js"
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
import { Room } from "./entities/room.entity.js"
import { RoomMember } from "./entities/room-member.entity.js"
import { Invitation } from "./entities/invitation.entity.js"
import { RoomsService } from "./services/rooms.service.js"
import type { CharactersService } from "./services/characters.service.js"
import { InvitationsService } from "./services/invitations.service.js"
import type { MembersService } from "./services/members.service.js"
import type { MessagesService } from "./services/messages.service.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import { InvitationsController } from "./controllers/invitations.controller.js"
import { PostgresGameStore } from "./store/postgres-game-store.js"
import { createInitialState } from "../../engine/initialState.js"
import { RoomBusyError } from "../../storage/errors.js"

const ownerId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const roomId = "11111111-1111-4111-8111-111111111111"
const createdAt = new Date("2026-12-10T12:00:00.000Z")

const owner: User = {
  id: ownerId,
  email: "owner@mail.ru",
  passwordHash: "$argon2id$secret-hash",
  nickname: "owner",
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

  const result = await new RoomsController(
    service,
    {} as MessagesService,
    {} as CharactersService,
    {} as InvitationsService,
    {} as MembersService,
  ).createRoom({ name: "Таверна" }, ownerId)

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

  assert.deepEqual(
    await new RoomsController(
      service,
      {} as MessagesService,
      {} as CharactersService,
      {} as InvitationsService,
      {} as MembersService,
    ).getRoomsForUserId(ownerId),
    [],
  )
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

  const result = await new RoomsController(
    service,
    {} as MessagesService,
    {} as CharactersService,
    {} as InvitationsService,
    {} as MembersService,
  ).updateRoom(ownerId, roomId, { name: "Пещера" })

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
    new RoomsController(
      service,
      {} as MessagesService,
      {} as CharactersService,
      {} as InvitationsService,
      {} as MembersService,
    ).deleteRoomById(ownerId, roomId),
    NotFoundException,
  )
  assert.deepEqual(received, [[ownerId, roomId]])
})

// --- POST /rooms/:id/invitations ---

const guestId = "55555555-5555-4555-8555-555555555555"
const invitationId = "66666666-6666-4666-8666-666666666666"
const invitedAt = new Date("2026-12-11T09:00:00.000Z")

const guest: User = {
  id: guestId,
  email: "guest@mail.ru",
  passwordHash: "$argon2id$guest-hash",
  nickname: "guest",
  role: "user",
  createdAt: new Date("2026-12-02T10:00:00.000Z"),
  deletedAt: null,
}

// Same shape TypeORM produces when pg rejects the INSERT.
function invitationInsertFailed(code: string): QueryFailedError {
  const driverError = Object.assign(new Error(`database error ${code}`), {
    code,
    table: "invitations",
    detail: `Key (room_id, user_id)=(${roomId}, ${guestId}) already exists.`,
  })
  return new QueryFailedError(
    'INSERT INTO "invitations"("id", "room_id", "user_id", "created_at") VALUES (DEFAULT, $1, $2, DEFAULT)',
    [roomId, guestId],
    driverError,
  )
}

function mockLoggerError(t: TestContext) {
  return t.mock.method(Logger.prototype, "error", () => {})
}

// Fake repositories for inviting: one stored room (or none), the invited user (or none),
// membership answer, and the invitation save (or its failure). Records every call.
function inviteService(
  options: {
    user?: User | null
    target?: User | null
    room?: Partial<Room> | null
    isMember?: boolean
    saveError?: Error
  } = {},
) {
  const stored =
    options.room === undefined
      ? { id: roomId, ownerId, createdAt, hasGameStarted: false }
      : options.room
  const lookups: string[] = []
  const finds: FindOneOptions<Room>[] = []
  const memberChecks: FindManyOptions<RoomMember>[] = []
  const saves: Record<string, unknown>[] = []

  const usersService = {
    findUserById: async (id: string) => {
      lookups.push(id)
      if (id === guestId) return options.target === undefined ? guest : options.target
      return options.user === undefined ? owner : options.user
    },
  } as unknown as UsersService
  const roomRepository = {
    findOne: async (findOptions: FindOneOptions<Room>) => {
      finds.push(findOptions)
      return stored
    },
  } as unknown as Repository<Room>
  const roomMemberRepository = {
    exists: async (existsOptions: FindManyOptions<RoomMember>) => {
      memberChecks.push(existsOptions)
      return options.isMember ?? false
    },
  } as unknown as Repository<RoomMember>
  const invitationRepository = {
    save: async (data: Record<string, unknown>) => {
      saves.push(data)
      if (options.saveError !== undefined) throw options.saveError
      // What Postgres fills in: generated id and CreateDateColumn.
      return { ...data, id: invitationId, createdAt: invitedAt }
    },
  } as unknown as Repository<Invitation>

  return {
    // The real RoomsService: the "room exists and I own it" rule lives there
    service: new InvitationsService(
      {} as DataSource,
      usersService,
      new RoomsService({} as DataSource, usersService, roomMemberRepository, roomRepository),
      {} as PostgresGameStore,
      roomMemberRepository,
      invitationRepository,
    ),
    lookups,
    finds,
    memberChecks,
    saves,
  }
}

test("InvitationCreateBodySchema: userId must be a UUID, is lowercased, other fields are stripped", () => {
  assert.deepEqual(InvitationCreateBodySchema.parse({ userId: guestId.toUpperCase() }), {
    userId: guestId,
  })
  assert.deepEqual(InvitationCreateBodySchema.parse({ userId: guestId, roomId: strangerId }), {
    userId: guestId,
  })
  assert.equal(InvitationCreateBodySchema.safeParse({}).success, false)
  assert.equal(InvitationCreateBodySchema.safeParse({ userId: "abc" }).success, false)
  assert.equal(InvitationCreateBodySchema.safeParse({ userId: 42 }).success, false)
})

test("InvitationResponseSchema: createdAt is an ISO string, not a Date", () => {
  const valid = {
    id: invitationId,
    roomId,
    userId: guestId,
    createdAt: invitedAt.toISOString(),
  }

  assert.equal(InvitationCreateResponseSchema.safeParse(valid).success, true)
  assert.equal(
    InvitationCreateResponseSchema.safeParse({ ...valid, createdAt: invitedAt }).success,
    false,
  )
})

test("InvitationsService.inviteToRoom: the owner invites; exactly room and user are saved; the response is what the client gets", async () => {
  const { service, saves } = inviteService()

  const result = await service.inviteToRoom(ownerId, roomId, guestId)

  assert.deepEqual(saves, [{ roomId, userId: guestId }])
  assert.deepEqual(result, {
    id: invitationId,
    roomId,
    userId: guestId,
    createdAt: "2026-12-11T09:00:00.000Z",
  })
  assert.equal(InvitationCreateResponseSchema.safeParse(result).success, true)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, "survives JSON unchanged")
})

test("InvitationsService.inviteToRoom: reads the room without the game state, but with hasGameStarted", async () => {
  const { service, finds } = inviteService()

  await service.inviteToRoom(ownerId, roomId, guestId)

  assert.equal(finds.length, 1)
  assert.deepEqual(finds[0]?.where, { id: roomId })
  const select = finds[0]?.select as Record<string, unknown> | undefined
  assert.ok(select, "columns must be selected explicitly")
  assert.equal(select.hasGameStarted, true, "without it the started check never fires")
  assert.equal(select.gameState, undefined, "game state must not be read")
})

test("InvitationsService.inviteToRoom: membership is checked for this room and the invited user", async () => {
  const { service, memberChecks } = inviteService()

  await service.inviteToRoom(ownerId, roomId, guestId)

  assert.equal(memberChecks.length, 1)
  assert.deepEqual(memberChecks[0]?.where, { roomId, userId: guestId })
})

test("InvitationsService.inviteToRoom: user from the token no longer exists -> 401 before anything is read", async () => {
  const { service, lookups, finds, saves } = inviteService({ user: null })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException, "expected UnauthorizedException")
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.deepEqual(lookups, [ownerId])
  assert.deepEqual(finds, [])
  assert.deepEqual(saves, [])
})

test("InvitationsService.inviteToRoom: unknown room -> 404, nothing saved", async () => {
  const { service, saves } = inviteService({ room: null })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof NotFoundException, "expected NotFoundException")
    assert.equal(error.getStatus(), 404)
    return true
  })
  assert.deepEqual(saves, [])
})

test("InvitationsService.inviteToRoom: not the owner -> 403 before the invited user or the game status is revealed", async () => {
  const { service, lookups, memberChecks, saves } = inviteService({
    room: { id: roomId, ownerId, createdAt, hasGameStarted: true },
  })

  await assert.rejects(service.inviteToRoom(strangerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof ForbiddenException, "expected ForbiddenException, not 409")
    assert.equal(error.getStatus(), 403)
    return true
  })
  assert.ok(!lookups.includes(guestId), "the invited user must not be looked up")
  assert.deepEqual(memberChecks, [])
  assert.deepEqual(saves, [])
})

test("InvitationsService.inviteToRoom: the game has started -> 409, nothing saved", async () => {
  const { service, lookups, saves } = inviteService({
    room: { id: roomId, ownerId, createdAt, hasGameStarted: true },
  })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof ConflictException, "expected ConflictException")
    assert.equal(error.getStatus(), 409)
    return true
  })
  assert.ok(
    !lookups.includes(guestId),
    "a started game is reported before the invited user is looked up",
  )
  assert.deepEqual(saves, [])
})

test("InvitationsService.inviteToRoom: invited user does not exist (or is deleted) -> 404, nothing saved", async () => {
  const { service, memberChecks, saves } = inviteService({ target: null })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof NotFoundException, "expected NotFoundException")
    assert.equal(error.getStatus(), 404)
    return true
  })
  assert.deepEqual(memberChecks, [], "404 for a missing user comes before the membership check")
  assert.deepEqual(saves, [])
})

test("InvitationsService.inviteToRoom: invited user is already a member -> 409, nothing saved", async () => {
  const { service, saves } = inviteService({ isMember: true })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof ConflictException, "expected ConflictException")
    assert.equal(error.getStatus(), 409)
    return true
  })
  assert.deepEqual(saves, [])
})

test("InvitationsService.inviteToRoom: a pending invitation already exists (23505) -> 409, nothing logged", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service } = inviteService({ saveError: invitationInsertFailed("23505") })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(error instanceof ConflictException, "expected ConflictException")
    assert.equal(error.getStatus(), 409)
    assert.ok(!/email/i.test(error.message), "the conflict text must be about the invitation")
    return true
  })
  assert.equal(loggerError.mock.callCount(), 0)
})

test("InvitationsService.inviteToRoom: other database error -> 500 with a log line naming the code", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service } = inviteService({ saveError: invitationInsertFailed("23503") })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.ok(
      error instanceof InternalServerErrorException,
      "expected InternalServerErrorException",
    )
    assert.ok(!/user/i.test(error.message), "the 500 text must be about the invitation")
    return true
  })
  assert.equal(loggerError.mock.callCount(), 1)
  assert.ok(inspect(loggerError.mock.calls[0]!.arguments).includes("23503"))
})

test("InvitationsService.inviteToRoom: non-database error is rethrown as is", async (t) => {
  mockLoggerError(t)
  const original = new Error("connection terminated unexpectedly")
  const { service } = inviteService({ saveError: original })

  await assert.rejects(service.inviteToRoom(ownerId, roomId, guestId), (error: unknown) => {
    assert.equal(error, original)
    return true
  })
})

test("RoomsController.inviteToRoom: POST /rooms/:id/invitations, protected, :id via UuidPipe, body via InvitationCreateBodySchema", () => {
  const handler = RoomsController.prototype.inviteToRoom

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/invitations")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "inviteToRoom") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])

  const bodyPipe = args
    .flatMap((arg) => arg.pipes)
    .find((pipe) => pipe instanceof ZodValidationPipe)
  assert.ok(
    bodyPipe instanceof ZodValidationPipe,
    "the body must be validated by ZodValidationPipe",
  )
  assert.deepEqual(bodyPipe.transform({ userId: guestId.toUpperCase() }), { userId: guestId })
  assert.throws(() => bodyPipe.transform({ userId: "abc" }))
})

test("RoomsController.inviteToRoom: Swagger documents :id as a UUID and 201, 400, 401, 403, 404, 409", () => {
  const handler = RoomsController.prototype.inviteToRoom

  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["201", "400", "401", "403", "404", "409"])
  const params = Reflect.getMetadata(API_PARAMETERS, handler) as {
    name: string
    schema?: { format?: string }
  }[]
  assert.equal(params.find((p) => p.name === "id")?.schema?.format, "uuid")
})

test("RoomsController.inviteToRoom: passes current user, room id and invited user id, returns the service result", async () => {
  const received: unknown[] = []
  const response = {
    id: invitationId,
    roomId,
    userId: guestId,
    createdAt: invitedAt.toISOString(),
  }
  const service = {
    inviteToRoom: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as InvitationsService

  const result = await new RoomsController(
    {} as RoomsService,
    {} as MessagesService,
    {} as CharactersService,
    service,
    {} as MembersService,
  ).inviteToRoom(ownerId, roomId, {
    userId: guestId,
  })

  assert.deepEqual(received, [[ownerId, roomId, guestId]])
  assert.equal(result, response)
})

// --- GET /invitations ---

const otherInvitationId = "77777777-7777-4777-8777-777777777777"

function invitationRow(
  id: string,
  room: { id: string; name: string },
  created: string,
): Invitation {
  return {
    id,
    roomId: room.id,
    userId: guestId,
    createdAt: new Date(created),
    room: {
      id: room.id,
      name: room.name,
      ownerId,
      hasGameStarted: false,
      setting: "secret setting",
      gameState: { secret: "must not leak" },
      createdAt,
    } as unknown as Room,
  } as Invitation
}

// Fake Invitation repository: returns the given rows in the given order (the database sorts)
// and records every find options object.
function invitationListService(options: { user?: User | null; rows?: Invitation[] } = {}) {
  const finds: FindManyOptions<Invitation>[] = []
  const lookups: string[] = []
  const repository = {
    find: async (findOptions: FindManyOptions<Invitation>) => {
      finds.push(findOptions)
      return options.rows ?? []
    },
  } as unknown as Repository<Invitation>
  const usersService = {
    findUserById: async (id: string) => {
      lookups.push(id)
      return options.user === undefined ? owner : options.user
    },
  } as unknown as UsersService
  return {
    service: new InvitationsService(
      {} as DataSource,
      usersService,
      {} as RoomsService,
      {} as PostgresGameStore,
      {} as Repository<RoomMember>,
      repository,
    ),
    finds,
    lookups,
  }
}

test("InvitationsService.getInvitationsForUserId: exactly id, room { id, name }, createdAt as ISO, in the database order", async () => {
  const { service } = invitationListService({
    rows: [
      invitationRow(
        otherInvitationId,
        { id: otherRoomId, name: "Пещера" },
        "2026-12-12T10:00:00.000Z",
      ),
      invitationRow(invitationId, { id: roomId, name: "Таверна" }, "2026-12-11T09:00:00.000Z"),
    ],
  })

  const result = await service.getInvitationsForUserId(guestId)

  assert.deepEqual(result, [
    {
      id: otherInvitationId,
      room: { id: otherRoomId, name: "Пещера" },
      createdAt: "2026-12-12T10:00:00.000Z",
    },
    {
      id: invitationId,
      room: { id: roomId, name: "Таверна" },
      createdAt: "2026-12-11T09:00:00.000Z",
    },
  ])
  assert.equal(InvitationsResponseSchema.safeParse(result).success, true)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, "survives JSON unchanged")
})

test("InvitationsService.getInvitationsForUserId: nothing beyond the listed fields leaks (game state, setting, owner, user id)", async () => {
  const { service } = invitationListService({
    rows: [
      invitationRow(invitationId, { id: roomId, name: "Таверна" }, "2026-12-11T09:00:00.000Z"),
    ],
  })

  const json = JSON.stringify(await service.getInvitationsForUserId(guestId))

  assert.ok(!json.includes("must not leak"), "game state must not leak")
  assert.ok(!json.includes("secret setting"), "setting must not leak")
  assert.ok(!json.includes(ownerId), "the inviter is not shown")
  assert.ok(!json.includes(guestId), "the user id is not repeated")
})

test("InvitationsService.getInvitationsForUserId: one query for the token's user, joins the room, newest invitation first, id breaks ties", async () => {
  const { service, finds, lookups } = invitationListService()

  await service.getInvitationsForUserId(guestId)

  assert.deepEqual(lookups, [guestId])
  assert.equal(finds.length, 1, "one query for the whole list")
  const [find] = finds
  assert.deepEqual(find?.where, { userId: guestId })
  assert.deepEqual(find?.relations, { room: true })
  assert.deepEqual(find?.order, { createdAt: "DESC", id: "DESC" })
  assert.deepEqual(
    Object.keys(find?.order ?? {}),
    ["createdAt", "id"],
    "createdAt is the first key",
  )
})

test("InvitationsService.getInvitationsForUserId: selects only id and name of the room, never its game state", async () => {
  const { service, finds } = invitationListService()

  await service.getInvitationsForUserId(guestId)

  const select = finds[0]?.select as Record<string, unknown> | undefined
  assert.ok(select, "select must be given, otherwise every room column is read")
  assert.deepEqual(select.room, { id: true, name: true })
  assert.equal(select.id, true)
  assert.equal(select.createdAt, true)
})

test("InvitationsService.getInvitationsForUserId: no invitations -> empty list, not an error", async () => {
  const { service } = invitationListService({ rows: [] })

  assert.deepEqual(await service.getInvitationsForUserId(guestId), [])
})

test("InvitationsService.getInvitationsForUserId: user no longer exists -> 401 before the invitation query", async () => {
  const { service, finds } = invitationListService({ user: null })

  await assert.rejects(service.getInvitationsForUserId(guestId), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException, "expected UnauthorizedException")
    assert.equal(error.getStatus(), 401)
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.equal(finds.length, 0)
})

test("InvitationResponseItemSchema: room is an object with id and name; createdAt is an ISO string", () => {
  const valid = {
    id: invitationId,
    room: { id: roomId, name: "Таверна" },
    createdAt: invitedAt.toISOString(),
  }

  assert.equal(InvitationResponseItemSchema.safeParse(valid).success, true)
  assert.equal(
    InvitationResponseItemSchema.safeParse({ ...valid, createdAt: invitedAt }).success,
    false,
  )
  assert.equal(
    InvitationResponseItemSchema.safeParse({ ...valid, room: { id: roomId } }).success,
    false,
  )
  assert.equal(InvitationResponseItemSchema.safeParse({ ...valid, room: roomId }).success, false)
  assert.equal(InvitationsResponseSchema.safeParse([]).success, true)
})

test("InvitationsController: GET /invitations (not under /rooms), protected, Swagger documents 200 and 401", () => {
  const handler = InvitationsController.prototype.getInvitations

  assert.equal(Reflect.getMetadata(PATH_METADATA, InvitationsController), "invitations")
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "/")
  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.GET)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, InvitationsController), undefined)
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, handler), undefined)
  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["200", "401"])
})

test("InvitationsController.getInvitations: passes the current user, returns the service result", async () => {
  const received: unknown[] = []
  const response = [
    { id: invitationId, room: { id: roomId, name: "Таверна" }, createdAt: invitedAt.toISOString() },
  ]
  const service = {
    getInvitationsForUserId: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as InvitationsService

  const result = await new InvitationsController(service).getInvitations(guestId)

  assert.deepEqual(received, [[guestId]])
  assert.equal(result, response)
})

test("RoomsController: the invitation list is not served under /rooms", () => {
  const routes = Object.getOwnPropertyNames(RoomsController.prototype)
    .filter((name) => name !== "constructor")
    .map((name) => {
      const handler = (RoomsController.prototype as unknown as Record<string, unknown>)[name]
      return Reflect.getMetadata(PATH_METADATA, handler as object) as unknown
    })

  assert.ok(!routes.includes("invitations"), "GET /rooms/invitations would read as a room id")
})

// --- POST /invitations/:id/accept ---

type AcceptOp = [operation: string, entity: unknown, options: unknown, manager: unknown]

// Fake DataSource.transaction with rollback over in-memory invitations and members.
// The invitation is read before the transaction (its op has no manager); everything else goes through
// the transaction's manager, with the entity as the first argument. The store and its lock are real.
function acceptService(
  options: {
    user?: User | null
    invitations?: { id: string; roomId: string; userId: string }[]
    room?: Record<string, unknown> | null
    members?: number
    deleteAffected?: number | undefined | "real"
    insertError?: Error
    beforeCommit?: (store: PostgresGameStore) => Promise<void>
  } = {},
) {
  const invitations = [...(options.invitations ?? [{ id: invitationId, roomId, userId: guestId }])]
  const room =
    options.room === undefined
      ? {
          id: roomId,
          name: "Таверна",
          createdAt,
          hasGameStarted: false,
          gameState: { secret: "must not leak" },
        }
      : options.room
  const store = new PostgresGameStore(
    {
      findOne: async () => ({
        gameState: createInitialState(),
        history: [],
        summary: "",
        setting: null,
      }),
    } as unknown as Repository<Room>,
    {} as DataSource,
  )
  let members = options.members ?? 1
  const ops: AcceptOp[] = []
  const managers: EntityManager[] = []
  const events: string[] = []
  const lookups: string[] = []
  const deleteAffected = "deleteAffected" in options ? options.deleteAffected : "real"

  const dataSource = {
    transaction: async (work: (manager: EntityManager) => Promise<unknown>) => {
      const snapshot = { invitations: [...invitations], members }
      const manager = {
        findOne: async (entity: unknown, findOptions: FindOneOptions) => {
          ops.push(["findOne", entity, findOptions, manager])
          if (entity === Room) return room
          throw new Error("unexpected findOne")
        },
        delete: async (entity: unknown, criteria: Record<string, unknown>) => {
          ops.push(["delete", entity, criteria, manager])
          if (deleteAffected !== "real") return { raw: [], affected: deleteAffected }
          const index = invitations.findIndex((row) => row.id === criteria.id)
          if (index === -1) return { raw: [], affected: 0 }
          invitations.splice(index, 1)
          return { raw: [], affected: 1 }
        },
        count: async (entity: unknown, countOptions: FindManyOptions) => {
          ops.push(["count", entity, countOptions, manager])
          return members
        },
        insert: async (entity: unknown, data: Record<string, unknown>) => {
          ops.push(["insert", entity, data, manager])
          if (options.insertError) throw options.insertError
          members += 1
          return { identifiers: [], generatedMaps: [], raw: [] }
        },
      } as unknown as EntityManager
      managers.push(manager)
      try {
        const result = await work(manager)
        await options.beforeCommit?.(store)
        events.push("commit")
        return result
      } catch (error) {
        invitations.splice(0, invitations.length, ...snapshot.invitations)
        members = snapshot.members
        events.push("rollback")
        throw error
      }
    },
  } as unknown as DataSource
  const usersService = {
    findUserById: async (id: string) => {
      lookups.push(id)
      return options.user === undefined ? guest : options.user
    },
  } as unknown as UsersService
  const invitationRepository = {
    findOne: async (findOptions: FindOneOptions) => {
      ops.push(["findOne", Invitation, findOptions, null])
      const where = findOptions.where as Record<string, unknown>
      return invitations.find((row) => row.id === where.id && row.userId === where.userId) ?? null
    },
  } as unknown as Repository<Invitation>

  return {
    service: new InvitationsService(
      dataSource,
      usersService,
      {} as RoomsService,
      store,
      {} as Repository<RoomMember>,
      invitationRepository,
    ),
    store,
    ops,
    managers,
    events,
    lookups,
    invitations,
    getMembers: () => members,
  }
}

function assertStatus(status: number, message: string) {
  return (error: unknown) => {
    assert.ok(
      error instanceof NotFoundException || error instanceof ConflictException,
      `expected an HttpException, got ${inspect(error)}`,
    )
    assert.equal(error.getStatus(), status)
    assert.equal(error.message, message)
    return true
  }
}

test("MAX_MEMBERS_PER_ROOM: four members per room", () => {
  assert.equal(MAX_MEMBERS_PER_ROOM, 4)
})

test("InvitationsService.acceptInvitation: one transaction, order find -> lock room -> delete -> count -> insert", async () => {
  const { service, ops, managers, events } = acceptService()

  await service.acceptInvitation(guestId, invitationId)

  assert.equal(managers.length, 1, "exactly one transaction")
  assert.deepEqual(
    ops.map(([operation, entity]) => [operation, entity]),
    [
      ["findOne", Invitation],
      ["findOne", Room],
      ["delete", Invitation],
      ["count", RoomMember],
      ["insert", RoomMember],
    ],
  )
  assert.ok(
    ops.slice(1).every(([, , , manager]) => manager === managers[0]),
    "every query after the invitation lookup goes through the transaction's manager",
  )
  assert.deepEqual(events, ["commit"])
})

// A start succeeds only when nobody holds the room
async function assertRoomIsFree(store: PostgresGameStore) {
  await store.startAction(roomId)
  await store.cancelAction(roomId)
}

test("InvitationsService.acceptInvitation: a busy room -> 409, nothing written, the running action keeps its lock", async () => {
  const { service, store, managers, invitations, getMembers } = acceptService()
  await store.startAction(roomId)

  await assert.rejects(service.acceptInvitation(guestId, invitationId), ConflictException)

  assert.equal(managers.length, 0, "no transaction")
  assert.equal(invitations.length, 1, "the invitation stays")
  assert.equal(getMembers(), 1)
  await assert.rejects(store.startAction(roomId), RoomBusyError)
  await store.cancelAction(roomId)
})

test("InvitationsService.acceptInvitation: the game has started -> 409, the invitation stays", async () => {
  const { service, store, events, invitations, getMembers } = acceptService({
    room: { id: roomId, name: "Таверна", createdAt, hasGameStarted: true },
  })

  await assert.rejects(
    service.acceptInvitation(guestId, invitationId),
    assertStatus(409, "The game has already started"),
  )
  assert.deepEqual(events, ["rollback"])
  assert.equal(invitations.length, 1)
  assert.equal(getMembers(), 1)
  await assertRoomIsFree(store)
})

test("InvitationsService.acceptInvitation: the room is held until the transaction commits, then released", async () => {
  let checked = false
  const { service, store, events } = acceptService({
    beforeCommit: async (heldStore) => {
      await assert.rejects(heldStore.startAction(roomId), RoomBusyError)
      checked = true
    },
  })

  await service.acceptInvitation(guestId, invitationId)

  assert.ok(checked)
  assert.deepEqual(events, ["commit"])
  await assertRoomIsFree(store)
})

test("InvitationsService.acceptInvitation: every failure after the lock releases the room", async () => {
  const cases = [
    { room: null },
    { deleteAffected: 0 },
    { members: MAX_MEMBERS_PER_ROOM },
    { insertError: new Error("connection lost") },
  ]
  for (const options of cases) {
    const { service, store } = acceptService(options)
    await assert.rejects(service.acceptInvitation(guestId, invitationId))
    await assertRoomIsFree(store)
  }
})

test("InvitationsService.acceptInvitation: the invitation is looked up by its id and the token's user", async () => {
  const { service, ops, lookups } = acceptService()

  await service.acceptInvitation(guestId, invitationId)

  assert.deepEqual(lookups, [guestId])
  const find = ops[0]![2] as FindOneOptions<Invitation>
  assert.deepEqual(find.where, { id: invitationId, userId: guestId })
})

test("InvitationsService.acceptInvitation: the room row is locked for update, the game state is not read", async () => {
  const { service, ops } = acceptService()

  await service.acceptInvitation(guestId, invitationId)

  const find = ops[1]![2] as FindOneOptions<Room>
  assert.deepEqual(find.where, { id: roomId })
  assert.deepEqual(find.lock, { mode: "pessimistic_write" })
  assert.deepEqual(find.select, { id: true, name: true, createdAt: true, hasGameStarted: true })
})

test("InvitationsService.acceptInvitation: deletes this invitation, counts members of its room, inserts the user", async () => {
  const { service, ops, invitations, getMembers } = acceptService({ members: 2 })

  await service.acceptInvitation(guestId, invitationId)

  assert.deepEqual(ops[2]![2], { id: invitationId })
  assert.deepEqual((ops[3]![2] as FindManyOptions<RoomMember>).where, { roomId })
  assert.deepEqual(ops[4]![2], { roomId, userId: guestId })
  assert.deepEqual(invitations, [], "the invitation is gone")
  assert.equal(getMembers(), 3)
})

test("InvitationsService.acceptInvitation: returns exactly id, name, createdAt of the room as the client receives them", async () => {
  const { service } = acceptService()

  const result = await service.acceptInvitation(guestId, invitationId)

  assert.deepEqual(result, { id: roomId, name: "Таверна", createdAt: "2026-12-10T12:00:00.000Z" })
  assert.equal(RoomResponseSchema.safeParse(result).success, true)
  assert.ok(!JSON.stringify(result).includes("must not leak"), "game state must not leak")
})

test("InvitationsService.acceptInvitation: someone else's or unknown invitation -> 404, nothing locked or written", async () => {
  const { service, ops, events, invitations } = acceptService({
    invitations: [{ id: invitationId, roomId, userId: strangerId }],
  })

  await assert.rejects(
    service.acceptInvitation(guestId, invitationId),
    assertStatus(404, "Invitation not found"),
  )
  assert.deepEqual(
    ops.map(([operation]) => operation),
    ["findOne"],
  )
  assert.deepEqual(events, [], "no transaction")
  assert.equal(invitations.length, 1, "the other user's invitation stays")
})

test("InvitationsService.acceptInvitation: the room is gone -> 404 before delete and insert", async () => {
  const { service, ops } = acceptService({ room: null })

  await assert.rejects(service.acceptInvitation(guestId, invitationId), (error: unknown) => {
    assert.ok(error instanceof NotFoundException)
    return true
  })
  assert.deepEqual(
    ops.map(([operation]) => operation),
    ["findOne", "findOne"],
  )
})

for (const affected of [0, undefined]) {
  test(`InvitationsService.acceptInvitation: delete affected ${String(affected)} (already accepted elsewhere) -> 409, no insert`, async () => {
    const { service, ops, events } = acceptService({ deleteAffected: affected })

    await assert.rejects(
      service.acceptInvitation(guestId, invitationId),
      assertStatus(409, "Invitation is already processed"),
    )
    assert.ok(!ops.some(([operation]) => operation === "insert"), "no member row")
    assert.deepEqual(events, ["rollback"])
  })
}

test("InvitationsService.acceptInvitation: room full -> 409, no insert, the invitation comes back with the rollback", async () => {
  const { service, ops, events, invitations, getMembers } = acceptService({
    members: MAX_MEMBERS_PER_ROOM,
  })

  await assert.rejects(
    service.acceptInvitation(guestId, invitationId),
    assertStatus(409, "Room is full"),
  )
  assert.ok(!ops.some(([operation]) => operation === "insert"))
  assert.deepEqual(events, ["rollback"])
  assert.deepEqual(
    invitations,
    [{ id: invitationId, roomId, userId: guestId }],
    "the invitation stays",
  )
  assert.equal(getMembers(), MAX_MEMBERS_PER_ROOM)
})

test("InvitationsService.acceptInvitation: one free place left -> accepted", async () => {
  const { service, getMembers } = acceptService({ members: MAX_MEMBERS_PER_ROOM - 1 })

  await service.acceptInvitation(guestId, invitationId)

  assert.equal(getMembers(), MAX_MEMBERS_PER_ROOM)
})

test("InvitationsService.acceptInvitation: insert failing -> error propagates, the invitation comes back", async () => {
  const { service, events, invitations } = acceptService({
    insertError: new Error("connection lost"),
  })

  await assert.rejects(service.acceptInvitation(guestId, invitationId), /connection lost/)
  assert.deepEqual(events, ["rollback"])
  assert.equal(invitations.length, 1)
})

test("InvitationsService.acceptInvitation: user no longer exists -> 401 before any transaction", async () => {
  const { service, managers } = acceptService({ user: null })

  await assert.rejects(service.acceptInvitation(guestId, invitationId), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException)
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.equal(managers.length, 0)
})

test("InvitationsController.acceptInvitation: POST /invitations/:id/accept, 200, protected, :id via UuidPipe", () => {
  const handler = InvitationsController.prototype.acceptInvitation

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/accept")
  assert.equal(
    Reflect.getMetadata(HTTP_CODE_METADATA, handler),
    200,
    "an action, not a created resource",
  )
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, handler), undefined)
  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, InvitationsController, "acceptInvitation") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  const idArg = args.find((arg) => arg.data === "id")
  assert.ok(idArg, "the id param must be bound")
  assert.equal(idArg.index, 1)
  assert.ok(idArg.pipes.includes(UuidPipe))
})

test("InvitationsController.acceptInvitation: Swagger documents :id as a UUID and 200, 400, 401, 404, 409", () => {
  const handler = InvitationsController.prototype.acceptInvitation

  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["200", "400", "401", "404", "409"])
  const params = Reflect.getMetadata(API_PARAMETERS, handler) as {
    name: string
    schema?: { format?: string }
  }[]
  assert.equal(params.find((p) => p.name === "id")?.schema?.format, "uuid")
})

test("InvitationsController.acceptInvitation: passes current user and invitation id, returns the service result", async () => {
  const received: unknown[] = []
  const response = { id: roomId, name: "Таверна", createdAt: createdAt.toISOString() }
  const service = {
    acceptInvitation: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as InvitationsService

  const result = await new InvitationsController(service).acceptInvitation(guestId, invitationId)

  assert.deepEqual(received, [[guestId, invitationId]])
  assert.equal(result, response)
})

// --- DELETE /invitations/:id ---

// Fake Invitation repository: deletes from an in-memory list by every criteria key (like WHERE ... AND ...),
// or answers with a fixed `affected`. Records every call.
function declineService(
  options: {
    user?: User | null
    invitations?: { id: string; roomId: string; userId: string }[]
    affected?: number | undefined
  } = {},
) {
  const invitations = [...(options.invitations ?? [{ id: invitationId, roomId, userId: guestId }])]
  const deletes: Record<string, unknown>[] = []
  const lookups: string[] = []
  const repository = {
    delete: async (criteria: Record<string, unknown>) => {
      deletes.push(criteria)
      if ("affected" in options) return { raw: [], affected: options.affected }
      const before = invitations.length
      const kept = invitations.filter(
        (row) =>
          !Object.entries(criteria).every(([key, value]) => row[key as keyof typeof row] === value),
      )
      invitations.splice(0, invitations.length, ...kept)
      return { raw: [], affected: before - kept.length }
    },
  } as unknown as Repository<Invitation>
  const usersService = {
    findUserById: async (id: string) => {
      lookups.push(id)
      return options.user === undefined ? guest : options.user
    },
  } as unknown as UsersService
  return {
    // No DataSource: declining is a single statement, no transaction.
    service: new InvitationsService(
      {} as DataSource,
      usersService,
      {} as RoomsService,
      {} as PostgresGameStore,
      {} as Repository<RoomMember>,
      repository,
    ),
    invitations,
    deletes,
    lookups,
  }
}

test("InvitationsService.declineInvitation: one DELETE by invitation id and the token's user, nothing returned", async () => {
  const { service, deletes, invitations, lookups } = declineService()

  const result = await service.declineInvitation(guestId, invitationId)

  assert.equal(result, undefined)
  assert.deepEqual(lookups, [guestId])
  assert.deepEqual(deletes, [{ id: invitationId, userId: guestId }])
  assert.deepEqual(invitations, [])
})

test("InvitationsService.declineInvitation: someone else's invitation -> 404 and it stays", async () => {
  const { service, invitations } = declineService({
    invitations: [{ id: invitationId, roomId, userId: strangerId }],
  })

  await assert.rejects(
    service.declineInvitation(guestId, invitationId),
    assertStatus(404, "Invitation not found"),
  )
  assert.equal(invitations.length, 1)
})

test("InvitationsService.declineInvitation: declining twice -> second is 404", async () => {
  const { service } = declineService()

  await service.declineInvitation(guestId, invitationId)
  await assert.rejects(
    service.declineInvitation(guestId, invitationId),
    assertStatus(404, "Invitation not found"),
  )
})

for (const affected of [0, undefined]) {
  test(`InvitationsService.declineInvitation: delete affected ${String(affected)} -> 404`, async () => {
    const { service } = declineService({ affected })

    await assert.rejects(
      service.declineInvitation(guestId, invitationId),
      assertStatus(404, "Invitation not found"),
    )
  })
}

test("InvitationsService.declineInvitation: user no longer exists -> 401 before the delete", async () => {
  const { service, deletes } = declineService({ user: null })

  await assert.rejects(service.declineInvitation(guestId, invitationId), (error: unknown) => {
    assert.ok(error instanceof UnauthorizedException)
    assert.equal(error.message, INVALID_ACCESS_TOKEN)
    return true
  })
  assert.deepEqual(deletes, [])
})

test("InvitationsController.declineInvitation: DELETE /invitations/:id, 204, protected, :id via UuidPipe", () => {
  const handler = InvitationsController.prototype.declineInvitation

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.DELETE)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 204)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, handler), undefined)
  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, InvitationsController, "declineInvitation") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  const idArg = args.find((arg) => arg.data === "id")
  assert.ok(idArg, "the id param must be bound")
  assert.equal(idArg.index, 1)
  assert.ok(idArg.pipes.includes(UuidPipe))
})

test("InvitationsController.declineInvitation: Swagger documents :id as a UUID and 204, 400, 401, 404", () => {
  const handler = InvitationsController.prototype.declineInvitation

  const responses = Reflect.getMetadata(API_RESPONSE, handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["204", "400", "401", "404"])
  const params = Reflect.getMetadata(API_PARAMETERS, handler) as {
    name: string
    schema?: { format?: string }
  }[]
  assert.equal(params.find((p) => p.name === "id")?.schema?.format, "uuid")
})

test("InvitationsController.declineInvitation: waits for the service, so its errors reach Nest", async () => {
  const received: unknown[] = []
  const service = {
    declineInvitation: async (...args: unknown[]) => {
      received.push(args)
      throw new NotFoundException("Invitation not found")
    },
  } as unknown as InvitationsService

  await assert.rejects(
    new InvitationsController(service).declineInvitation(guestId, invitationId),
    NotFoundException,
  )
  assert.deepEqual(received, [[guestId, invitationId]])
})
