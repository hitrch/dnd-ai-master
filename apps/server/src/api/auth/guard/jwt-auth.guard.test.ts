import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import { type ExecutionContext, HttpException, UnauthorizedException } from "@nestjs/common"
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js"
import { Reflector } from "@nestjs/core"
import { JwtService } from "@nestjs/jwt"
import { JwtAuthGuard } from "./jwt-auth.guard.js"
import { IS_PUBLIC_KEY, Public } from "./decorators/public.decorator.js"
import { CurrentUser } from "./decorators/current-user.decorator.js"

const id = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const secret = "test-secret-0123456789abcdef0123456789abcdef"

const jwt = new JwtService({ secret, signOptions: { expiresIn: 900 } })
const guard = new JwtAuthGuard(jwt, new Reflector())

class ProtectedController {
  handler(): void {}
}

class MixedController {
  @Public()
  open(): void {}

  closed(): void {}
}

@Public()
class PublicController {
  handler(): void {}
}

interface FakeRequest {
  headers: { authorization?: string }
  userId?: string
}

function contextFor(
  request: FakeRequest,
  handler: () => void = ProtectedController.prototype.handler,
  controller: object = ProtectedController,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext
}

function withHeader(authorization?: string): FakeRequest {
  return authorization === undefined ? { headers: {} } : { headers: { authorization } }
}

async function assertRejected(request: FakeRequest): Promise<void> {
  await assert.rejects(guard.canActivate(contextFor(request)), (error) => {
    assert.ok(error instanceof UnauthorizedException, `expected 401, got ${String(error)}`)
    assert.doesNotMatch(error.message, /jwt|signature|malformed|expired/i)
    return true
  })
  assert.equal(request.userId, undefined)
}

// --- Public routes ---

test("guard: @Public() method passes without a header and sets no user", async () => {
  const request = withHeader()
  const context = contextFor(request, MixedController.prototype.open, MixedController)

  assert.equal(await guard.canActivate(context), true)
  assert.equal(request.userId, undefined)
})

test("guard: @Public() on the class opens all its methods", async () => {
  const context = contextFor(withHeader(), PublicController.prototype.handler, PublicController)

  assert.equal(await guard.canActivate(context), true)
})

test("guard: a method without @Public() next to a public one stays closed", async () => {
  const context = contextFor(withHeader(), MixedController.prototype.closed, MixedController)

  await assert.rejects(guard.canActivate(context), UnauthorizedException)
})

test("guard: public route ignores even a broken header", async () => {
  const context = contextFor(
    withHeader("Bearer garbage"),
    PublicController.prototype.handler,
    PublicController,
  )

  assert.equal(await guard.canActivate(context), true)
})

// --- Valid tokens ---

test("guard: valid Bearer token passes and puts only the user id on the request", async () => {
  const request = withHeader(`Bearer ${await jwt.signAsync({ sub: id })}`)

  assert.equal(await guard.canActivate(contextFor(request)), true)
  assert.equal(request.userId, id)
  assert.deepEqual(Object.keys(request).sort(), ["headers", "userId"])
})

test("guard: the scheme is case-insensitive", async () => {
  const request = withHeader(`bearer ${await jwt.signAsync({ sub: id })}`)

  assert.equal(await guard.canActivate(contextFor(request)), true)
  assert.equal(request.userId, id)
})

// --- Malformed header ---

test("guard: missing header is 401", async () => {
  await assertRejected(withHeader())
})

test("guard: wrong scheme, missing token, extra parts are 401", async () => {
  const token = await jwt.signAsync({ sub: id })
  for (const header of [
    `Basic ${token}`,
    token,
    "Bearer",
    "Bearer ",
    `Bearer ${token} extra`,
    `Bearer  ${token}`,
    "",
  ]) {
    await assertRejected(withHeader(header))
  }
})

// --- Bad tokens ---

test("guard: tampered token is 401", async () => {
  const token = await jwt.signAsync({ sub: id })
  const [header, , signature] = token.split(".")
  const forged = Buffer.from(JSON.stringify({ sub: "11111111-1111-4111-8111-111111111111" }))
  await assertRejected(withHeader(`Bearer ${header}.${forged.toString("base64url")}.${signature}`))
  await assertRejected(withHeader(`Bearer ${token.slice(0, -2)}xx`))
})

test("guard: token signed with another secret is 401", async () => {
  const foreign = new JwtService({ secret: "someone-else-secret" })
  await assertRejected(withHeader(`Bearer ${await foreign.signAsync({ sub: id })}`))
})

test("guard: expired token is 401", async () => {
  const noTtl = new JwtService({ secret })
  const expired = await noTtl.signAsync({ sub: id, exp: Math.floor(Date.now() / 1000) - 10 })
  await assertRejected(withHeader(`Bearer ${expired}`))
})

test("guard: garbage instead of a token is 401", async () => {
  await assertRejected(withHeader("Bearer not.a.jwt"))
  await assertRejected(withHeader("Bearer abc"))
})

test("guard: correctly signed token with a wrong payload shape is 401", async () => {
  for (const payload of [{}, { sub: 42 }, { sub: "not-a-uuid" }, { userId: id }]) {
    await assertRejected(withHeader(`Bearer ${await jwt.signAsync(payload)}`))
  }
})

test("guard: every rejection is an HttpException, never a raw library error", async () => {
  for (const header of [undefined, "Bearer x.y.z", "Basic abc"]) {
    await assert.rejects(guard.canActivate(contextFor(withHeader(header))), HttpException)
  }
})

// --- @Public() ---

test("@Public(): stores true under IS_PUBLIC_KEY on a method and on a class", () => {
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, MixedController.prototype.open), true)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, PublicController), true)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, MixedController.prototype.closed), undefined)
})

// --- @CurrentUser() ---

type ParamFactory = (data: unknown, context: ExecutionContext) => unknown

function currentUserFactory(): ParamFactory {
  class Probe {
    handler(@CurrentUser() _userId: string): void {}
  }
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, "handler") as Record<
    string,
    { factory: ParamFactory }
  >
  const entry = Object.values(args)[0]!
  assert.ok(entry, "expected @CurrentUser() to register a route argument")
  return entry.factory
}

test("@CurrentUser(): returns the user id the guard put on the request", () => {
  const value = currentUserFactory()(undefined, contextFor({ headers: {}, userId: id }))

  assert.equal(value, id)
})

test("@CurrentUser(): after the guard it receives exactly the token's sub", async () => {
  const request = withHeader(`Bearer ${await jwt.signAsync({ sub: id })}`)
  const context = contextFor(request)
  await guard.canActivate(context)

  assert.equal(currentUserFactory()(undefined, context), id)
})

test("@CurrentUser(): without a user id it fails loudly as a programmer error, not 401", () => {
  assert.throws(
    () => currentUserFactory()(undefined, contextFor({ headers: {} })),
    (error) => {
      assert.ok(error instanceof Error)
      assert.ok(!(error instanceof HttpException), "must not look like a client error")
      return true
    },
  )
})
