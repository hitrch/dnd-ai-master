import { ConflictException, Injectable, InternalServerErrorException, Logger } from "@nestjs/common"
import { type EntityManager, QueryFailedError, type Repository } from "typeorm"
import { InjectRepository } from "@nestjs/typeorm"
import { User } from "./user.entity.js"
import type { UserRole } from "@dnd/shared"

type CreateUserData = Pick<User, "email" | "passwordHash">
const PG_UNIQUE_VIOLATION = "23505"

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name)

  constructor(@InjectRepository(User) private readonly userRepository: Repository<User>) {}

  async createUser(userInfo: CreateUserData): Promise<User> {
    try {
      return await this.userRepository.save(userInfo)
    } catch (e) {
      if (e instanceof QueryFailedError) {
        if ("code" in e.driverError && e.driverError.code === PG_UNIQUE_VIOLATION) {
          throw new ConflictException("email already registered")
        }
        this.logger.error(e.message + " code:" + e.driverError.code)
        throw new InternalServerErrorException("failed to create user")
      }
      throw e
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
