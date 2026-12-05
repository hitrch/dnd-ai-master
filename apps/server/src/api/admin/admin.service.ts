import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { UsersService } from "../users/users.service.js"
import type { ManagedUser, UserRole } from "@dnd/shared"
import type { User } from "../users/user.entity.js"

@Injectable()
export class AdminService {
  constructor(private readonly usersService: UsersService) {}

  async getUsers(): Promise<ManagedUser[]> {
    return (await this.usersService.findAllUsers()).map((user) =>
      this.transformUserToManagedUser(user),
    )
  }

  async updateUserRole(adminId: string, targetId: string, role: UserRole): Promise<ManagedUser> {
    if (adminId === targetId) throw new ForbiddenException("Can't change your own role")

    const updatedUser = await this.usersService.updateUserRole(targetId, role)
    if (!updatedUser) throw new NotFoundException("User not found")
    return this.transformUserToManagedUser(updatedUser)
  }

  private transformUserToManagedUser(user: User): ManagedUser {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt.toISOString(),
    }
  }
}
