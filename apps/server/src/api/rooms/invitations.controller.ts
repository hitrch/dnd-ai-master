import { Controller, Get } from "@nestjs/common"
import { ApiOkResponse, ApiUnauthorizedResponse } from "@nestjs/swagger"
import { zodToOpenApiSchema } from "../common/utils/zod-to-open-api-schema.js"
import { type InvitationResponseItem, InvitationsResponseSchema } from "@dnd/shared"
import { CurrentUser } from "../auth/guard/current-user.decorator.js"
import { RoomsService } from "./rooms.service.js"

@Controller("invitations")
export class InvitationsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Get()
  @ApiOkResponse({
    schema: zodToOpenApiSchema(InvitationsResponseSchema),
    description: "Invitations for user",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  async getInvitations(@CurrentUser() userId: string): Promise<InvitationResponseItem[]> {
    return this.roomsService.getInvitationsForUserId(userId)
  }
}
