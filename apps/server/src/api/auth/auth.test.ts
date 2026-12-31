import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import { ConflictException, RequestMethod, UnauthorizedException } from "@nestjs/common"
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants.js"
import { IS_PUBLIC_KEY } from "./guard/decorators/public.decorator.js"
import { JwtService } from "@nestjs/jwt"
import argon2 from "argon2"
import {
  AuthTokensResponseSchema,
  LoginBodySchema,
  MeResponseSchema,
  RegisterBodySchema,
  UserNicknameSchema,
} from "@dnd/shared"
import { AuthService } from "./auth.service.js"
import { AuthController } from "./auth.controller.js"
import type { UsersService } from "../users/users.service.js"
import type { User } from "../users/user.entity.js"
import type { SessionsService } from "./sessions/sessions.service.js"
import type { Request, Response } from "express"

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
        : Promise.resolve({
            id,
            ...data,
            role: "user",
            createdAt: new Date(),
            deletedAt: null,
          } satisfies User)
    },
    findUserByEmail: async (value: string) => stored.find((u) => u.email === value) ?? null,
    findUserById: async (value: string) => stored.find((u) => u.id === value) ?? null,
  } as unknown as UsersService
  return { usersService, created }
}

function jwtService(): JwtService {
  return new JwtService({ secret, signOptions: { expiresIn: ttlSeconds } })
}

const refreshExpiresAt = new Date("2027-01-01T00:00:00Z")

interface FakeSessions {
  sessionsService: SessionsService
  createdFor: string[]
  rotated: string[]
  deleted: string[]
  deletedForUser: string[]
}

type RotateResult = Awaited<ReturnType<SessionsService["rotateSession"]>>

function fakeSessionsService(rotateResult: RotateResult = null): FakeSessions {
  const createdFor: string[] = []
  const rotated: string[] = []
  const deleted: string[] = []
  const deletedForUser: string[] = []
  const sessionsService = {
    deleteSession: async (refreshToken: string) => {
      deleted.push(refreshToken)
    },
    deleteSessionsByUserId: async (userId: string) => {
      deletedForUser.push(userId)
    },
    createSession: async (userId: string) => {
      createdFor.push(userId)
      return { refreshToken: `refresh-${createdFor.length}`, expiresAt: refreshExpiresAt }
    },
    rotateSession: async (oldRefreshToken: string) => {
      rotated.push(oldRefreshToken)
      return rotateResult
    },
  } as unknown as SessionsService
  return { sessionsService, createdFor, rotated, deleted, deletedForUser }
}

function makeAuth(usersService: UsersService, sessions = fakeSessionsService()): AuthService {
  return new AuthService(usersService, jwtService(), sessions.sessionsService)
}

async function storedUser(): Promise<User> {
  return {
    id,
    email,
    passwordHash: await argon2.hash(password),
    nickname: "vasya",
    role: "user",
    createdAt: new Date(),
    deletedAt: null,
  }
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
  await makeAuth(usersService).register({ email, password })

  assert.equal(created.length, 1)
  const data = created[0]!
  assert.deepEqual(Object.keys(data).sort(), ["email", "nickname", "passwordHash"])
  assert.equal(data.email, email)
  assert.notEqual(data.passwordHash, password)
  assert.ok(data.passwordHash.startsWith("$argon2id$"), "expected an argon2id hash")
  assert.equal(await argon2.verify(data.passwordHash, password), true)
  assert.equal(await argon2.verify(data.passwordHash, "другой пароль"), false)
})

test("register: same password twice gives different hashes (salted)", async () => {
  const { usersService, created } = fakeUsersService()
  const service = makeAuth(usersService)
  await service.register({ email, password })
  await service.register({ email: "petya@mail.ru", password })

  assert.notEqual(created[0]!.passwordHash, created[1]!.passwordHash)
})

test("register: every user gets a different generated nickname that fits the schema", async () => {
  const { usersService, created } = fakeUsersService()
  const service = makeAuth(usersService)
  await service.register({ email, password })
  await service.register({ email: "petya@mail.ru", password })

  for (const { nickname } of created) {
    assert.match(nickname, /^user_[0-9a-f]{12}$/)
    assert.equal(UserNicknameSchema.parse(nickname), nickname)
  }
  assert.notEqual(created[0]!.nickname, created[1]!.nickname)
})

test("UserNicknameSchema: 3..20 letters of any alphabet, digits, _ and -", () => {
  const isValid = (value: string) => UserNicknameSchema.safeParse(value).success
  for (const value of ["abc", "a".repeat(20), "Гэндальф", "Ёжик-7", "user_b7ee80ed2e5b"]) {
    assert.equal(isValid(value), true, value)
  }
  for (const value of ["ab", "a".repeat(21), "a b c", "<b>", "привет!", "abc\ndef", "    "]) {
    assert.equal(isValid(value), false, JSON.stringify(value))
  }
})

