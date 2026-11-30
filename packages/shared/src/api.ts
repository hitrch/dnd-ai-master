import { z } from "zod"

export const RegisterBodySchema = z.object({
  email: z.email().max(255),
  password: z.string().min(8).max(255),
})
export type RegisterBody = z.infer<typeof RegisterBodySchema>

export const RegisterResponseSchema = z.object({
  id: z.uuid(),
  email: z.email(),
})
export type RegisterResponse = z.infer<typeof RegisterResponseSchema>
