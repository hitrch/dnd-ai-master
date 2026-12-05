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

export const UserRoleSchema = z.enum(["admin", "user"])
export type UserRole = z.infer<typeof UserRoleSchema>

export const ManagedUserSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  role: UserRoleSchema,
  createdAt: z.iso.datetime(),
})
export type ManagedUser = z.infer<typeof ManagedUserSchema>

export const ManagedUsersResponseSchema = z.array(ManagedUserSchema)
export type ManagedUsersResponse = z.infer<typeof ManagedUsersResponseSchema>

export const UpdateUserRoleBodySchema = z.object({
  role: UserRoleSchema,
})
export type UpdateUserRoleBody = z.infer<typeof UpdateUserRoleBodySchema>
