import { z } from "zod"
import type { Request } from "express"

export const JwtPayloadSchema = z.object({
  sub: z.uuid().min(1),
  iat: z.int().min(1),
  exp: z.int().min(1),
})

export type RequestWithUserId = Request & { userId: string }
export const INVALID_ACCESS_TOKEN = "Invalid access token"
