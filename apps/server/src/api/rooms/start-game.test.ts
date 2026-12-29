import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  RequestMethod,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common"
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import { GameStartBodySchema } from "@dnd/shared"
import type { GameState } from "@dnd/shared"
import type { DataSource, Repository } from "typeorm"
import { addCharacterToState, createInitialState } from "../../engine/initialState.js"
import { ModelError } from "../../model/modelError.js"
import type { ModelProvider, ModelResponse } from "../../model/types.js"
import { RoomBusyError } from "../../storage/errors.js"
import type { GameData } from "../../types.js"
import { IS_PUBLIC_KEY } from "../auth/guard/decorators/public.decorator.js"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
import type { UsersService } from "../users/users.service.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import type { RoomMember } from "./entities/room-member.entity.js"
import type { Room } from "./entities/room.entity.js"
import type { CharactersService } from "./services/characters.service.js"
import type { InvitationsService } from "./services/invitations.service.js"
import type { MembersService } from "./services/members.service.js"
import { MessagesService } from "./services/messages.service.js"
import { RoomsService } from "./services/rooms.service.js"
import type { PostgresGameStore } from "./store/postgres-game-store.js"

const ownerId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const friendId = "9f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a22"
const roomId = "11111111-1111-4111-8111-111111111111"
const body = { setting: "Мрачное фэнтези" }

function stateWithCharacters(userIds: readonly string[]): GameState {
  let state = createInitialState()
  for (const userId of userIds) {
    const next = addCharacterToState(
      state,
      {
        maxHp: 12,
        armorClass: 15,
        initiativeModifier: 1,
        skills: {},
        money: 0,
        inventory: [],
      },
      { userId, name: "Мирра", appearance: "" },
    )
    assert.ok(next)
    state = next
  }
  return state
}

// Like TypeORM: only the selected columns are filled
function pickSelected(row: Record<string, unknown>, select?: Record<string, unknown>) {
  if (!select) return structuredClone(row)
  return Object.fromEntries(
    Object.entries(structuredClone(row)).filter(([key]) => select[key] === true),
  )
}

// Real RoomsService and Master over fake repositories, store and model
function createService(
  options: {
    hasUser?: boolean
    hasRoom?: boolean
    hasGameStarted?: boolean
    members?: string[]
    characters?: readonly string[]
    response?: ModelResponse | Error
    startError?: Error
    // The setting the store sees under the lock: not null when another start won the race
    settingUnderLock?: string
  } = {},
) {
  const { hasUser = true, hasRoom = true, members = [ownerId, friendId] } = options
  const gameState = stateWithCharacters(options.characters ?? members)
  const room = {
    id: roomId,
    ownerId,
    createdAt: new Date(),
    hasGameStarted: options.hasGameStarted ?? false,
    gameState,
  }
  const log: string[] = []
  const commits: GameData[] = []

  const usersService = {
    findUserById: async (id: string) => (hasUser ? { id } : null),
  } as unknown as UsersService
  const roomsService = new RoomsService(
    {} as DataSource,
    usersService,
    {
      find: async () => {
        log.push("members")
        return hasRoom ? members.map((userId) => ({ userId })) : []
      },
    } as unknown as Repository<RoomMember>,
    {
      findOne: async ({ select }: { select?: Record<string, unknown> }) =>
        hasRoom ? pickSelected(room, select) : null,
    } as unknown as Repository<Room>,
  )
  const store = {
    startAction: async (): Promise<GameData> => {
      if (options.startError) throw options.startError
      log.push("start")
      return {
        gameState: structuredClone(gameState),
        history: [],
        summary: "",
        setting: options.settingUnderLock ?? null,
      }
    },
    commitGameStart: async (_id: string, data: GameData) => {
      log.push("commit game start")
      commits.push(data)
    },
    cancelAction: async () => {
      log.push("cancel")
    },
  } as unknown as PostgresGameStore
  const model: ModelProvider = {
    generate: async () => {
      log.push("model")
      const response = options.response ?? { messageType: "model_text", text: "Вы в таверне." }
      if (response instanceof Error) throw response
      return response
    },
  }
  return { service: new MessagesService(usersService, roomsService, store, model), log, commits }
}

test("startGame: the owner gets the opening, the setting is committed", async () => {
  const { service, log, commits } = createService()

  assert.equal(await service.startGame(ownerId, roomId, body), "Вы в таверне.")
  assert.deepEqual(log, ["start", "members", "model", "commit game start"])
  assert.equal(commits[0]?.setting, body.setting)
})

test("startGame: the owner alone can start", async () => {
  const { service } = createService({ members: [ownerId] })
  assert.equal(await service.startGame(ownerId, roomId, body), "Вы в таверне.")
})