test("register: returns an access token and a refresh session for the new user", async () => {
  const { usersService } = fakeUsersService()
  const sessions = fakeSessionsService()
  const result = await makeAuth(usersService, sessions).register({ email, password })

  assert.deepEqual(Object.keys(result).sort(), [
    "accessToken",
    "refreshToken",
    "refreshTokenExpiresAt",
  ])
  assert.equal((await decode(result.accessToken)).sub, id)
  assert.deepEqual(sessions.createdFor, [id])
  assert.equal(result.refreshToken, "refresh-1")
  assert.equal(result.refreshTokenExpiresAt, refreshExpiresAt)
})

test("register: conflict from UsersService propagates, no session is created", async () => {
  const conflict = new ConflictException("email already registered")
  const sessions = fakeSessionsService()
  const { usersService } = fakeUsersService({
    createUser: async () => {
      throw conflict
    },
  })

  await assert.rejects(makeAuth(usersService, sessions).register({ email, password }), (error) => {
    assert.equal(error, conflict)
    return true
  })
  assert.deepEqual(sessions.createdFor, [])
})

// --- AuthService.login ---

test("login: correct password returns an access token and a new session for that user", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const sessions = fakeSessionsService()
  const service = makeAuth(usersService, sessions)
  const first = await service.login({ email, password })
  const second = await service.login({ email, password })

  assert.equal((await decode(first.accessToken)).sub, id)
  assert.deepEqual(sessions.createdFor, [id, id], "each login is a new session")
  assert.equal(first.refreshToken, "refresh-1")
  assert.equal(second.refreshToken, "refresh-2")
  assert.equal(first.refreshTokenExpiresAt, refreshExpiresAt)
})

test("login: token payload holds only sub, iat, exp; lifetime comes from the module", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const { accessToken } = await makeAuth(usersService).login({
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
  const { accessToken } = await makeAuth(usersService).login({
    email,
    password,
  })

  await assert.rejects(new JwtService({ secret: "another-secret" }).verifyAsync(accessToken))
})

test("login: wrong password and unknown email give the same 401 and create no session", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const sessions = fakeSessionsService()
  const service = makeAuth(usersService, sessions)

  const wrongPassword = await rejectsUnauthorized(service.login({ email, password: "не тот" }))
  const unknownEmail = await rejectsUnauthorized(
    service.login({ email: "nobody@mail.ru", password }),
  )

  assert.equal(wrongPassword, unknownEmail)
  assert.deepEqual(sessions.createdFor, [])
})

// --- AuthService.getCurrentUser ---

test("getCurrentUser: returns exactly id and email (no hash, no createdAt)", async () => {
  const { usersService } = fakeUsersService({ stored: [await storedUser()] })
  const result = await makeAuth(usersService).getCurrentUser(id)

  assert.deepEqual(result, { id, email })
})

test("getCurrentUser: a user deleted after the token was issued gives 401", async () => {
  const { usersService } = fakeUsersService({ stored: [] })

  await rejectsUnauthorized(makeAuth(usersService).getCurrentUser(id))
})

// --- AuthService.refreshTokens ---

const rotated = { userId: id, refreshToken: "rotated-refresh", expiresAt: refreshExpiresAt }

// A live user the rotated session belongs to (refresh looks the owner up after rotation).
const liveUser: User = {
  id,
  email,
  passwordHash: "hash",
  nickname: "vasya",
  role: "user",
  createdAt: new Date(),
  deletedAt: null,
}

test("refreshTokens: rotates the session and signs a new access token for its user", async () => {
  const { usersService } = fakeUsersService({ stored: [liveUser] })
  const sessions = fakeSessionsService(rotated)
  const result = await makeAuth(usersService, sessions).refreshTokens("old-refresh")

  assert.deepEqual(sessions.rotated, ["old-refresh"])
  assert.deepEqual(sessions.deletedForUser, [], "a live user keeps the sessions")
  assert.deepEqual(sessions.createdFor, [], "refresh rotates, it does not create a session")
  assert.equal(result.refreshToken, "rotated-refresh")
  assert.equal(result.refreshTokenExpiresAt, refreshExpiresAt)
  const payload = await decode(result.accessToken)
  assert.equal(payload.sub, id)
  assert.deepEqual(Object.keys(payload).sort(), ["exp", "iat", "sub"])
})

