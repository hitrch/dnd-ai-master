import { Body, Controller, Get, HttpCode, HttpStatus, Post } from "@nestjs/common"
import { AuthService } from "./auth.service.js"
import { ZodValidationPipe } from "../common/zod-validation.pipe.js"
import {
  type AuthTokensResponse,
  AuthTokensResponseSchema,
  type LoginBody,
  LoginBodySchema,
  type RegisterBody,
  RegisterBodySchema,
  type MeResponse,
  MeResponseSchema,
} from "@dnd/shared"
import { zodToOpenApiSchema } from "../common/zod-to-open-api-schema.js"
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { Public } from "./guard/public.decorator.js"
import { CurrentUser } from "./guard/current-user.decorator.js"

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post("register")
  @ApiBody({ schema: zodToOpenApiSchema(RegisterBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(AuthTokensResponseSchema),
    description: "User registered",
  })
  @ApiConflictResponse({ description: "User already exists" })
  @ApiBadRequestResponse({ description: "Request body failed validation" })
  async register(
    @Body(new ZodValidationPipe(RegisterBodySchema)) body: RegisterBody,
  ): Promise<AuthTokensResponse> {
    return this.authService.register(body)
  }

  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiBody({ schema: zodToOpenApiSchema(LoginBodySchema) })
  @ApiOkResponse({
    schema: zodToOpenApiSchema(AuthTokensResponseSchema),
    description: "User logged in",
  })
  @ApiUnauthorizedResponse({ description: "Invalid email or password" })
  async login(
    @Body(new ZodValidationPipe(LoginBodySchema)) body: LoginBody,
  ): Promise<AuthTokensResponse> {
    return this.authService.login(body)
  }

  @Get("me")
  @ApiBearerAuth()
  @ApiOkResponse({
    schema: zodToOpenApiSchema(MeResponseSchema),
    description: "Current user found",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  async getCurrentUser(@CurrentUser() id: string): Promise<MeResponse> {
    return this.authService.getCurrentUser(id)
  }
}
