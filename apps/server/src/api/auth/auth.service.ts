import { Injectable } from "@nestjs/common"
import type { RegisterBody, RegisterResponse } from "@dnd/shared"
import { UsersService } from "../users/users.service.js"
import argon2 from "argon2"

@Injectable()
export class AuthService {
  constructor(private readonly usersService: UsersService) {}

  async register(body: RegisterBody): Promise<RegisterResponse> {
    const email = body.email
    const passwordHash = await argon2.hash(body.password)
    const createUserResponse = await this.usersService.createUser({ email, passwordHash })
    return { id: createUserResponse.id, email: createUserResponse.email }
  }
}
