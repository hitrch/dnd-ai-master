import { test } from "node:test"
import assert from "node:assert/strict"
import { ConflictException, UnauthorizedException } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import argon2 from "argon2"
import {
  AuthTokensResponseSchema,
  LoginBodySchema,
  MeResponseSchema,
  RegisterBodySchema,
} from "@dnd/shared"
import { AuthService } from "./auth.service.js"
import { AuthController } from "./auth.controller.js"
import type { UsersService } from "../users/users.service.js"
import type { User } from "../users/user.entity.js"

const id = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const email = "vasya@mail.ru"
const password = "секретный пароль"
const secret = "test-secret-0123456789abcdef0123456789abcdef"
const ttlSeconds = 900

type CreateUserInput = Parameters<UsersService["createUser"]>[0]

interface FakeUsers {
  usersService: UsersService
  created: CreateUserInput[]
}

function fakeUsersService(
  options: {
    createUser?: (data: CreateUserInput) => Promise<User>
    stored?: User[]
  } = {},
): FakeUsers {
  const created: CreateUserInput[] = []
  const stored = options.stored ?? []
  const usersService = {
    createUser: (data: CreateUserInput) => {
      created.push(data)
      return options.createUser
        ? options.createUser(data)
        : Promise.resolve({ id, ...data, createdAt: new Date() } satisfies User)
    },
    findUserByEmail: async (value: string) => stored.find((u) => u.email === value) ?? null,
    findUserById: async (value: string) => stored.find((u) => u.id === value) ?? null,
  } as unknown as UsersService
  return { usersService, created }
}

function jwtService(): JwtService {
  return new JwtService({ secret, signOptions: { expiresIn: ttlSeconds } })
}

async function storedUser(): Promise<User> {
  return { id, email, passwordHash: await argon2.hash(password), createdAt: new Date() }
}

async function decode(token: string): Promise<Record<string, unknown>> {
  return jwtService().verifyAsync<Record<string, unknown>>(token)
}

async function rejectsUnauthorized(promise: Promise<unknown>): Promise<string> {
  let message = ""
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof UnauthorizedException, `expected 401, got ${String(error)}`)
    message = error.message
    return true
  })
  return message
}

// --- Schemas ---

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

test("LoginBodySchema: short passwords are accepted (no registration policy on login)", () => {
  assert.equal(LoginBodySchema.safeParse({ email, password: "a" }).success, true)
})

test("LoginBodySchema: empty and over-long passwords are rejected", () => {
  const parse = (p: string) => LoginBodySchema.safeParse({ email, password: p }).success
  assert.equal(parse(""), false)
  assert.equal(parse("a".repeat(255)), true)
  assert.equal(parse("a".repeat(256)), false)
})

test("LoginBodySchema: non-email and missing fields are rejected", () => {
  assert.equal(LoginBodySchema.safeParse({ email: "vasya", password }).success, false)
  assert.equal(LoginBodySchema.safeParse({ email }).success, false)
  assert.equal(LoginBodySchema.safeParse({ password }).success, false)
})

test("AuthTokensResponseSchema: only accessToken is kept", () => {
  assert.deepEqual(AuthTokensResponseSchema.parse({ accessToken: "t", id }), { accessToken: "t" })
})

test("MeResponseSchema: id must be a uuid, extra keys are stripped", () => {
  assert.deepEqual(MeResponseSchema.parse({ id, email, passwordHash: "x" }), { id, email })
  assert.equal(MeResponseSchema.safeParse({ id: "42", email }).success, false)
})

// --- AuthService.register ---

test("register: stores an argon2id hash of the password, never the password", async () => {
  const { usersService, created } = fakeUsersService()
  await new AuthService(usersService, jwtService()).register({ email, password })

  assert.equal(created.length, 1)
  const data = created[0]!
  assert.deepEqual(Object.keys(data).sort(), ["email", "passwordHash"])
  assert.equal(data.email, email)
  assert.notEqual(data.passwordHash, password)
  assert.ok(data.passwordHash.startsWith("$argon2id$"), "expected an argon2id hash")
  assert.equal(await argon2.verify(data.passwordHash, password), true)
  assert.equal(await argon2.verify(data.passwordHash, "другой пароль"), false)
})

