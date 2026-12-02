import { Injectable } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { Session } from "./session.entity.js"
import type { Repository } from "typeorm"
import { createHash, randomBytes } from "node:crypto"
import { ConfigService } from "@nestjs/config"
import type { Env } from "../../config/env.js"

export type CreateSessionResult = {
  token: string
  expiresAt: Date
}

@Injectable()
export class SessionsService {
  constructor(
    @InjectRepository(Session) private readonly sessionRepository: Repository<Session>,
    private readonly configService: ConfigService<Env, true>,
  ) {}

  async createSession(userId: string): Promise<CreateSessionResult> {
    const token = randomBytes(32).toString("base64url")
    const tokenHash = this.hashData(token)
    const expiresInDays = this.configService.get("REFRESH_TOKEN_EXPIRES_IN_DAYS", { infer: true })
    const msPerDay = 24 * 60 * 60 * 1000
    const refreshesInMs = expiresInDays * msPerDay
    const expiresAt = new Date(Date.now() + refreshesInMs)
    await this.sessionRepository.save({ userId, tokenHash, expiresAt })
    return {
      token,
      expiresAt,
    }
  }

  private hashData(data: string): string {
    return createHash("sha256").update(data).digest("hex")
  }
}
