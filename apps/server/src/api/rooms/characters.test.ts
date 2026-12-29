import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ConflictException,
  ForbiddenException,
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
import { CharacterCreateBodySchema, CharacterSchema, type CharacterTemplateData } from "@dnd/shared"
import type { DataSource, Repository } from "typeorm"
import { createInitialState } from "../../engine/initialState.js"
import type { StoryMessage } from "../../model/types.js"
import type { GameData } from "../../types.js"
import { IS_PUBLIC_KEY } from "../auth/guard/decorators/public.decorator.js"
import type { CharacterTemplate } from "../character-templates/character-template.entity.js"
import { CharacterTemplatesService } from "../character-templates/character-templates.service.js"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
import type { UsersService } from "../users/users.service.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import type { RoomMember } from "./entities/room-member.entity.js"
import type { Room } from "./entities/room.entity.js"
import { CharactersService } from "./services/characters.service.js"
import type { InvitationsService } from "./services/invitations.service.js"
import type { MembersService } from "./services/members.service.js"
import type { MessagesService } from "./services/messages.service.js"
import { RoomsService } from "./services/rooms.service.js"
import { PostgresGameStore } from "./store/postgres-game-store.js"

const userId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const otherUserId = "9f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a22"
const roomId = "11111111-1111-4111-8111-111111111111"
const templateId = "33333333-3333-4333-8333-333333333333"
const body = { templateId, name: "Мирра", appearance: "Рыжая, шрам на щеке" }

const templateData: CharacterTemplateData = {
  maxHp: 12,
  armorClass: 16,
  initiativeModifier: 1,
  money: 15,
  skills: { athletics: 5 },
  inventory: [{ kind: "other", name: "Верёвка", description: "15 метров" }],
}
const history: StoryMessage[] = [
  { messageType: "player_text", text: "Привет", characterId: otherUserId, characterName: "Борин" },
]

// Real services and the real store (with its lock) over fake repositories
function createService(
  options: {
    hasUser?: boolean
    hasRoom?: boolean
    isMember?: boolean
    hasTemplate?: boolean
    hasGameStarted?: boolean
    updateError?: Error
  } = {},
) {
  const { hasUser = true, hasRoom = true, isMember = true, hasTemplate = true } = options
  const row = {
    gameState: createInitialState(),
    history,
    summary: "Раньше",
    hasGameStarted: options.hasGameStarted ?? false,
  }
  const updates: GameData[] = []
  const control = { updateError: options.updateError }

  const usersService = {
    findUserById: async (id: string) => (hasUser ? { id } : null),
  } as unknown as UsersService
  const roomRepository = {
    exists: async () => hasRoom,
    findOne: async () => structuredClone(row),
    update: async (_id: string, data: GameData) => {
      if (control.updateError) throw control.updateError
      updates.push(data)
      Object.assign(row, structuredClone(data))
      return { affected: 1 }
    },
  } as unknown as Repository<Room>
  const store = new PostgresGameStore(roomRepository, {} as DataSource)
  const roomsService = new RoomsService(
    {} as DataSource,
    usersService,
    { exists: async () => isMember } as unknown as Repository<RoomMember>,
    roomRepository,
  )
  const template = {
    id: templateId,
    title: "Воин",
    description: "Боец",
    data: templateData,
    createdAt: new Date(),
  }
  const templatesService = new CharacterTemplatesService({
    findOne: async () => (hasTemplate ? template : null),
  } as unknown as Repository<CharacterTemplate>)
  const service = new CharactersService(usersService, roomsService, templatesService, store)
  return { service, store, row, updates, control }
}

// A start succeeds only when nobody holds the room
async function assertRoomIsFree(store: PostgresGameStore) {
  await store.startAction(roomId)
  await store.cancelAction(roomId)
}

test("CharactersService: the character is returned and stored, history and summary are kept", async () => {
  const { service, store, row, updates } = createService()

  const character = await service.createCharacter(userId, roomId, body)

  assert.equal(CharacterSchema.safeParse(character).success, true)
  assert.equal(character.id, userId)
  assert.equal(character.name, "Мирра")
  assert.equal(character.appearance, "Рыжая, шрам на щеке")
  assert.equal(character.hp, 12)
  assert.deepEqual(row.gameState.players, [character])
  assert.equal(updates.length, 1)
  assert.deepEqual(row.history, history)
  assert.equal(row.summary, "Раньше")
  await assertRoomIsFree(store)
})

