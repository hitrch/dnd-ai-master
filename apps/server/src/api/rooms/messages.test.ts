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
import { MessageRequestSchema } from "@dnd/shared"
import type { DataSource, Repository } from "typeorm"
import { addCharacterToState, createInitialState } from "../../engine/initialState.js"
import { ModelError } from "../../model/modelError.js"
import type { ModelProvider, ModelResponse, StoryMessage } from "../../model/types.js"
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

const userId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const roomId = "11111111-1111-4111-8111-111111111111"
const otherRoomId = "22222222-2222-4222-8222-222222222222"

const modelText = (text: string): ModelResponse => ({ messageType: "model_text", text })

const friendId = "9f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a22"
const enemyId = "enemy-1"

function stateWithCharacters() {
  let state = createInitialState()
  for (const [id, name] of [
    [userId, "Мирра"],
    [friendId, "Борис"],
  ] as const) {
    const next = addCharacterToState(
      state,
      { maxHp: 12, armorClass: 15, initiativeModifier: 1, skills: {}, money: 0, inventory: [] },
      { userId: id, name, appearance: "" },
    )
    assert.ok(next)
    state = next
  }
  return state
}

// Real RoomsService and Master over fake repositories, store and model
function createService(
  options: {
    hasUser?: boolean
    hasRoom?: boolean
    isMember?: boolean
    hasGameStarted?: boolean
    responses?: unknown[]
    startError?: Error
    // Whose turn it is; no combat by default
    activeCreatureId?: string
  } = {},
) {
  const { hasUser = true, hasRoom = true, isMember = true, hasGameStarted = true } = options
  const responses = [...(options.responses ?? [modelText("Вокруг тихо.")])]
  const log: string[] = []
  const memberLookups: unknown[] = []
  const requests: StoryMessage[][] = []
  const commits: { roomId: string; data: GameData }[] = []

  const usersService = {
    findUserById: async () => (hasUser ? { id: userId } : null),
  } as unknown as UsersService
  const roomsService = new RoomsService(
    {} as DataSource,
    usersService,
    {
      exists: async ({ where }: { where: unknown }) => {
        memberLookups.push(where)
        return isMember
      },
    } as unknown as Repository<RoomMember>,
    {
      exists: async () => hasRoom,
      findOne: async () => (hasRoom ? { hasGameStarted } : null),
    } as unknown as Repository<Room>,
  )
  const store = {
    startAction: async (id: string): Promise<GameData> => {
      if (options.startError) throw options.startError
      log.push(`start ${id}`)
      const { activeCreatureId } = options
      const gameState = {
        ...stateWithCharacters(),
        combat: activeCreatureId
          ? { order: [userId, friendId, enemyId], round: 1, activeCreatureId }
          : null,
      }
      return { gameState, history: [], summary: "", setting: null }
    },
    commitAction: async (id: string, data: GameData) => {
      log.push(`commit ${id}`)
      commits.push({ roomId: id, data })
    },
    cancelAction: async (id: string) => {
      log.push(`cancel ${id}`)
    },
  } as unknown as PostgresGameStore
  const model: ModelProvider = {
    generate: async (messages) => {
      requests.push(structuredClone(messages))
      const response = responses.shift()
      if (response instanceof Error) throw response
      return response as ModelResponse
    },
  }
  const service = new MessagesService(usersService, roomsService, store, model)
  return { service, log, memberLookups, requests, commits }
}

test("MessagesService: a member's text goes to the model, the answer is committed and returned", async () => {
  const { service, log, memberLookups, requests, commits } = createService()

  assert.equal(await service.processMessage(userId, roomId, "Осматриваюсь"), "Вокруг тихо.")

  assert.deepEqual(memberLookups, [{ userId, roomId }])
  assert.deepEqual(requests, [
    [
      {
        messageType: "player_text",
        text: "Мирра: Осматриваюсь",
        characterId: userId,
        characterName: "Мирра",
      },
    ],
  ])
  assert.deepEqual(log, [`start ${roomId}`, `commit ${roomId}`])
  assert.deepEqual(commits[0]?.data.history, [
    {
      messageType: "player_text",
      text: "Осматриваюсь",
      characterId: userId,
      characterName: "Мирра",
    },
    { messageType: "model_text", text: "Вокруг тихо." },
  ])
})

test("MessagesService: another player's turn is 409, checked under the lock, the model is not called", async () => {
  const { service, log, requests } = createService({ activeCreatureId: friendId })

  await assert.rejects(service.processMessage(userId, roomId, "Бью"), ConflictException)
  assert.deepEqual(log, [`start ${roomId}`, `cancel ${roomId}`])
  assert.deepEqual(requests, [])
})

test("MessagesService: in combat the active player may write", async () => {
  const { service } = createService({ activeCreatureId: userId })
  assert.equal(await service.processMessage(userId, roomId, "Бью"), "Вокруг тихо.")
})

test("MessagesService: on an enemy's turn anyone may write, otherwise the room would be stuck", async () => {
  for (const sender of [userId, friendId]) {
    const { service } = createService({ activeCreatureId: enemyId })
    assert.equal(await service.processMessage(sender, roomId, "Что там?"), "Вокруг тихо.")
  }
})

