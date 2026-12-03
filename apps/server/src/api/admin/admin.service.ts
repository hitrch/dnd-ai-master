import { Injectable } from "@nestjs/common"
import { UsersService } from "../users/users.service.js"
import type { AdminUser } from "@dnd/shared"

@Injectable()
export class AdminService {
  constructor(private readonly usersService: UsersService) {}

  async getUsers(): Promise<AdminUser[]> {
    return (await this.usersService.findAllUsers()).map((user) => ({
      id: user.id,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt.toISOString(),
    }))
  }
}
