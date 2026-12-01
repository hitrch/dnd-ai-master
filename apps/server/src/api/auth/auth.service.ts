import { Injectable, UnauthorizedException } from "@nestjs/common"
import type { AuthTokensResponse, LoginBody, MeResponse, RegisterBody } from "@dnd/shared"
import { UsersService } from "../users/users.service.js"
import argon2 from "argon2"
import { JwtService } from "@nestjs/jwt"
import type { User } from "../users/user.entity.js"

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async register(body: RegisterBody): Promise<AuthTokensResponse> {
    const email = body.email
    const passwordHash = await argon2.hash(body.password)
    const user = await this.usersService.createUser({ email, passwordHash })
    return this.prepareTokensResponse(user)
  }

  async login(body: LoginBody): Promise<AuthTokensResponse> {
    const user = await this.usersService.findUserByEmail(body.email)
    const errorMessage = "Invalid email or password"
    if (!user) throw new UnauthorizedException(errorMessage)

    const hasLogged = await argon2.verify(user.passwordHash, body.password)
    if (!hasLogged) throw new UnauthorizedException(errorMessage)

    return this.prepareTokensResponse(user)
  }

  private async prepareTokensResponse(user: User): Promise<AuthTokensResponse> {
    const token = await this.jwtService.signAsync({ sub: user.id })
    return { accessToken: token }
  }

  async getCurrentUser(id: string): Promise<MeResponse> {
    const user = await this.usersService.findUserById(id)
    if (!user) throw new UnauthorizedException("Invalid token")
    return { id: user.id, email: user.email }
  }
}
