import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from "@nestjs/common"
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe.js"
import {
  RoomsResponseSchema,
  type RoomCreateBody,
  RoomCreateBodySchema,
  RoomResponseSchema,
  type RoomUpdateBody,
  RoomUpdateBodySchema,
  type RoomResponse,
  InvitationCreateResponseSchema,
  InvitationCreateBodySchema,
  type InvitationCreateBody,
  type InvitationCreateResponse,
  MessageRequestSchema,
  type MessageRequestBody,
  type MessageResponse,
  MessageResponseSchema,
  CharacterCreateBodySchema,
  type CharacterCreateBody,
  CharacterSchema,
  type Character,
  type GameStartBody,
  GameStartBodySchema,
  type GameStartResponse,
  GameStartResponseSchema,
  type RoomDetailsResponse,
  RoomDetailsResponseSchema,
} from "@dnd/shared"
import { CurrentUser } from "../../auth/guard/decorators/current-user.decorator.js"
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { zodToOpenApiSchema } from "../../common/utils/zod-to-open-api-schema.js"
import { RoomsService } from "../services/rooms.service.js"
import { UuidPipe, UuidSchema } from "../../common/pipes/uuid.pipe.js"
import { MessagesService } from "../services/messages.service.js"
import { CharactersService } from "../services/characters.service.js"
import { InvitationsService } from "../services/invitations.service.js"
import { MembersService } from "../services/members.service.js"

@Controller("rooms")
export class RoomsController {
  constructor(
    private readonly roomsService: RoomsService,
    private readonly messagesService: MessagesService,
    private readonly charactersService: CharactersService,
    private readonly invitationsService: InvitationsService,
    private readonly membersService: MembersService,
  ) {}

  @Post()
  @ApiBody({ schema: zodToOpenApiSchema(RoomCreateBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(RoomResponseSchema),
    description: "Room created",
  })
  @ApiBadRequestResponse({ description: "Request body failed validation" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  async createRoom(
    @Body(new ZodValidationPipe(RoomCreateBodySchema)) body: RoomCreateBody,
    @CurrentUser() ownerId: string,
  ): Promise<RoomResponse> {
    return this.roomsService.createRoom(ownerId, body)
  }

  @Get()
  @ApiOkResponse({
    schema: zodToOpenApiSchema(RoomsResponseSchema),
    description: "Rooms for user",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  async getRoomsForUserId(@CurrentUser() userId: string): Promise<RoomResponse[]> {
    return this.roomsService.getRoomsForUserId(userId)
  }

  @Patch(":id")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiBody({ schema: zodToOpenApiSchema(RoomUpdateBodySchema) })
  @ApiOkResponse({
    schema: zodToOpenApiSchema(RoomResponseSchema),
    description: "Room updated",
  })
  @ApiBadRequestResponse({ description: "Invalid id or request body" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "Only the room owner can rename the room" })
  @ApiNotFoundResponse({ description: "Room not found" })
  async updateRoom(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
    @Body(new ZodValidationPipe(RoomUpdateBodySchema)) body: RoomUpdateBody,
  ): Promise<RoomResponse> {
    return this.roomsService.updateRoom(userId, roomId, body)
  }

  @Delete(":id")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: "Room deleted",
  })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "Only the room owner can delete the room" })
  @ApiNotFoundResponse({ description: "Room not found" })
  async deleteRoomById(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
  ): Promise<void> {
    await this.roomsService.deleteRoomById(userId, roomId)
  }

  @Post(":id/invitations")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiBody({ schema: zodToOpenApiSchema(InvitationCreateBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(InvitationCreateResponseSchema),
    description: "Invitation sent",
  })
  @ApiBadRequestResponse({ description: "Invalid id or request body" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "Only the room owner can send invitation" })
  @ApiNotFoundResponse({ description: "Room or the recipient are not found" })
  @ApiConflictResponse({
    description:
      "The recipient is already in the room or the invitation has already been sent or the game has already started",
  })
  async inviteToRoom(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
    @Body(new ZodValidationPipe(InvitationCreateBodySchema)) body: InvitationCreateBody,
  ): Promise<InvitationCreateResponse> {
    return this.invitationsService.inviteToRoom(userId, roomId, body.userId)
  }

  // temporary api till websockets added
  @Post(":id/messages")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiBody({ schema: zodToOpenApiSchema(MessageRequestSchema) })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    schema: zodToOpenApiSchema(MessageResponseSchema),
    description: "User message processed",
  })
  @ApiBadRequestResponse({ description: "Invalid id or request body" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "User not in the room" })
  @ApiNotFoundResponse({ description: "Room not found" })
  @ApiConflictResponse({
    description:
      "Room already has active action, or the game has not yet started, or it's not your turn",
  })
  @ApiServiceUnavailableResponse({ description: "Model unavailable, try again later" })
  async processPlayerMessage(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
    @Body(new ZodValidationPipe(MessageRequestSchema)) body: MessageRequestBody,
  ): Promise<MessageResponse> {
    const result = await this.messagesService.processMessage(userId, roomId, body.text)
    return { text: result }
  }

