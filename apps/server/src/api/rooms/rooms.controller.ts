import { Body, Controller, Post } from "@nestjs/common"
import { ZodValidationPipe } from "../common/zod-validation.pipe.js"
import { type RoomCreateBody, RoomCreateBodySchema, RoomCreateResponseSchema } from "@dnd/shared"
import { CurrentUser } from "../auth/guard/current-user.decorator.js"
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { zodToOpenApiSchema } from "../common/zod-to-open-api-schema.js"
import { RoomsService } from "./rooms.service.js"

@Controller("rooms")
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Post()
  @ApiBody({ schema: zodToOpenApiSchema(RoomCreateBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(RoomCreateResponseSchema),
    description: "Room created",
  })
  @ApiBadRequestResponse({ description: "Request body failed validation" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  async createRoom(
    @Body(new ZodValidationPipe(RoomCreateBodySchema)) body: RoomCreateBody,
    @CurrentUser() ownerId: string,
  ) {
    return this.roomsService.createRoom(ownerId, body)
  }
}