test("CharactersService: 401 / 404 / 403 write nothing and leave the room free", async () => {
  const cases = [
    [{ hasUser: false }, UnauthorizedException],
    [{ hasRoom: false, isMember: false }, NotFoundException],
    [{ isMember: false }, ForbiddenException],
    [{ hasTemplate: false }, NotFoundException],
  ] as const

  for (const [options, expected] of cases) {
    const { service, store, updates } = createService(options)
    await assert.rejects(service.createCharacter(userId, roomId, body), expected)
    assert.deepEqual(updates, [])
    await assertRoomIsFree(store)
  }
})

test("CharactersService: a started game is 409, the room is free afterwards", async () => {
  const { service, store, updates } = createService({ hasGameStarted: true })

  await assert.rejects(service.createCharacter(userId, roomId, body), ConflictException)
  assert.deepEqual(updates, [])
  await assertRoomIsFree(store)
})

test("CharactersService: a second choice is 409, the first character stays", async () => {
  const { service, store, row } = createService()
  const first = await service.createCharacter(userId, roomId, body)

  await assert.rejects(
    service.createCharacter(userId, roomId, { ...body, name: "Борис" }),
    ConflictException,
  )
  assert.deepEqual(row.gameState.players, [first])
  await assertRoomIsFree(store)
})

test("CharactersService: a busy room is 409 and the running action keeps its lock", async () => {
  const { service, store, updates } = createService()
  await store.startAction(roomId)

  await assert.rejects(service.createCharacter(userId, roomId, body), ConflictException)

  assert.deepEqual(updates, [])
  // rejects if the lock was taken away
  await store.cancelAction(roomId)
})

test("CharactersService: of two simultaneous choices one is 409, after a retry both are stored", async () => {
  const { service, row } = createService()

  const results = await Promise.allSettled([
    service.createCharacter(userId, roomId, body),
    service.createCharacter(otherUserId, roomId, body),
  ])
  const rejected = results.filter((result) => result.status === "rejected")
  assert.equal(rejected.length, 1)
  assert.ok(rejected[0]?.reason instanceof ConflictException)

  const loser = results[0]?.status === "rejected" ? userId : otherUserId
  await service.createCharacter(loser, roomId, body)
  assert.deepEqual(row.gameState.players.map((p) => p.id).sort(), [userId, otherUserId].sort())
})

test("CharactersService: a failed write is not disguised and releases the room", async () => {
  const failure = new Error("connection lost")
  const { service, control } = createService({ updateError: failure })

  await assert.rejects(service.createCharacter(userId, roomId, body), failure)

  control.updateError = undefined
  assert.equal((await service.createCharacter(userId, roomId, body)).id, userId)
})

test("CharacterCreateBodySchema: name required, appearance may be empty, a sent user id is dropped", () => {
  assert.deepEqual(CharacterCreateBodySchema.parse({ ...body, name: " Мирра ", userId }), body)
  assert.ok(CharacterCreateBodySchema.safeParse({ ...body, appearance: "" }).success)
  for (const wrong of [
    {},
    { ...body, templateId: "abc" },
    { ...body, name: "  " },
    { ...body, name: "a".repeat(51) },
    { ...body, appearance: "a".repeat(301) },
    { templateId, name: "Мирра" },
  ]) {
    assert.equal(CharacterCreateBodySchema.safeParse(wrong).success, false)
  }
})

test("RoomsController.createCharacter: closed POST :id/character, 201, id and body validated", () => {
  const handler = RoomsController.prototype.createCharacter

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id/character")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), undefined)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "createCharacter") as Record<
      string,
      { data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])
  const bodyPipe = args
    .flatMap((arg) => arg.pipes)
    .find((pipe) => pipe instanceof ZodValidationPipe && pipe !== UuidPipe)
  assert.ok(bodyPipe instanceof ZodValidationPipe)
  assert.deepEqual(bodyPipe.transform(body), body)
  assert.throws(() => bodyPipe.transform({ ...body, name: " " }))
})

test("RoomsController.createCharacter: Swagger documents 201, 400, 401, 403, 404, 409", () => {
  const responses = Reflect.getMetadata(
    "swagger/apiResponse",
    RoomsController.prototype.createCharacter,
  ) as Record<string, unknown>

  for (const status of ["201", "400", "401", "403", "404", "409"]) {
    assert.ok(status in responses, `expected ${status} in Swagger`)
  }
})

test("RoomsController.createCharacter: passes user, room and body, returns the service result", async () => {
  const received: unknown[] = []
  const character = { id: userId }
  const characters = {
    createCharacter: async (...args: unknown[]) => {
      received.push(args)
      return character
    },
  } as unknown as CharactersService
  const controller = new RoomsController(
    {} as RoomsService,
    {} as MessagesService,
    characters,
    {} as InvitationsService,
    {} as MembersService,
  )

  assert.equal(await controller.createCharacter(userId, roomId, body), character)
  assert.deepEqual(received, [[userId, roomId, body]])
})
