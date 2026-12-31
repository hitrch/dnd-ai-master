import { Injectable, UnauthorizedException } from "@nestjs/common"
import type { LoginBody, MeResponse, RegisterBody } from "@dnd/shared"
import { UsersService } from "../users/users.service.js"
import argon2 from "argon2"
import { JwtService } from "@nestjs/jwt"
import type { User } from "../users/user.entity.js"
import { SessionsService } from "./sessions/sessions.service.js"
import { INVALID_ACCESS_TOKEN } from "./guard/guard.types.js"
import { randomBytes } from "node:crypto"

export type AuthTokens = {
  accessToken: string
  refreshToken: string
  refreshTokenExpiresAt: Date
}
const INVALID_REFRESH_TOKEN = "Invalid refresh token"
const NICKNAME_PREFIX = "user_"
// 6 bytes = 12 hex characters, so the nickname fits the 20 character limit
const NICKNAME_RANDOM_BYTES = 6

function generateNickname(): string {
  return NICKNAME_PREFIX + randomBytes(NICKNAME_RANDOM_BYTES).toString("hex")
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly sessionsService: SessionsService,
  ) {}

  async register(body: RegisterBody): Promise<AuthTokens> {
    const email = body.email
    const passwordHash = await argon2.hash(body.password)
    const nickname = generateNickname()
    const user = await this.usersService.createUser({ email, passwordHash, nickname })
    return this.issueAuthTokens(user)
  }

  async login(body: LoginBody): Promise<AuthTokens> {
    const user = await this.usersService.findUserByEmail(body.email)
    const errorMessage = "Invalid email or password"
    if (!user) throw new UnauthorizedException(errorMessage)

    const hasLogged = await argon2.verify(user.passwordHash, body.password)
    if (!hasLogged) throw new UnauthorizedException(errorMessage)

    return this.issueAuthTokens(user)
  }

  async refreshTokens(refreshToken: string | undefined): Promise<AuthTokens> {
    if (!refreshToken) throw new UnauthorizedException(INVALID_REFRESH_TOKEN)

    const session = await this.sessionsService.rotateSession(refreshToken)
    if (!session) throw new UnauthorizedException(INVALID_REFRESH_TOKEN)

    const user = await this.usersService.findUserById(session.userId)
    if (!user) {
      await this.sessionsService.deleteSessionsByUserId(session.userId)
      throw new UnauthorizedException(INVALID_REFRESH_TOKEN)
    }

    const accessToken = await this.signAccessToken(session.userId)
    return {
      accessToken,
      refreshToken: session.refreshToken,
      refreshTokenExpiresAt: session.expiresAt,
    }
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return
    await this.sessionsService.deleteSession(refreshToken)
  }

  private async issueAuthTokens(user: User): Promise<AuthTokens> {
    const token = await this.signAccessToken(user.id)
    const createSessionResult = await this.sessionsService.createSession(user.id)
    return {
      accessToken: token,
      refreshToken: createSessionResult.refreshToken,
      refreshTokenExpiresAt: createSessionResult.expiresAt,
    }
  }

  private async signAccessToken(userId: string): Promise<string> {
    return await this.jwtService.signAsync({ sub: userId })
  }

  async getCurrentUser(id: string): Promise<MeResponse> {
    const user = await this.usersService.findUserById(id)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)
    return { id: user.id, email: user.email }
  }
}