test("refreshTokens: missing or empty token gives 401 without touching sessions", async () => {
  const { usersService } = fakeUsersService()
  for (const token of [undefined, ""]) {
    const sessions = fakeSessionsService(rotated)
    const message = await rejectsUnauthorized(makeAuth(usersService, sessions).refreshTokens(token))

    assert.equal(message, "Invalid refresh token")
    assert.deepEqual(sessions.rotated, [])
  }
})

test("refreshTokens: unknown, expired or used token (rotation gives null) gives the same 401", async () => {
  const { usersService } = fakeUsersService()
  const sessions = fakeSessionsService(null)
  const message = await rejectsUnauthorized(
    makeAuth(usersService, sessions).refreshTokens("used-refresh"),
  )

  assert.equal(message, "Invalid refresh token")
  assert.deepEqual(sessions.rotated, ["used-refresh"])
})

test("refreshTokens: owner is gone (soft-deleted) -> the same 401, no access token, all owner's sessions removed", async (t) => {
  // UsersService.findUserById does not see soft-deleted users: for a deleted owner it gives null.
  const { usersService } = fakeUsersService({ stored: [] })
  const sessions = fakeSessionsService(rotated)
  const sign = t.mock.method(JwtService.prototype, "signAsync")

  const message = await rejectsUnauthorized(
    makeAuth(usersService, sessions).refreshTokens("old-refresh"),
  )

  assert.equal(message, "Invalid refresh token", "must not reveal that the account was deleted")
  assert.deepEqual(sessions.rotated, ["old-refresh"])
  assert.deepEqual(sessions.deletedForUser, [id])
  assert.equal(sign.mock.callCount(), 0, "no access token is signed")
})

test("refreshTokens: the owner is looked up by the userId of the rotated session", async () => {
  const otherId = "22222222-2222-4222-8222-222222222222"
  const { usersService } = fakeUsersService({ stored: [{ ...liveUser, id: otherId }] })
  const sessions = fakeSessionsService(rotated)

  await rejectsUnauthorized(makeAuth(usersService, sessions).refreshTokens("old-refresh"))
  assert.deepEqual(sessions.deletedForUser, [id])
})

// --- AuthService.logout ---

test("logout: deletes the session of the given refresh token", async () => {
  const { usersService } = fakeUsersService()
  const sessions = fakeSessionsService()

  assert.equal(await makeAuth(usersService, sessions).logout("some-refresh"), undefined)
  assert.deepEqual(sessions.deleted, ["some-refresh"])
  assert.deepEqual(sessions.createdFor, [])
  assert.deepEqual(sessions.rotated, [])
})

test("logout: missing or empty token succeeds without touching sessions", async () => {
  const { usersService } = fakeUsersService()
  for (const token of [undefined, ""]) {
    const sessions = fakeSessionsService()

    assert.equal(await makeAuth(usersService, sessions).logout(token), undefined)
    assert.deepEqual(sessions.deleted, [])
  }
})

test("logout: is idempotent — the same token twice succeeds both times", async () => {
  const { usersService } = fakeUsersService()
  const sessions = fakeSessionsService()
  const auth = makeAuth(usersService, sessions)

  await auth.logout("some-refresh")
  await auth.logout("some-refresh")
  assert.deepEqual(sessions.deleted, ["some-refresh", "some-refresh"])
})

// --- AuthController ---

function fakeAuthService(calls: unknown[][]): AuthService {
  return {
    logout: async (...args: unknown[]) => {
      calls.push(["logout", ...args])
      if (args[0] === "db-down") throw new Error("connection lost")
    },
    register: async (...args: unknown[]) => {
      calls.push(["register", ...args])
      return {
        accessToken: "r",
        refreshToken: "refresh-r",
        refreshTokenExpiresAt: refreshExpiresAt,
      }
    },
    login: async (...args: unknown[]) => {
      calls.push(["login", ...args])
      return {
        accessToken: "l",
        refreshToken: "refresh-l",
        refreshTokenExpiresAt: refreshExpiresAt,
      }
    },
    getCurrentUser: async (...args: unknown[]) => {
      calls.push(["getCurrentUser", ...args])
      return { id, email }
    },
    refreshTokens: async (...args: unknown[]) => {
      calls.push(["refreshTokens", ...args])
      if (args[0] === undefined) throw new UnauthorizedException("Invalid refresh token")
      if (args[0] === "db-down") throw new Error("connection lost")
      return {
        accessToken: "f",
        refreshToken: "refresh-f",
        refreshTokenExpiresAt: refreshExpiresAt,
      }
    },
  } as unknown as AuthService
}

