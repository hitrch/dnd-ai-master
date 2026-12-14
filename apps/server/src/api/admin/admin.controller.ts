import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from "@nestjs/common"
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { AdminService } from "./admin.service.js"
import { Roles } from "../auth/guard/decorators/roles.decorator.js"
import { RolesGuard } from "../auth/guard/roles.guard.js"
import {
  type ManagedUser,
  ManagedUserSchema,
  ManagedUsersResponseSchema,
  type UpdateUserRoleBody,
  UpdateUserRoleBodySchema,
} from "@dnd/shared"
import { zodToOpenApiSchema } from "../common/utils/zod-to-open-api-schema.js"
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
import { CurrentUser } from "../auth/guard/decorators/current-user.decorator.js"
import { UuidPipe, UuidSchema } from "../common/pipes/uuid.pipe.js"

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
    schema: zodToOpenApiSchema(ManagedUsersResponseSchema),
    description: "List of users retrieved",
  })
  async getUsers(): Promise<ManagedUser[]> {
    return this.adminService.getUsers()
  }

  @Patch("users/:id/role")
  @ApiBody({ schema: zodToOpenApiSchema(UpdateUserRoleBodySchema) })
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @ApiOkResponse({
    schema: zodToOpenApiSchema(ManagedUserSchema),
    description: "User with the requested role",
  })
  @ApiBadRequestResponse({ description: "Invalid id or unknown role" })
  @ApiNotFoundResponse({ description: "User not found" })
  @ApiForbiddenResponse({
    description: "User does not have the required role or tries to change their own role",
  })
  async updateUserRole(
    @CurrentUser() adminId: string,
    @Param("id", UuidPipe) targetId: string,
    @Body(new ZodValidationPipe(UpdateUserRoleBodySchema)) body: UpdateUserRoleBody,
  ): Promise<ManagedUser> {
    return this.adminService.updateUserRole(adminId, targetId, body.role)
  }

  @Delete("users/:id")
  @ApiParam({ name: "id", schema: zodToOpenApiSchema(UuidSchema) })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: "User deleted",
  })
  @ApiBadRequestResponse({ description: "Invalid id" })
  @ApiNotFoundResponse({ description: "User not found" })
  @ApiForbiddenResponse({
    description: "User does not have the required role or tries to delete own account",
  })
  async deleteUserById(
    @CurrentUser() adminId: string,
    @Param("id", UuidPipe) targetId: string,
  ): Promise<void> {
    await this.adminService.deleteUserById(adminId, targetId)
  }
}