test("register: same password twice gives different hashes (salted)", async () => {
  const { usersService, created } = fakeUsersService()
  const service = new AuthService(usersService, jwtService())
  await service.register({ email, password })
  await service.register({ email: "petya@mail.ru", password })

  assert.notEqual(created[0]!.passwordHash, created[1]!.passwordHash)
})

test("register: returns only an access token for the new user", async () => {
  const { usersService } = fakeUsersService()
  const result = await new AuthService(usersService, jwtService()).register({ email, password })

  assert.deepEqual(Object.keys(result), ["accessToken"])
  assert.equal(AuthTokensResponseSchema.safeParse(result).success, true)
  assert.equal((await decode(result.accessToken)).sub, id)
})

test("register: conflict from UsersService propagates", async () => {
  const conflict = new ConflictException("email already registered")
  const { usersService } = fakeUsersService({
    createUser: async () => {
      throw conflict
    },
  })

  await assert.rejects(
    new AuthService(usersService, jwtService()).register({ email, password }),
    (error) => {
      assert.equal(error, conflict)
      return true
    },
  )
})

// --- AuthService.login ---

test("login: correct password returns an access token for that user", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const result = await new AuthService(usersService, jwtService()).login({ email, password })

  assert.deepEqual(Object.keys(result), ["accessToken"])
  assert.equal((await decode(result.accessToken)).sub, id)
})

test("login: token payload holds only sub, iat, exp; lifetime comes from the module", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const { accessToken } = await new AuthService(usersService, jwtService()).login({
    email,
    password,
  })
  const payload = await decode(accessToken)

  assert.deepEqual(Object.keys(payload).sort(), ["exp", "iat", "sub"])
  assert.equal(Number(payload.exp) - Number(payload.iat), ttlSeconds)
  assert.ok(!accessToken.includes(Buffer.from(email).toString("base64url")))
})

test("login: token is signed with the configured secret", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const { accessToken } = await new AuthService(usersService, jwtService()).login({
    email,
    password,
  })

  await assert.rejects(new JwtService({ secret: "another-secret" }).verifyAsync(accessToken))
})

test("login: wrong password and unknown email give the same 401", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const service = new AuthService(usersService, jwtService())

  const wrongPassword = await rejectsUnauthorized(service.login({ email, password: "не тот" }))
  const unknownEmail = await rejectsUnauthorized(
    service.login({ email: "nobody@mail.ru", password }),
  )

  assert.equal(wrongPassword, unknownEmail)
})

// --- AuthService.getCurrentUser ---

test("getCurrentUser: returns exactly id and email (no hash, no createdAt)", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const result = await new AuthService(usersService, jwtService()).getCurrentUser(id)

  assert.deepEqual(result, { id, email })
})

test("getCurrentUser: a user deleted after the token was issued gives 401", async () => {
  const { usersService } = fakeUsersService({ stored: [] })

  await rejectsUnauthorized(new AuthService(usersService, jwtService()).getCurrentUser(id))
})

// --- AuthController ---

function fakeAuthService(calls: unknown[][]): AuthService {
  return {
    register: async (...args: unknown[]) => {
      calls.push(["register", ...args])
      return { accessToken: "r" }
    },
    login: async (...args: unknown[]) => {
      calls.push(["login", ...args])
      return { accessToken: "l" }
    },
    getCurrentUser: async (...args: unknown[]) => {
      calls.push(["getCurrentUser", ...args])
      return { id, email }
    },
  } as unknown as AuthService
}

test("AuthController: each route delegates to AuthService and returns its result", async () => {
  const calls: unknown[][] = []
  const controller = new AuthController(fakeAuthService(calls))

  assert.deepEqual(await controller.register({ email, password }), { accessToken: "r" })
  assert.deepEqual(await controller.login({ email, password }), { accessToken: "l" })
  assert.deepEqual(await controller.getCurrentUser(id), { id, email })
  assert.deepEqual(calls, [
    ["register", { email, password }],
    ["login", { email, password }],
    ["getCurrentUser", id],
  ])
})
