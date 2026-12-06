import { Injectable, InternalServerErrorException, Logger } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { Session } from "./session.entity.js"
import { type EntityManager, MoreThan, type Repository } from "typeorm"
import { createHash, randomBytes } from "node:crypto"
import { ConfigService } from "@nestjs/config"
import type { Env } from "../../config/env.js"
import { z } from "zod"

export type CreateSessionResult = {
  refreshToken: string
  expiresAt: Date
}

export type RotateSessionResult = CreateSessionResult & {
  userId: string
}

const RotatedSessionRowSchema = z.object({
  user_id: z.uuid(),
})
const RotatedSessionRowsSchema = z.array(RotatedSessionRowSchema)
type RotatedSessionRow = z.infer<typeof RotatedSessionRowSchema>

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name)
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
    const rowsParseResult = RotatedSessionRowsSchema.safeParse(rotateResult.raw)
    if (!rowsParseResult.success) {
      this.logger.error(`Failed to rotate session: ${z.prettifyError(rowsParseResult.error)}`)
      throw new InternalServerErrorException("Failed to refresh session")
    }
    const row: RotatedSessionRow | undefined = rowsParseResult.data[0]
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