function requestWithCookies(cookies: Record<string, unknown>): Request {
  return { cookies } as unknown as Request
}

interface FakeResponse {
  res: Response
  cookies: [name: string, value: unknown, options: Record<string, unknown>][]
  cleared: [name: string, options: Record<string, unknown>][]
}

function fakeResponse(): FakeResponse {
  const cookies: FakeResponse["cookies"] = []
  const cleared: FakeResponse["cleared"] = []
  const res = {
    cookie: (name: string, value: unknown, options: Record<string, unknown>) => {
      cookies.push([name, value, options])
      return res
    },
    clearCookie: (name: string, options: Record<string, unknown>) => {
      cleared.push([name, options])
      return res
    },
  } as unknown as Response
  return { res, cookies, cleared }
}

const expectedCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/auth",
  expires: refreshExpiresAt,
}

test("AuthController: each route delegates to AuthService", async () => {
  const calls: unknown[][] = []
  const controller = new AuthController(fakeAuthService(calls))

  await controller.register(fakeResponse().res, { email, password })
  await controller.login(fakeResponse().res, { email, password })
  assert.deepEqual(await controller.getCurrentUser(id), { id, email })
  assert.deepEqual(calls, [
    ["register", { email, password }],
    ["login", { email, password }],
    ["getCurrentUser", id],
  ])
})

for (const route of ["register", "login"] as const) {
  test(`AuthController.${route}: body is only the access token, refresh goes to the cookie`, async () => {
    const controller = new AuthController(fakeAuthService([]))
    const { res, cookies } = fakeResponse()
    const body = await controller[route](res, { email, password })
    const letter = route === "register" ? "r" : "l"

    assert.deepEqual(body, { accessToken: letter })
    assert.ok(!JSON.stringify(body).includes("refresh"), "refresh token must not be in the body")
    assert.equal(AuthTokensResponseSchema.safeParse(body).success, true)

    assert.equal(cookies.length, 1)
    const [name, value, options] = cookies[0]!
    assert.equal(name, "refresh_token")
    assert.equal(value, `refresh-${letter}`)
    assert.deepEqual(options, expectedCookieOptions)
    assert.equal("maxAge" in options, false, "lifetime is given by expires, not maxAge")
  })
}

test("AuthController: cookie options are not shared mutable state between responses", async () => {
  const controller = new AuthController(fakeAuthService([]))
  const first = fakeResponse()
  const second = fakeResponse()
  await controller.login(first.res, { email, password })
  await controller.register(second.res, { email, password })

  assert.notEqual(first.cookies[0]![2], second.cookies[0]![2])
})

test("AuthController.refresh: passes the cookie value, sets the new cookie, body is only access", async () => {
  const calls: unknown[][] = []
  const controller = new AuthController(fakeAuthService(calls))
  const { res, cookies } = fakeResponse()
  const body = await controller.refresh(requestWithCookies({ refresh_token: "from-cookie" }), res)

  assert.deepEqual(calls, [["refreshTokens", "from-cookie"]])
  assert.deepEqual(body, { accessToken: "f" })
  assert.equal(cookies.length, 1)
  const [name, value, options] = cookies[0]!
  assert.equal(name, "refresh_token")
  assert.equal(value, "refresh-f")
  assert.deepEqual(options, expectedCookieOptions)
})

test("AuthController.refresh: a missing or non-string cookie reaches the service as undefined", async () => {
  // cookie-parser turns `j:{...}` cookies into objects, so the value is not always a string.
  for (const cookies of [{}, { other: "x" }, { refresh_token: { a: 1 } }, { refresh_token: 42 }]) {
    const calls: unknown[][] = []
    const controller = new AuthController(fakeAuthService(calls))
    const { res, cookies: set } = fakeResponse()

    await rejectsUnauthorized(controller.refresh(requestWithCookies(cookies), res))
    assert.deepEqual(calls, [["refreshTokens", undefined]])
    assert.equal(set.length, 0, "no new cookie is set on 401")
  }
})

// --- AuthController.logout ---

// The browser drops a cookie only when path/secure/sameSite match the ones it was set with.
const expectedClearOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/auth",
}

test("AuthController.logout: passes the cookie value, clears the cookie, no body", async () => {
  const calls: unknown[][] = []
  const controller = new AuthController(fakeAuthService(calls))
  const { res, cookies, cleared } = fakeResponse()
  const body = await controller.logout(requestWithCookies({ refresh_token: "from-cookie" }), res)

  assert.equal(body, undefined)
  assert.deepEqual(calls, [["logout", "from-cookie"]])
  assert.equal(cookies.length, 0, "logout sets no new cookie")
  assert.equal(cleared.length, 1)
  const [name, options] = cleared[0]!
  assert.equal(name, "refresh_token")
  assert.deepEqual(options, expectedClearOptions)
  assert.equal("expires" in options, false)
  assert.equal("maxAge" in options, false)
})

