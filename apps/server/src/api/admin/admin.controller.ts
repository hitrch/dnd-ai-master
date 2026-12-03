import { Controller, Get, UseGuards } from "@nestjs/common"
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { AdminService } from "./admin.service.js"
import { Roles } from "./guard/roles.decorator.js"
import { RolesGuard } from "./guard/roles.guard.js"
import { type AdminUsersResponse, AdminUsersResponseSchema } from "@dnd/shared"
import { zodToOpenApiSchema } from "../common/zod-to-open-api-schema.js"

@ApiTags("admin")
@UseGuards(RolesGuard)
@Roles("admin")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
@ApiForbiddenResponse({ description: "User does not have the required role" })
@Controller("admin")
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get("users")
  @ApiOkResponse({
    schema: zodToOpenApiSchema(AdminUsersResponseSchema),
    description: "List of users retrieved",
  })
  async getUsers(): Promise<AdminUsersResponse> {
    return this.adminService.getUsers()
  }
}
