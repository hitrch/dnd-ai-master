import { z } from "zod"
import { CharacterAppearanceSchema, CharacterNameSchema } from "./state.js"

export const MAX_MEMBERS_PER_ROOM = 4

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

export const UpdateUserRoleBodySchema = z.object({
  role: UserRoleSchema,
})
export type UpdateUserRoleBody = z.infer<typeof UpdateUserRoleBodySchema>

export const RoomNameSchema = z.string().trim().min(1).max(100)

export const RoomCreateBodySchema = z.object({
  name: RoomNameSchema,
})
export type RoomCreateBody = z.infer<typeof RoomCreateBodySchema>

export const RoomUpdateBodySchema = z.object({
  name: RoomNameSchema,
})
export type RoomUpdateBody = z.infer<typeof RoomUpdateBodySchema>

export const RoomResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
})
export type RoomResponse = z.infer<typeof RoomResponseSchema>
export const RoomsResponseSchema = z.array(RoomResponseSchema)

export const InvitationCreateBodySchema = z.object({
  userId: z.uuid().toLowerCase(),
})
export type InvitationCreateBody = z.infer<typeof InvitationCreateBodySchema>

export const InvitationCreateResponseSchema = z.object({
  id: z.uuid(),
  roomId: z.uuid(),
  userId: z.uuid(),
  createdAt: z.iso.datetime(),
})
export type InvitationCreateResponse = z.infer<typeof InvitationCreateResponseSchema>

export const InvitationResponseItemSchema = z.object({
  id: z.uuid(),
  room: z.object({
    id: z.uuid(),
    name: z.string(),
  }),
  createdAt: z.iso.datetime(),
})
export type InvitationResponseItem = z.infer<typeof InvitationResponseItemSchema>
export const InvitationsResponseSchema = z.array(InvitationResponseItemSchema)

export const MessageRequestSchema = z.object({
  text: z.string().trim().min(1).max(2000),
})
export type MessageRequestBody = z.infer<typeof MessageRequestSchema>

export const MessageResponseSchema = z.object({
  text: z.string(),
})
export type MessageResponse = z.infer<typeof MessageResponseSchema>

export const CharacterCreateBodySchema = z.object({
  templateId: z.uuid(),
  name: CharacterNameSchema,
  appearance: CharacterAppearanceSchema,
})
export type CharacterCreateBody = z.infer<typeof CharacterCreateBodySchema>

export const GameStartBodySchema = z.object({
  setting: z.string().trim().min(1).max(2000),
})
export type GameStartBody = z.infer<typeof GameStartBodySchema>

export const GameStartResponseSchema = z.object({
  text: z.string(),
})
export type GameStartResponse = z.infer<typeof GameStartResponseSchema>
