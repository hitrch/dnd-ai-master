import { Injectable, UnauthorizedException } from "@nestjs/common"
import type { LoginBody, MeResponse, RegisterBody } from "@dnd/shared"
import { UsersService } from "../users/users.service.js"
import argon2 from "argon2"
import { JwtService } from "@nestjs/jwt"
import type { User } from "../users/user.entity.js"
import { SessionsService } from "./sessions/sessions.service.js"

export type AuthTokens = {
  accessToken: string
  refreshToken: string
  refreshTokenExpiresAt: Date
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
    const user = await this.usersService.createUser({ email, passwordHash })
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

  private async issueAuthTokens(user: User): Promise<AuthTokens> {
    const token = await this.jwtService.signAsync({ sub: user.id })
    const createSessionResult = await this.sessionsService.createSession(user.id)
    return {
      accessToken: token,
      refreshToken: createSessionResult.token,
      refreshTokenExpiresAt: createSessionResult.expiresAt,
    }
  }

  async getCurrentUser(id: string): Promise<MeResponse> {
    const user = await this.usersService.findUserById(id)
    if (!user) throw new UnauthorizedException("Invalid token")
    return { id: user.id, email: user.email }
  }
}