test("MessagesService: each message works with its own room", async () => {
  const { service, log } = createService({ responses: [modelText("1"), modelText("2")] })

  await service.processMessage(userId, roomId, "a")
  await service.processMessage(userId, otherRoomId, "b")

  assert.deepEqual(log, [
    `start ${roomId}`,
    `commit ${roomId}`,
    `start ${otherRoomId}`,
    `commit ${otherRoomId}`,
  ])
})

test("MessagesService: 401 / 404 / 403 / 409 stop before the game and the model are touched", async () => {
  const cases = [
    [{ hasUser: false }, UnauthorizedException],
    [{ hasRoom: false, isMember: false }, NotFoundException],
    [{ isMember: false }, ForbiddenException],
    // An outsider must not learn whether the game has started
    [{ isMember: false, hasGameStarted: false }, ForbiddenException],
    [{ hasGameStarted: false }, ConflictException],
  ] as const

  for (const [options, expected] of cases) {
    const { service, log, requests } = createService(options)
    await assert.rejects(service.processMessage(userId, roomId, "a"), expected)
    assert.deepEqual(log, [])
    assert.deepEqual(requests, [])
  }
})

test("MessagesService: an unexpected failure cancels the action and is not disguised", async () => {
  const failure = new Error("something broke")
  const { service, log } = createService({ responses: [failure] })

  await assert.rejects(service.processMessage(userId, roomId, "a"), failure)
  assert.deepEqual(log, [`start ${roomId}`, `cancel ${roomId}`])
})

test("MessagesService: a busy room is 409, the running action is not cancelled", async () => {
  const { service, log, requests } = createService({ startError: new RoomBusyError("busy") })

  await assert.rejects(service.processMessage(userId, roomId, "a"), ConflictException)
  assert.deepEqual(log, [])
  assert.deepEqual(requests, [])
})

test("MessagesService: other storage failures are not turned into 409", async () => {
  const failure = new Error("broken data")
  const { service } = createService({ startError: failure })

  await assert.rejects(service.processMessage(userId, roomId, "a"), failure)
})

test("MessagesService: ModelError is 503, details go to the log and not to the client", async (t) => {
  const logged = t.mock.method(Logger.prototype, "error", () => undefined)
  const { service, log } = createService({ responses: [new ModelError("groq secret", true)] })

  await assert.rejects(service.processMessage(userId, roomId, "a"), (e) => {
    assert.ok(e instanceof ServiceUnavailableException)
    assert.doesNotMatch(JSON.stringify(e.getResponse()), /groq secret/)
    return true
  })
  assert.deepEqual(log, [`start ${roomId}`, `cancel ${roomId}`])
  assert.equal(logged.mock.callCount(), 1)
  assert.match(String(logged.mock.calls[0]?.arguments[0]), /groq secret/)
})

test("MessagesService: the round limit comes from setup, not the default of 5", async () => {
  const toolCall = {
    messageType: "tool_calls",
    calls: [{ id: "1", name: "unknown_tool", args: {} }],
  }
  const responses = [...Array.from({ length: 11 }, () => toolCall), modelText("Готово")]
  const { service, requests } = createService({ responses })

  assert.equal(await service.processMessage(userId, roomId, "a"), "Готово")
  assert.equal(requests.length, 12)
})

test("MessageRequestSchema: trims, 1..2000 characters", () => {
  assert.deepEqual(MessageRequestSchema.parse({ text: "  иду  " }), { text: "иду" })
  assert.ok(MessageRequestSchema.safeParse({ text: "a".repeat(2000) }).success)
  for (const body of [{}, { text: "" }, { text: "   " }, { text: "a".repeat(2001) }, { text: 1 }]) {
    assert.equal(MessageRequestSchema.safeParse(body).success, false)
  }
})

test("RoomsController.processPlayerMessage: closed POST :id/messages, 200, id and body validated", () => {
  const handler = RoomsController.prototype.processPlayerMessage

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/messages")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 200)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "processPlayerMessage") as Record<
      string,
      { data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])
  const bodyPipe = args
    .flatMap((arg) => arg.pipes)
    .find((pipe) => pipe instanceof ZodValidationPipe && pipe !== UuidPipe)
  assert.ok(bodyPipe instanceof ZodValidationPipe)
  assert.throws(() => bodyPipe.transform({ text: " " }))
})

test("RoomsController.processPlayerMessage: Swagger documents 200, 400, 401, 403, 404, 409, 503", () => {
  const responses = Reflect.getMetadata(
    "swagger/apiResponse",
    RoomsController.prototype.processPlayerMessage,
  ) as Record<string, unknown>

  for (const status of ["200", "400", "401", "403", "404", "409", "503"]) {
    assert.ok(status in responses, `expected ${status} in Swagger`)
  }
})

test("RoomsController.processPlayerMessage: passes user, room and text, wraps the answer", async () => {
  const received: unknown[] = []
  const messages = {
    processMessage: async (...args: unknown[]) => {
      received.push(args)
      return "Вокруг тихо."
    },
  } as unknown as MessagesService
  const controller = new RoomsController(
    {} as RoomsService,
    messages,
    {} as CharactersService,
    {} as InvitationsService,
    {} as MembersService,
  )

  const result = await controller.processPlayerMessage(userId, roomId, { text: "Осматриваюсь" })

  assert.deepEqual(result, { text: "Вокруг тихо." })
  assert.deepEqual(received, [[userId, roomId, "Осматриваюсь"]])
})