test("AuthController.logout: a missing or non-string cookie still succeeds and clears it", async () => {
  for (const cookies of [{}, { other: "x" }, { refresh_token: { a: 1 } }, { refresh_token: 42 }]) {
    const calls: unknown[][] = []
    const controller = new AuthController(fakeAuthService(calls))
    const { res, cleared } = fakeResponse()

    assert.equal(await controller.logout(requestWithCookies(cookies), res), undefined)
    assert.deepEqual(calls, [["logout", undefined]])
    assert.deepEqual(cleared, [["refresh_token", expectedClearOptions]])
  }
})

test("AuthController.logout: a database failure propagates (500), the cookie is kept for a retry", async () => {
  const controller = new AuthController(fakeAuthService([]))
  const { res, cleared } = fakeResponse()

  await assert.rejects(
    controller.logout(requestWithCookies({ refresh_token: "db-down" }), res),
    /connection lost/,
  )
  assert.equal(cleared.length, 0)
})

// --- AuthController.refresh: clearing a dead cookie ---

test("AuthController.refresh: a 401 clears the cookie and keeps the same exception", async () => {
  const original = new UnauthorizedException("Invalid refresh token")
  const controller = new AuthController({
    refreshTokens: async () => {
      throw original
    },
  } as unknown as AuthService)
  const { res, cookies, cleared } = fakeResponse()

  await assert.rejects(
    controller.refresh(requestWithCookies({ refresh_token: "used" }), res),
    (e) => e === original,
  )
  assert.deepEqual(cleared, [["refresh_token", expectedClearOptions]])
  assert.equal(cookies.length, 0)
})

test("AuthController.refresh: a missing or non-string cookie gets a 401 with the cookie cleared", async () => {
  for (const cookies of [{}, { other: "x" }, { refresh_token: { a: 1 } }]) {
    const controller = new AuthController(fakeAuthService([]))
    const { res, cleared } = fakeResponse()

    await rejectsUnauthorized(controller.refresh(requestWithCookies(cookies), res))
    assert.deepEqual(cleared, [["refresh_token", expectedClearOptions]])
  }
})

test("AuthController.refresh: a non-401 failure propagates and keeps the cookie", async () => {
  const controller = new AuthController(fakeAuthService([]))
  const { res, cookies, cleared } = fakeResponse()

  await assert.rejects(
    controller.refresh(requestWithCookies({ refresh_token: "db-down" }), res),
    /connection lost/,
  )
  assert.equal(cleared.length, 0, "the token may still be valid, a retry can succeed")
  assert.equal(cookies.length, 0)
})

test("AuthController.refresh: success sets the new cookie and clears nothing", async () => {
  const controller = new AuthController(fakeAuthService([]))
  const { res, cookies, cleared } = fakeResponse()
  await controller.refresh(requestWithCookies({ refresh_token: "from-cookie" }), res)

  assert.equal(cookies.length, 1)
  assert.equal(cleared.length, 0)
})

// --- AuthController: rate limits ---

// @nestjs/throttler does not export its metadata keys: "THROTTLER:LIMIT"/"THROTTLER:TTL" + name.
const throttleOf = (handler: object) => ({
  limit: Reflect.getMetadata("THROTTLER:LIMITdefault", handler) as unknown,
  ttl: Reflect.getMetadata("THROTTLER:TTLdefault", handler) as unknown,
})

test("AuthController: login and register have strict per-minute limits", () => {
  assert.deepEqual(throttleOf(AuthController.prototype.login), { limit: 5, ttl: 60_000 })
  assert.deepEqual(throttleOf(AuthController.prototype.register), { limit: 3, ttl: 60_000 })
})

test("AuthController: other routes use the global default and are not skipped", () => {
  for (const handler of [
    AuthController.prototype.refresh,
    AuthController.prototype.logout,
    AuthController.prototype.getCurrentUser,
  ]) {
    assert.deepEqual(throttleOf(handler), { limit: undefined, ttl: undefined })
    assert.equal(Reflect.getMetadata("THROTTLER:SKIPdefault", handler), undefined)
  }
  assert.equal(Reflect.getMetadata("THROTTLER:SKIPdefault", AuthController), undefined)
})

test("AuthController.logout: public route answering 204", () => {
  const handler = AuthController.prototype.logout

  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), true)
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 204)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "logout")
  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
})
