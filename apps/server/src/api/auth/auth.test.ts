import { test } from "node:test"
import assert from "node:assert/strict"
import { ConflictException } from "@nestjs/common"
import argon2 from "argon2"
import { RegisterBodySchema, RegisterResponseSchema } from "@dnd/shared"
import { AuthService } from "./auth.service.js"
import { AuthController } from "./auth.controller.js"
import type { UsersService } from "../users/users.service.js"
import type { User } from "../users/user.entity.js"

const id = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const email = "vasya@mail.ru"
const password = "секретный пароль"

type CreateUserInput = Parameters<UsersService["createUser"]>[0]

function fakeUsersService(createUser?: (data: CreateUserInput) => Promise<User>): {
  usersService: UsersService
  calls: CreateUserInput[]
} {
  const calls: CreateUserInput[] = []
  const usersService = {
    createUser: (data: CreateUserInput) => {
      calls.push(data)
      return createUser
        ? createUser(data)
        : Promise.resolve({ id, ...data, createdAt: new Date() } satisfies User)
    },
  } as unknown as UsersService
  return { usersService, calls }
}

// --- RegisterBodySchema ---

test("RegisterBodySchema: valid body passes unchanged", () => {
  assert.deepEqual(RegisterBodySchema.parse({ email, password }), { email, password })
})

test("RegisterBodySchema: extra keys (id, passwordHash) are stripped", () => {
  const parsed = RegisterBodySchema.parse({ email, password, id, passwordHash: "x" })
  assert.deepEqual(parsed, { email, password })
})

test("RegisterBodySchema: rejects a non-email", () => {
  assert.equal(RegisterBodySchema.safeParse({ email: "not-an-email", password }).success, false)
})

test("RegisterBodySchema: password length bounds 8..255", () => {
  const parse = (p: string) => RegisterBodySchema.safeParse({ email, password: p }).success
  assert.equal(parse("a".repeat(7)), false)
  assert.equal(parse("a".repeat(8)), true)
  assert.equal(parse("a".repeat(255)), true)
  assert.equal(parse("a".repeat(256)), false)
})

test("RegisterBodySchema: email longer than 255 is rejected", () => {
  const longEmail = `${"a".repeat(250)}@mail.ru`
  assert.equal(RegisterBodySchema.safeParse({ email: longEmail, password }).success, false)
})

test("RegisterBodySchema: both fields are required", () => {
  assert.equal(RegisterBodySchema.safeParse({ email }).success, false)
  assert.equal(RegisterBodySchema.safeParse({ password }).success, false)
})

test("RegisterResponseSchema: id must be a uuid", () => {
  assert.equal(RegisterResponseSchema.safeParse({ id, email }).success, true)
  assert.equal(RegisterResponseSchema.safeParse({ id: "42", email }).success, false)
})

// --- AuthService ---

test("AuthService.register: stores an argon2id hash of the password, never the password", async () => {
  const { usersService, calls } = fakeUsersService()
  await new AuthService(usersService).register({ email, password })

  assert.equal(calls.length, 1)
  const data = calls[0]!
  assert.deepEqual(Object.keys(data).sort(), ["email", "passwordHash"])
  assert.equal(data.email, email)
  assert.notEqual(data.passwordHash, password)
  assert.ok(data.passwordHash.startsWith("$argon2id$"), "expected an argon2id hash")
  assert.equal(await argon2.verify(data.passwordHash, password), true)
  assert.equal(await argon2.verify(data.passwordHash, "другой пароль"), false)
})

test("AuthService.register: same password twice gives different hashes (salted)", async () => {
  const { usersService, calls } = fakeUsersService()
  const service = new AuthService(usersService)
  await service.register({ email, password })
  await service.register({ email: "petya@mail.ru", password })

  assert.notEqual(calls[0]!.passwordHash, calls[1]!.passwordHash)
})

test("AuthService.register: returns only id and email (no hash, no createdAt)", async () => {
  const { usersService } = fakeUsersService()
  const result = await new AuthService(usersService).register({ email, password })

  assert.deepEqual(result, { id, email })
  assert.equal(RegisterResponseSchema.safeParse(result).success, true)
})

test("AuthService.register: conflict from UsersService propagates", async () => {
  const conflict = new ConflictException("email already registered")
  const { usersService } = fakeUsersService(async () => {
    throw conflict
  })

  await assert.rejects(new AuthService(usersService).register({ email, password }), (error) => {
    assert.equal(error, conflict)
    return true
  })
})

// --- AuthController ---

test("AuthController.register: delegates to AuthService and returns its result", async () => {
  const calls: unknown[] = []
  const authService = {
    register: async (body: unknown) => {
      calls.push(body)
      return { id, email }
    },
  } as unknown as AuthService
  const controller = new AuthController(authService)

  assert.deepEqual(await controller.register({ email, password }), { id, email })
  assert.deepEqual(calls, [{ email, password }])
})
