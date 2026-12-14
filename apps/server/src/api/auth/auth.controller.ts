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
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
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
import { zodToOpenApiSchema } from "../common/utils/zod-to-open-api-schema.js"
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { Public } from "./guard/decorators/public.decorator.js"
import { CurrentUser } from "./guard/decorators/current-user.decorator.js"
import type { Response, Request } from "express"
import {
  LOGOUT_HEADERS,
  REFRESH_COOKIE_HEADERS,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_OPTIONS,
} from "./refresh-cookie.js"
import { minutes, Throttle } from "@nestjs/throttler"

const LOGIN_THROTTLE = { limit: 5, ttl: minutes(1) }
const REGISTER_THROTTLE = { limit: 3, ttl: minutes(1) }

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post("register")
  @ApiBody({ schema: zodToOpenApiSchema(RegisterBodySchema) })
  @Throttle({ default: REGISTER_THROTTLE })
  @ApiTooManyRequestsResponse({ description: "Too many requests, please try again later." })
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
  @Throttle({ default: LOGIN_THROTTLE })
  @ApiTooManyRequestsResponse({ description: "Too many requests, please try again later." })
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
    headers: LOGOUT_HEADERS,
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const refreshCookieToken = this.getRefreshCookie(req)
    try {
      const { accessToken, refreshToken, refreshTokenExpiresAt } =
        await this.authService.refreshTokens(refreshCookieToken)
      this.setRefreshTokenCookie(res, refreshToken, refreshTokenExpiresAt)
      return { accessToken }
    } catch (e) {
      if (!(e instanceof UnauthorizedException)) throw e
      this.clearRefreshCookie(res)
      throw e
    }
  }

  @Public()
  @Post("logout")
  @ApiCookieAuth(REFRESH_COOKIE_NAME)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: "User logged out",
    headers: LOGOUT_HEADERS,
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshCookieToken = this.getRefreshCookie(req)
    await this.authService.logout(refreshCookieToken)
    // Clear the cookie only after the session is deleted: if the DB call fails, the client keeps it and can retry logout.
    this.clearRefreshCookie(res)
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_OPTIONS)
  }

  private getRefreshCookie(req: Request): string | undefined {
    const raw: unknown = req.cookies[REFRESH_COOKIE_NAME]
    return typeof raw === "string" ? raw : undefined
  }

  private setRefreshTokenCookie(res: Response, refreshToken: string, expiresAt: Date) {
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, { ...REFRESH_COOKIE_OPTIONS, expires: expiresAt })
  }
}
