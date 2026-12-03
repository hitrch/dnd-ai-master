import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import { GUARDS_METADATA } from "@nestjs/common/constants.js"
import { AdminUsersResponseSchema } from "@dnd/shared"
import type { UsersService } from "../users/users.service.js"
import type { User } from "../users/user.entity.js"
import { AdminService } from "./admin.service.js"
import { AdminController } from "./admin.controller.js"
import { RolesGuard } from "./guard/roles.guard.js"
import { ROLES_KEY } from "./guard/roles.decorator.js"

const users: User[] = [
  {
    id: "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11",
    email: "admin@mail.ru",
    passwordHash: "$argon2id$secret-hash-1",
    role: "admin",
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
  },
  {
    id: "11111111-1111-4111-8111-111111111111",
    email: "vasya@mail.ru",
    passwordHash: "$argon2id$secret-hash-2",
    role: "user",
    createdAt: new Date("2026-12-02T12:30:00.000Z"),
  },
]

function adminService(stored: User[] = users): AdminService {
  return new AdminService({ findAllUsers: async () => stored } as unknown as UsersService)
}

test("AdminService.getUsers: exactly id, email, role, createdAt; no password hash", async () => {
  const result = await adminService().getUsers()

  for (const user of result) {
    assert.deepEqual(Object.keys(user).sort(), ["createdAt", "email", "id", "role"])
  }
  assert.ok(!JSON.stringify(result).includes("argon2"), "hash must not leak")
})

test("AdminService.getUsers: createdAt is an ISO string, the same thing the client receives", async () => {
  const result = await adminService().getUsers()

  assert.equal(result[0]!.createdAt, "2026-12-01T10:00:00.000Z")
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, "survives JSON unchanged")
})

test("AdminService.getUsers: keeps the order of UsersService (the database sorts)", async () => {
  const result = await adminService([users[1]!, users[0]!]).getUsers()

  assert.deepEqual(
    result.map((u) => u.email),
    ["vasya@mail.ru", "admin@mail.ru"],
  )
})

test("AdminService.getUsers: the result matches the shared response schema", async () => {
  const result = await adminService().getUsers()

  assert.equal(AdminUsersResponseSchema.safeParse(result).success, true)
  assert.equal(AdminUsersResponseSchema.safeParse([]).success, true)
})

test("AdminUsersResponseSchema: rejects an unknown role and a Date object", () => {
  const valid = {
    id: users[0]!.id,
    email: "a@b.ru",
    role: "admin",
    createdAt: "2026-12-01T10:00:00.000Z",
  }
  assert.equal(AdminUsersResponseSchema.safeParse([{ ...valid, role: "moderator" }]).success, false)
  assert.equal(
    AdminUsersResponseSchema.safeParse([{ ...valid, createdAt: new Date() }]).success,
    false,
  )
})

test("AdminController: the whole controller requires the admin role via RolesGuard", () => {
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, AdminController), [RolesGuard])
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, AdminController), ["admin"])
})

test("AdminController.getUsers: delegates to AdminService", async () => {
  const controller = new AdminController(adminService())

  assert.equal((await controller.getUsers()).length, 2)
})
