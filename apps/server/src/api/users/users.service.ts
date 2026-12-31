import { Injectable, Logger } from "@nestjs/common"
import { type EntityManager, type Repository } from "typeorm"
import { InjectRepository } from "@nestjs/typeorm"
import { User, USER_EMAIL_UNIQUE_CONSTRAINT } from "./user.entity.js"
import type { UserRole } from "@dnd/shared"
import { processPostgresError } from "../common/utils/postgres-errors.js"

type CreateUserData = Pick<User, "email" | "passwordHash" | "nickname">

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name)

  constructor(@InjectRepository(User) private readonly userRepository: Repository<User>) {}

  async createUser(userInfo: CreateUserData): Promise<User> {
    try {
      return await this.userRepository.save(userInfo)
    } catch (e) {
      throw processPostgresError(e, this.logger, "Failed to create user", {
        [USER_EMAIL_UNIQUE_CONSTRAINT]: "Email already registered",
      })
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    return await this.userRepository.findOneBy({ email })
  }

  async findUserById(id: string): Promise<User | null> {
    return await this.userRepository.findOneBy({ id })
  }

  async findAllUsers(): Promise<User[]> {
    return await this.userRepository.find({ order: { createdAt: "ASC" } })
  }

  async updateUserRole(id: string, role: UserRole): Promise<User | null> {
    const userToUpdate = await this.userRepository.findOneBy({ id })
    if (!userToUpdate) return null

    return await this.userRepository.save({ ...userToUpdate, role })
  }

  async softDeleteUserById(id: string, manager?: EntityManager): Promise<boolean> {
    const repository = manager ? manager.getRepository(User) : this.userRepository
    const deleteResult = await repository.softDelete(id)
    return !!deleteResult.affected
  }
}
