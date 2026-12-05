import { Injectable } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { Session } from "./session.entity.js"
import { type EntityManager, MoreThan, type Repository } from "typeorm"
import { createHash, randomBytes } from "node:crypto"
import { ConfigService } from "@nestjs/config"
import type { Env } from "../../config/env.js"

export type CreateSessionResult = {
  refreshToken: string
  expiresAt: Date
}

export type RotateSessionResult = CreateSessionResult & {
  userId: string
}

@Injectable()
export class SessionsService {
  private readonly msPerDay = 24 * 60 * 60 * 1000

  constructor(
    @InjectRepository(Session) private readonly sessionRepository: Repository<Session>,
    private readonly configService: ConfigService<Env, true>,
  ) {}

  async createSession(userId: string): Promise<CreateSessionResult> {
    const refreshToken = this.generateToken()
    const tokenHash = this.hashData(refreshToken)
    const expiresAt = this.getRefreshDate()
    await this.sessionRepository.save({ userId, tokenHash, expiresAt })
    return {
      refreshToken,
      expiresAt,
    }
  }

  async rotateSession(oldRefreshToken: string): Promise<RotateSessionResult | null> {
    const oldTokenHash = this.hashData(oldRefreshToken)
    const expiresAt = this.getRefreshDate()
    const newRefreshToken = this.generateToken()
    const tokenHash = this.hashData(newRefreshToken)
    const rotateResult = await this.sessionRepository
      .createQueryBuilder()
      .update()
      .set({ tokenHash, expiresAt })
      .where({ tokenHash: oldTokenHash, expiresAt: MoreThan(new Date()) })
      .returning(["userId"])
      .execute()
    const row = rotateResult.raw[0]
    if (!row) return null
    return { userId: row.user_id, refreshToken: newRefreshToken, expiresAt }
  }

  async deleteSession(refreshToken: string): Promise<void> {
    const tokenHash = this.hashData(refreshToken)
    await this.sessionRepository.delete({ tokenHash })
  }

  async deleteSessionsByUserId(userId: string, manager?: EntityManager): Promise<void> {
    const repository = manager ? manager.getRepository(Session) : this.sessionRepository
    await repository.delete({ userId })
  }

  private generateToken(): string {
    return randomBytes(32).toString("base64url")
  }

  private getRefreshDate(): Date {
    const expiresInDays = this.configService.get("REFRESH_TOKEN_EXPIRES_IN_DAYS", { infer: true })
    const refreshesInMs = expiresInDays * this.msPerDay
    return new Date(Date.now() + refreshesInMs)
  }

  private hashData(data: string): string {
    return createHash("sha256").update(data).digest("hex")
  }
}
