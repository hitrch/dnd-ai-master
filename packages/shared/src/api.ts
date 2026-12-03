import { z } from "zod"

export const RegisterBodySchema = z.object({
  email: z.email().max(255),
  password: z.string().min(8).max(255),
})
export type RegisterBody = z.infer<typeof RegisterBodySchema>

export const AuthTokensResponseSchema = z.object({
  accessToken: z.string(),
})
export type AuthTokensResponse = z.infer<typeof AuthTokensResponseSchema>

export const LoginBodySchema = z.object({
  email: z.email().max(255),
  password: z.string().min(1).max(255),
})
export type LoginBody = z.infer<typeof LoginBodySchema>

export const MeResponseSchema = z.object({
  id: z.uuid(),
  email: z.email(),
})
export type MeResponse = z.infer<typeof MeResponseSchema>

export const RoleSchema = z.enum(["admin", "user"])
export type Role = z.infer<typeof RoleSchema>

export const AdminUserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  role: RoleSchema,
  createdAt: z.iso.datetime(),
})
export type AdminUser = z.infer<typeof AdminUserSchema>

export const AdminUsersResponseSchema = z.array(AdminUserSchema)
export type AdminUsersResponse = z.infer<typeof AdminUsersResponseSchema>
