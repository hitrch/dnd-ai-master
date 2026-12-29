import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from "@nestjs/common"
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js"
import { RoomDetailsResponseSchema } from "@dnd/shared"
import type { DataSource, Repository } from "typeorm"
import { addCharacterToState, createInitialState } from "../../engine/initialState.js"
import { IS_PUBLIC_KEY } from "../auth/guard/decorators/public.decorator.js"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import type { UsersService } from "../users/users.service.js"
import { RoomsController } from "./controllers/rooms.controller.js"
import type { RoomMember } from "./entities/room-member.entity.js"
import type { Room } from "./entities/room.entity.js"
import type { CharactersService } from "./services/characters.service.js"
import type { InvitationsService } from "./services/invitations.service.js"
import type { MembersService } from "./services/members.service.js"
import type { MessagesService } from "./services/messages.service.js"
import { RoomsService } from "./services/rooms.service.js"

const ownerId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const friendId = "9f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a22"
const roomId = "11111111-1111-4111-8111-111111111111"

function createRoom(): Record<string, unknown> {
  const gameState = addCharacterToState(
    createInitialState(),
    { maxHp: 12, armorClass: 15, initiativeModifier: 1, skills: {}, money: 5, inventory: [] },
    { userId: ownerId, name: "Мирра", appearance: "" },
  )
  assert.ok(gameState)
  return {
    id: roomId,
    name: "Пещера",
    ownerId,
    hasGameStarted: true,
    setting: "Тёмный лес",
    gameState: {
      ...gameState,
      worldBook: [{ id: "note-1", text: "Трактирщик — шпион" }],
      enemies: [
        {
          id: "enemy-1",
          name: "Гоблин",
          hp: 5,
          maxHp: 10,
          money: 3,
          armorClass: 13,
          inventory: [],
          initiativeModifier: 2,
          skills: {},
        },
      ],
    },
    history: [
      { messageType: "game_start" },
      { messageType: "model_text", text: "Вы в лесу" },
      {
        messageType: "player_text",
        characterId: ownerId,
        characterName: "Мирра",
        text: "Осматриваюсь",
      },
      { messageType: "tool_calls", calls: [{ name: "roll_check", args: { dc: 15 } }] },
      { messageType: "model_text", text: "Тихо" },
    ],
    summary: "Герои встретились",
    createdAt: new Date("2026-12-28T10:00:00Z"),
  }
}

function createService(
  options: {
    hasUser?: boolean
    hasRoom?: boolean
    isMember?: boolean
    room?: Record<string, unknown>
  } = {},
) {
  const { hasUser = true, hasRoom = true, isMember = true, room = createRoom() } = options
  const roomReads: unknown[] = []
  const memberReads: { where?: unknown; order?: Record<string, unknown> }[] = []
  const service = new RoomsService(
    {} as DataSource,
    {
      findUserById: async () => (hasUser ? { id: ownerId } : null),
    } as unknown as UsersService,
    {
      exists: async () => isMember,
      find: async (findOptions: (typeof memberReads)[number]) => {
        memberReads.push(findOptions)
        return [{ userId: ownerId }, { userId: friendId }]
      },
    } as unknown as Repository<RoomMember>,
    {
      exists: async () => hasRoom,
      findOne: async (findOptions: unknown) => {
        roomReads.push(findOptions)
        return hasRoom ? room : null
      },
    } as unknown as Repository<Room>,
  )
  return { service, roomReads, memberReads }
}

test("RoomsService.getRoomDetails: returns the snapshot and the log, without the master's secrets", async () => {
  const { service } = createService()

  const { room, log } = await service.getRoomDetails(ownerId, roomId)

  const { game, ...info } = room
  assert.deepEqual(info, {
    id: roomId,
    name: "Пещера",
    ownerId,
    hasGameStarted: true,
    setting: "Тёмный лес",
    members: [{ userId: ownerId }, { userId: friendId }],
  })
  assert.deepEqual(game.enemies, [{ id: "enemy-1", name: "Гоблин", health: "wounded" }])
  assert.deepEqual(
    game.players.map((player) => player.name),
    ["Мирра"],
  )
  assert.equal("worldBook" in game, false)
  assert.deepEqual(log, {
    summary: "Герои встретились",
    messages: [
      { messageType: "model_text", text: "Вы в лесу" },
      {
        messageType: "player_text",
        characterId: ownerId,
        characterName: "Мирра",
        text: "Осматриваюсь",
      },
      { messageType: "model_text", text: "Тихо" },
    ],
  })
})

