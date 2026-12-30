import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common"
import { UsersService } from "../users/users.service.js"
import type { ManagedUser, UserRole } from "@dnd/shared"
import type { User } from "../users/user.entity.js"
import { DataSource } from "typeorm"
import { SessionsService } from "../auth/sessions/sessions.service.js"
import { MembersService } from "../rooms/services/members.service.js"

@Injectable()
export class AdminService {
  constructor(
    private readonly usersService: UsersService,
    private readonly dataSource: DataSource,
    private readonly sessionsService: SessionsService,
    private readonly membersService: MembersService,
  ) {}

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

  async deleteUserById(adminId: string, targetId: string): Promise<void> {
    if (adminId === targetId) throw new ForbiddenException("Can't delete yourself")

    await this.dataSource.transaction(async (manager) => {
      const userDeleteResult = await this.usersService.softDeleteUserById(targetId, manager)
      if (!userDeleteResult) throw new NotFoundException("User not found")

      await this.sessionsService.deleteSessionsByUserId(targetId, manager)
    })
    await this.membersService.removeUserFromAllRooms(targetId)
  }
}