test("startGame: 401 / 404 / 403 / 409 stop before the game and the model are touched", async () => {
  const cases = [
    ["user is gone", ownerId, { hasUser: false }, UnauthorizedException],
    ["no room", ownerId, { hasRoom: false }, NotFoundException],
    ["not the owner", friendId, {}, ForbiddenException],
    ["already started", ownerId, { hasGameStarted: true }, ConflictException],
  ] as const

  for (const [name, userId, options, expected] of cases) {
    const { service, log } = createService({ ...options, members: [ownerId, friendId] })
    await assert.rejects(service.startGame(userId, roomId, body), expected, name)
    assert.deepEqual(log, [], name)
  }
})

test("startGame: a member without a character is 409: checked under the lock, the model is not called", async () => {
  const { service, log } = createService({ characters: [ownerId] })

  await assert.rejects(service.startGame(ownerId, roomId, body), ConflictException)
  assert.deepEqual(log, ["start", "members", "cancel"])
})

test("startGame: not the owner is 403 whatever the state of the room is", async () => {
  for (const options of [{ characters: [] }, { hasGameStarted: true }]) {
    const { service } = createService(options)
    await assert.rejects(service.startGame(friendId, roomId, body), ForbiddenException)
  }
})

test("startGame: another start won the race — 409, the model is not called", async () => {
  const { service, log } = createService({ settingUnderLock: "Чужой сеттинг" })

  await assert.rejects(service.startGame(ownerId, roomId, body), ConflictException)
  assert.deepEqual(log, ["start", "cancel"])
})

test("startGame: a busy room is 409, the running action is not cancelled", async () => {
  const { service, log } = createService({ startError: new RoomBusyError("busy") })

  await assert.rejects(service.startGame(ownerId, roomId, body), ConflictException)
  assert.deepEqual(log, [])
})

test("startGame: ModelError is 503, details go to the log and not to the client", async (t) => {
  const logged = t.mock.method(Logger.prototype, "error", () => undefined)
  const { service, log } = createService({ response: new ModelError("groq secret", true) })

  await assert.rejects(service.startGame(ownerId, roomId, body), (e) => {
    assert.ok(e instanceof ServiceUnavailableException)
    assert.doesNotMatch(JSON.stringify(e.getResponse()), /groq secret/)
    return true
  })
  assert.deepEqual(log, ["start", "members", "model", "cancel"])
  assert.equal(logged.mock.callCount(), 1)
})

test("startGame: unexpected failures are not disguised", async () => {
  const failure = new Error("something broke")
  const { service } = createService({ response: failure })
  await assert.rejects(service.startGame(ownerId, roomId, body), (e) => e === failure)
})

test("GameStartBodySchema: trims, 1..2000 characters", () => {
  assert.deepEqual(GameStartBodySchema.parse({ setting: "  нуар " }), { setting: "нуар" })
  assert.ok(GameStartBodySchema.safeParse({ setting: "a".repeat(2000) }).success)
  for (const value of [undefined, "", "   ", "a".repeat(2001), 1]) {
    assert.equal(GameStartBodySchema.safeParse({ setting: value }).success, false)
  }
})

test("RoomsController.startGame: closed POST :id/start, 200, id and body validated", () => {
  const handler = RoomsController.prototype.startGame

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/start")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 200)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "startGame") as Record<
      string,
      { data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])
  const bodyPipe = args
    .flatMap((arg) => arg.pipes)
    .find((pipe) => pipe instanceof ZodValidationPipe && pipe !== UuidPipe)
  assert.ok(bodyPipe instanceof ZodValidationPipe)
  assert.throws(() => bodyPipe.transform({ setting: " " }))

  const responses = Reflect.getMetadata("swagger/apiResponse", handler) as Record<string, unknown>
  for (const status of ["200", "400", "401", "403", "404", "409", "503"]) {
    assert.ok(status in responses, `expected ${status} in Swagger`)
  }
})

test("RoomsController.startGame: passes user, room and body, wraps the answer", async () => {
  const received: unknown[] = []
  const messages = {
    startGame: async (...args: unknown[]) => {
      received.push(args)
      return "Вы в таверне."
    },
  } as unknown as MessagesService
  const controller = new RoomsController(
    {} as RoomsService,
    messages,
    {} as CharactersService,
    {} as InvitationsService,
    {} as MembersService,
  )

  assert.deepEqual(await controller.startGame(ownerId, roomId, body), { text: "Вы в таверне." })
  assert.deepEqual(received, [[ownerId, roomId, body]])
})