test("RoomsService.getRoomDetails: the response matches RoomDetailsResponseSchema without extra fields", async () => {
  const response = await createService().service.getRoomDetails(ownerId, roomId)

  assert.deepEqual(RoomDetailsResponseSchema.parse(response), response)
})

test("RoomsService.getRoomDetails: works before the start of the game", async () => {
  const room = {
    ...createRoom(),
    hasGameStarted: false,
    setting: null,
    gameState: createInitialState(),
    history: [],
    summary: "",
  }

  const response = await createService({ room }).service.getRoomDetails(ownerId, roomId)

  assert.equal(response.room.setting, null)
  assert.equal(response.room.hasGameStarted, false)
  assert.deepEqual(response.room.game.players, [])
  assert.deepEqual(response.log, { summary: "", messages: [] })
})

test("RoomsService.getRoomDetails: the state and the history come from a single read of the room", async () => {
  const { service, roomReads } = createService()
  await service.getRoomDetails(ownerId, roomId)

  assert.equal(roomReads.length, 1)
})

test("RoomsService.getRoomDetails: members are read for this room, the oldest first, userId breaks ties", async () => {
  const { service, memberReads } = createService()
  await service.getRoomDetails(ownerId, roomId)

  assert.equal(memberReads.length, 1)
  assert.deepEqual(memberReads[0]?.where, { roomId })
  assert.deepEqual(Object.entries(memberReads[0]?.order ?? {}), [
    ["joinedAt", "ASC"],
    ["userId", "ASC"],
  ])
})

test("RoomsService.getRoomDetails: broken stored data is an error that names the room", async () => {
  const brokenState = { ...createRoom(), gameState: { location: null } }
  // Rooms saved before the author was added to messages
  const oldHistory = { ...createRoom(), history: [{ messageType: "player_text", text: "Привет" }] }

  for (const room of [brokenState, oldHistory]) {
    await assert.rejects(
      createService({ room }).service.getRoomDetails(ownerId, roomId),
      new RegExp(roomId),
    )
  }
})

test("RoomsService.getRoomDetails: user no longer exists -> 401, unknown room -> 404, outsider -> 403; the room is not read", async () => {
  const cases = [
    { options: { hasUser: false }, error: UnauthorizedException },
    { options: { hasRoom: false }, error: NotFoundException },
    { options: { isMember: false }, error: ForbiddenException },
  ]
  for (const { options, error } of cases) {
    const { service, roomReads } = createService(options)
    await assert.rejects(service.getRoomDetails(ownerId, roomId), error)
    assert.equal(roomReads.length, 0)
  }
})

test("RoomDetailsResponseSchema: ids of the room, the owner and members are UUIDs", async () => {
  const valid = await createService().service.getRoomDetails(ownerId, roomId)
  const isValid = (room: object) =>
    RoomDetailsResponseSchema.safeParse({ ...valid, room: { ...valid.room, ...room } }).success

  assert.equal(isValid({}), true)
  assert.equal(isValid({ id: "abc" }), false)
  assert.equal(isValid({ ownerId: "abc" }), false)
  assert.equal(isValid({ members: [{ userId: "abc" }] }), false)
})

test("RoomsController.getRoom: GET /rooms/:id, protected, :id via UuidPipe, Swagger codes", () => {
  const handler = RoomsController.prototype.getRoom

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.GET)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, RoomsController, "getRoom") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  assert.deepEqual(args.find((arg) => arg.data === "id")?.pipes, [UuidPipe])

  const responses = Reflect.getMetadata("swagger/apiResponse", handler) as Record<string, unknown>
  assert.deepEqual(Object.keys(responses).sort(), ["200", "400", "401", "403", "404"])
})

test("RoomsController.getRoom: passes the current user and the room id, returns the service result", async () => {
  const received: unknown[] = []
  const response = {}
  const service = {
    getRoomDetails: async (...args: unknown[]) => {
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
  ).getRoom(ownerId, roomId)

  assert.deepEqual(received, [[ownerId, roomId]])
  assert.equal(result, response)
})
