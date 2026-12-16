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
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { zodToOpenApiSchema } from "../../common/utils/zod-to-open-api-schema.js"
import { RoomsService } from "../rooms.service.js"
import { UuidPipe, UuidSchema } from "../../common/pipes/uuid.pipe.js"

@Controller("rooms")
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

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
    return this.roomsService.inviteToRoom(userId, roomId, body.userId)
  }
}