  @Post(":id/character")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiBody({ schema: zodToOpenApiSchema(CharacterCreateBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(CharacterSchema),
    description: "Character created",
  })
  @ApiBadRequestResponse({ description: "Invalid id or request body" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "User not in the room" })
  @ApiNotFoundResponse({ description: "Room not found or no such template exists" })
  @ApiConflictResponse({
    description:
      "Room already has active action or character already created or game has already started",
  })
  async createCharacter(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
    @Body(new ZodValidationPipe(CharacterCreateBodySchema)) body: CharacterCreateBody,
  ): Promise<Character> {
    return this.charactersService.createCharacter(userId, roomId, body)
  }

  @Post(":id/start")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiBody({ schema: zodToOpenApiSchema(GameStartBodySchema) })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    schema: zodToOpenApiSchema(GameStartResponseSchema),
    description: "The Game has started",
  })
  @ApiBadRequestResponse({ description: "Invalid id or request body" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "User is not the owner of the room" })
  @ApiNotFoundResponse({ description: "Room not found" })
  @ApiConflictResponse({
    description: "The Game has already started, or not all users created players, or room is busy",
  })
  @ApiServiceUnavailableResponse({ description: "Model unavailable, try again later" })
  async startGame(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
    @Body(new ZodValidationPipe(GameStartBodySchema)) body: GameStartBody,
  ): Promise<GameStartResponse> {
    const result = await this.messagesService.startGame(userId, roomId, body)
    return { text: result }
  }

  @Get(":id")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiOkResponse({
    schema: zodToOpenApiSchema(RoomDetailsResponseSchema),
    description: "Room state",
  })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "User is not in the room" })
  @ApiNotFoundResponse({ description: "Room not found" })
  async getRoom(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
  ): Promise<RoomDetailsResponse> {
    return this.roomsService.getRoomDetails(userId, roomId)
  }

  @Post(":id/leave")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "User left the room" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "User is not in the room" })
  @ApiNotFoundResponse({ description: "Room not found" })
  @ApiConflictResponse({ description: "The room is busy" })
  async leaveRoom(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) roomId: string,
  ): Promise<void> {
    await this.membersService.leaveRoom(userId, roomId)
  }

  @Delete(":id/members/:userId")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiParam({ name: "userId", schema: zodToOpenApiSchema(UuidSchema) })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "The user was kicked" })
  @ApiBadRequestResponse({ description: "Invalid room or user id" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({ description: "Is not owner or tries to kick himself" })
  @ApiNotFoundResponse({ description: "Room not found, or user is not in the room" })
  @ApiConflictResponse({ description: "The room is busy" })
  async kickRoomMember(
    @CurrentUser() ownerId: string,
    @Param("id", UuidPipe) roomId: string,
    @Param("userId", UuidPipe) userId: string,
  ): Promise<void> {
    await this.membersService.kickRoomMember(ownerId, userId, roomId)
  }
}
