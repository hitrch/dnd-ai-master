import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import type { UserRole } from "@dnd/shared"
import type { UsersService } from "../../users/users.service.js"
import type { User } from "../../users/user.entity.js"
import { RolesGuard } from "./roles.guard.js"
import { ROLES_KEY, Roles } from "./decorators/roles.decorator.js"

const id = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"

function userWith(role: UserRole): User {
  return {
    id,
    email: "vasya@mail.ru",
    passwordHash: "hash",
    nickname: "vasya",
    role,
    createdAt: new Date(),
    deletedAt: null,
  }
}

interface FakeUsers {
  usersService: UsersService
  lookups: string[]
}

function fakeUsersService(stored: User | null): FakeUsers {
  const lookups: string[] = []
  const usersService = {
    findUserById: async (userId: string) => {
      lookups.push(userId)
      return stored
    },
  } as unknown as UsersService
  return { usersService, lookups }
}

class NoRolesController {
  handler(): void {}
}

@Roles("admin")
class AdminOnlyController {
  handler(): void {}

  @Roles("admin", "user")
  open(): void {}
}

class MixedController {
  @Roles("admin")
  closed(): void {}

  @Roles()
  emptyList(): void {}

  free(): void {}
}

function contextFor(
  handler: () => void,
  controller: object,
  request: { userId?: string } = { userId: id },
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext
}

function guardWith(stored: User | null) {
  const fake = fakeUsersService(stored)
  return { guard: new RolesGuard(new Reflector(), fake.usersService), lookups: fake.lookups }
}

// --- @Roles() ---

test("@Roles(): stores the list of required roles on a class and on a method", () => {
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, AdminOnlyController), ["admin"])
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, MixedController.prototype.closed), ["admin"])
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, MixedController.prototype.emptyList), [])
  assert.equal(Reflect.getMetadata(ROLES_KEY, MixedController.prototype.free), undefined)
})

// --- routes without roles ---

test("RolesGuard: a route without @Roles() passes without touching the database", async () => {
  for (const [handler, controller] of [
    [NoRolesController.prototype.handler, NoRolesController],
    [MixedController.prototype.free, MixedController],
    [MixedController.prototype.emptyList, MixedController],
  ] as const) {
    const { guard, lookups } = guardWith(null)

    assert.equal(await guard.canActivate(contextFor(handler, controller, {})), true)
    assert.deepEqual(lookups, [])
  }
})

// --- routes with roles ---

test("RolesGuard: admin passes a class-level @Roles('admin'); the role is read by the request's userId", async () => {
  const { guard, lookups } = guardWith(userWith("admin"))
  const context = contextFor(AdminOnlyController.prototype.handler, AdminOnlyController)

  assert.equal(await guard.canActivate(context), true)
  assert.deepEqual(lookups, [id])
})

test("RolesGuard: a user without the role gets 403, not 401", async () => {
  const { guard } = guardWith(userWith("user"))
  const context = contextFor(AdminOnlyController.prototype.handler, AdminOnlyController)

  await assert.rejects(guard.canActivate(context), (error) => {
    assert.ok(error instanceof ForbiddenException, `expected 403, got ${String(error)}`)
    return true
  })
})

test("RolesGuard: a method-level @Roles() overrides the class one", async () => {
  const { guard } = guardWith(userWith("user"))
  const context = contextFor(AdminOnlyController.prototype.open, AdminOnlyController)

  assert.equal(await guard.canActivate(context), true)
})

test("RolesGuard: a method-level @Roles('admin') closes only that method", async () => {
  const { guard } = guardWith(userWith("user"))

  await assert.rejects(
    guard.canActivate(contextFor(MixedController.prototype.closed, MixedController)),
    ForbiddenException,
  )
  assert.equal(
    await guard.canActivate(contextFor(MixedController.prototype.free, MixedController)),
    true,
  )
})

test("RolesGuard: a deleted user (valid token, no row) gets 401", async () => {
  const { guard } = guardWith(null)
  const context = contextFor(AdminOnlyController.prototype.handler, AdminOnlyController)

  await assert.rejects(guard.canActivate(context), UnauthorizedException)
})

test("RolesGuard: the role comes from the database on every request, not cached", async () => {
  const stored = userWith("admin")
  const { guard, lookups } = guardWith(stored)
  const context = contextFor(AdminOnlyController.prototype.handler, AdminOnlyController)

  assert.equal(await guard.canActivate(context), true)
  stored.role = "user"
  await assert.rejects(guard.canActivate(context), ForbiddenException)
  assert.equal(lookups.length, 2)
})

test("RolesGuard: @Roles() without authentication (no userId) is a programmer error, not 401/403", async () => {
  const { guard, lookups } = guardWith(userWith("admin"))
  const context = contextFor(AdminOnlyController.prototype.handler, AdminOnlyController, {})

  await assert.rejects(guard.canActivate(context), (error) => {
    assert.ok(error instanceof Error)
    assert.ok(!(error instanceof HttpException), "must not look like a client error")
    return true
  })
  assert.deepEqual(lookups, [])
})
