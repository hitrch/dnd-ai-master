import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common"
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
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { Public } from "./guard/public.decorator.js"
import { CurrentUser } from "./guard/current-user.decorator.js"
import type { Response, Request } from "express"
import {
  REFRESH_COOKIE_HEADERS,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_OPTIONS,
} from "./refresh-cookie.js"

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post("register")
  @ApiBody({ schema: zodToOpenApiSchema(RegisterBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(AuthTokensResponseSchema),
    headers: REFRESH_COOKIE_HEADERS,
    description: "User registered",
  })
  @ApiConflictResponse({ description: "User already exists" })
  @ApiBadRequestResponse({ description: "Request body failed validation" })
  async register(
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(RegisterBodySchema)) body: RegisterBody,
  ): Promise<AuthTokensResponse> {
    const { accessToken, refreshToken, refreshTokenExpiresAt } =
      await this.authService.register(body)
    this.setRefreshTokenCookie(res, refreshToken, refreshTokenExpiresAt)
    return { accessToken }
  }

  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiBody({ schema: zodToOpenApiSchema(LoginBodySchema) })
  @ApiOkResponse({
    schema: zodToOpenApiSchema(AuthTokensResponseSchema),
    headers: REFRESH_COOKIE_HEADERS,
    description: "User logged in",
  })
  @ApiUnauthorizedResponse({ description: "Invalid email or password" })
  async login(
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(LoginBodySchema)) body: LoginBody,
  ): Promise<AuthTokensResponse> {
    const { accessToken, refreshToken, refreshTokenExpiresAt } = await this.authService.login(body)
    this.setRefreshTokenCookie(res, refreshToken, refreshTokenExpiresAt)
    return { accessToken }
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

  @Public()
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_COOKIE_NAME)
  @ApiOkResponse({
    schema: zodToOpenApiSchema(AuthTokensResponseSchema),
    headers: REFRESH_COOKIE_HEADERS,
    description: "Tokens refreshed",
  })
  @ApiUnauthorizedResponse({
    description: "Missing, invalid, expired or already used refresh token",
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const raw = req.cookies[REFRESH_COOKIE_NAME]
    const refreshCookieToken = typeof raw === "string" ? raw : undefined
    const { accessToken, refreshToken, refreshTokenExpiresAt } =
      await this.authService.refreshTokens(refreshCookieToken)
    this.setRefreshTokenCookie(res, refreshToken, refreshTokenExpiresAt)
    return { accessToken }
  }

  private setRefreshTokenCookie(res: Response, refreshToken: string, expiresAt: Date) {
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, { ...REFRESH_COOKIE_OPTIONS, expires: expiresAt })
  }
}
