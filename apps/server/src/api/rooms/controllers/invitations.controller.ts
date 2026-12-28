import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from "@nestjs/common"
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { zodToOpenApiSchema } from "../../common/utils/zod-to-open-api-schema.js"
import {
  type InvitationResponseItem,
  InvitationsResponseSchema,
  type RoomResponse,
  RoomResponseSchema,
} from "@dnd/shared"
import { CurrentUser } from "../../auth/guard/decorators/current-user.decorator.js"
import { UuidPipe, UuidSchema } from "../../common/pipes/uuid.pipe.js"
import { InvitationsService } from "../services/invitations.service.js"

@Controller("invitations")
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Get()
  @ApiOkResponse({
    schema: zodToOpenApiSchema(InvitationsResponseSchema),
    description: "Invitations for user",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  async getInvitations(@CurrentUser() userId: string): Promise<InvitationResponseItem[]> {
    return this.invitationsService.getInvitationsForUserId(userId)
  }

  @Post(":id/accept")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    schema: zodToOpenApiSchema(RoomResponseSchema),
    description: "Invitation accepted",
  })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiNotFoundResponse({ description: "Invitation not found" })
  @ApiConflictResponse({
    description:
      "Room is full, or invitation is already processed, or the game has already started, or the room is busy",
  })
  async acceptInvitation(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) invitationId: string,
  ): Promise<RoomResponse> {
    return this.invitationsService.acceptInvitation(userId, invitationId)
  }

  @Delete(":id")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Invitation deleted" })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiNotFoundResponse({ description: "Invitation not found" })
  async declineInvitation(
    @CurrentUser() userId: string,
    @Param("id", UuidPipe) invitationId: string,
  ): Promise<void> {
    await this.invitationsService.declineInvitation(userId, invitationId)
  }
}
