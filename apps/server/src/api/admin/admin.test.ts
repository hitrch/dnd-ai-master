import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import { ForbiddenException, NotFoundException, RequestMethod } from "@nestjs/common"
import {
  ManagedUserSchema,
  ManagedUsersResponseSchema,
  UpdateUserRoleBodySchema,
  type UserRole,
} from "@dnd/shared"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import type { DataSource, EntityManager } from "typeorm"
import type { UsersService } from "../users/users.service.js"
import type { SessionsService } from "../auth/sessions/sessions.service.js"
import type { MembersService } from "../rooms/services/members.service.js"
import type { User } from "../users/user.entity.js"
import { AdminService } from "./admin.service.js"
import { AdminController } from "./admin.controller.js"
import { RolesGuard } from "../auth/guard/roles.guard.js"
import { ROLES_KEY } from "../auth/guard/decorators/roles.decorator.js"

const users: User[] = [
  {
    id: "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11",
    email: "admin@mail.ru",
    passwordHash: "$argon2id$secret-hash-1",
    nickname: "admin",
    role: "admin",
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
    deletedAt: null,
  },
  {
    id: "11111111-1111-4111-8111-111111111111",
    email: "vasya@mail.ru",
    passwordHash: "$argon2id$secret-hash-2",
    nickname: "vasya",
    role: "user",
    createdAt: new Date("2026-12-02T12:30:00.000Z"),
    deletedAt: null,
  },
]

// Dependencies a test does not use: any call to them fails loudly.
const unusedDataSource = {} as DataSource
const unusedSessions = {} as SessionsService
const unusedMembers = {} as MembersService

function adminService(stored: User[] = users): AdminService {
  return new AdminService(
    { findAllUsers: async () => stored } as unknown as UsersService,
    unusedDataSource,
    unusedSessions,
    unusedMembers,
  )
}

const adminId = users[0]!.id
const targetId = users[1]!.id

// Fake UsersService.updateUserRole over an in-memory copy of `users`; records every call.
function roleService() {
  const stored = users.map((user) => ({ ...user }))
  const calls: [string, UserRole][] = []
  const usersService = {
    updateUserRole: async (id: string, role: UserRole) => {
      calls.push([id, role])
      const user = stored.find((u) => u.id === id)
      if (!user) return null
      user.role = role
      return user
    },
  } as unknown as UsersService
  return {
    service: new AdminService(usersService, unusedDataSource, unusedSessions, unusedMembers),
    calls,
  }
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

  assert.equal(ManagedUsersResponseSchema.safeParse(result).success, true)
  assert.equal(ManagedUsersResponseSchema.safeParse([]).success, true)
})

test("ManagedUsersResponseSchema: rejects an unknown role and a Date object", () => {
  const valid = {
    id: users[0]!.id,
    email: "a@b.ru",
    role: "admin",
    createdAt: "2026-12-01T10:00:00.000Z",
  }
  assert.equal(
    ManagedUsersResponseSchema.safeParse([{ ...valid, role: "moderator" }]).success,
    false,
  )
  assert.equal(
    ManagedUsersResponseSchema.safeParse([{ ...valid, createdAt: new Date() }]).success,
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

// --- updateUserRole ---

test("AdminService.updateUserRole: changes the role and returns exactly id, email, role, createdAt", async () => {
  const { service, calls } = roleService()

  const result = await service.updateUserRole(adminId, targetId, "admin")

  assert.deepEqual(calls, [[targetId, "admin"]])
  assert.deepEqual(result, {
    id: targetId,
    email: "vasya@mail.ru",
    role: "admin",
    createdAt: "2026-12-02T12:30:00.000Z",
  })
  assert.equal(ManagedUserSchema.safeParse(result).success, true)
  assert.ok(!JSON.stringify(result).includes("argon2"), "hash must not leak")
})

test("AdminService.updateUserRole: the same role is not an error", async () => {
  const { service } = roleService()

  const result = await service.updateUserRole(adminId, targetId, "user")

  assert.equal(result.role, "user")
})

test("AdminService.updateUserRole: another admin can be demoted (no hierarchy)", async () => {
  const otherAdmin = "22222222-2222-4222-8222-222222222222"
  const { service } = roleService()

  await assert.rejects(service.updateUserRole(otherAdmin, otherAdmin, "user"), ForbiddenException)
  assert.equal((await service.updateUserRole(otherAdmin, adminId, "user")).role, "user")
})

test("AdminService.updateUserRole: own role -> 403 before the database", async () => {
  const { service, calls } = roleService()

  for (const role of ["user", "admin"] as const) {
    await assert.rejects(service.updateUserRole(adminId, adminId, role), (error: unknown) => {
      assert.ok(error instanceof ForbiddenException, "expected ForbiddenException")
      assert.equal(error.getStatus(), 403)
      return true
    })
  }
  assert.deepEqual(calls, [], "UsersService must not be called")
})

test("AdminService.updateUserRole: own id in upper case is still own id after UuidPipe", async () => {
  const { service, calls } = roleService()

  const fromPath = UuidPipe.transform(adminId.toUpperCase())

  await assert.rejects(service.updateUserRole(adminId, fromPath, "user"), ForbiddenException)
  assert.deepEqual(calls, [])
})

test("AdminService.updateUserRole: unknown user -> 404", async () => {
  const { service } = roleService()

  await assert.rejects(
    service.updateUserRole(adminId, "33333333-3333-4333-8333-333333333333", "admin"),
    (error: unknown) => {
      assert.ok(error instanceof NotFoundException, "expected NotFoundException")
      assert.equal(error.getStatus(), 404)
      return true
    },
  )
})

test("UpdateUserRoleBodySchema: requires a known role, strips other fields", () => {
  assert.deepEqual(UpdateUserRoleBodySchema.parse({ role: "admin", email: "x@y.ru" }), {
    role: "admin",
  })
  assert.equal(UpdateUserRoleBodySchema.safeParse({}).success, false)
  assert.equal(UpdateUserRoleBodySchema.safeParse({ role: "moderator" }).success, false)
  assert.equal(UpdateUserRoleBodySchema.safeParse({ role: "ADMIN" }).success, false)
})

test("AdminController.updateUserRole: PATCH users/:id/role under the admin-only controller", () => {
  const handler = AdminController.prototype.updateUserRole

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.PATCH)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "users/:id/role")
  assert.equal(Reflect.getMetadata(PATH_METADATA, AdminController), "admin")
})

test("AdminController.updateUserRole: the :id path param is read by @Param and validated by UuidPipe", () => {
  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, AdminController, "updateUserRole") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  const idArg = args.find((arg) => arg.data === "id")

  assert.ok(idArg, "the id path param must be bound with @Param('id')")
  assert.equal(idArg.index, 1, "the target id is the second argument")
  assert.deepEqual(idArg.pipes, [UuidPipe])
})

// @nestjs/swagger does not export its metadata keys (DECORATORS lives under dist/, closed by "exports").
const API_PARAMETERS = "swagger/apiParameters"

test("AdminController.updateUserRole: Swagger documents :id as a UUID", () => {
  const params = Reflect.getMetadata(API_PARAMETERS, AdminController.prototype.updateUserRole) as {
    name: string
    in: string
    schema?: { format?: string }
  }[]
  const id = params.find((p) => p.name === "id")

  assert.equal(id?.in, "path")
  assert.equal(id?.schema?.format, "uuid")
})

test("AdminController.updateUserRole: passes current user, target id and role in that order", async () => {
  const received: unknown[] = []
  const service = {
    updateUserRole: async (...args: unknown[]) => {
      received.push(args)
      return { id: targetId, email: "vasya@mail.ru", role: "admin", createdAt: "x" }
    },
  } as unknown as AdminService

  await new AdminController(service).updateUserRole(adminId, targetId, { role: "admin" })

  assert.deepEqual(received, [[adminId, targetId, "admin"]])
})

// --- deleteUser ---

type Op = [operation: "softDeleteUser" | "deleteSessions", id: string, manager: unknown]

// Fake DataSource.transaction with rollback, plus fake services that record which manager they got.
// Users and sessions live in memory; an error thrown inside the transaction restores both.
function deleteService(
  options: { live?: string[]; sessions?: string[]; failSessions?: boolean } = {},
) {
  const alive = new Set(options.live ?? [adminId, targetId])
  // One entry per session row: the owner's id.
  let sessions = options.sessions ?? [adminId, adminId, targetId, targetId, targetId]
  const ops: Op[] = []
  const managers: unknown[] = []
  const events: string[] = []

  const dataSource = {
    transaction: async (work: (manager: EntityManager) => Promise<unknown>) => {
      const manager = { name: `tx${managers.length + 1}` } as unknown as EntityManager
      managers.push(manager)
      const snapshot = { alive: new Set(alive), sessions: [...sessions] }
      try {
        const result = await work(manager)
        events.push("commit")
        return result
      } catch (error) {
        alive.clear()
        snapshot.alive.forEach((id) => alive.add(id))
        sessions = snapshot.sessions
        events.push("rollback")
        throw error
      }
    },
  } as unknown as DataSource
  const usersService = {
    softDeleteUserById: async (id: string, manager?: EntityManager) => {
      ops.push(["softDeleteUser", id, manager])
      return alive.delete(id)
    },
  } as unknown as UsersService
  const sessionsService = {
    deleteSessionsByUserId: async (id: string, manager?: EntityManager) => {
      ops.push(["deleteSessions", id, manager])
      if (options.failSessions) throw new Error("connection lost")
      sessions = sessions.filter((owner) => owner !== id)
    },
  } as unknown as SessionsService
  const membersService = {
    removeUserFromAllRooms: async (id: string) => {
      events.push(`free rooms of ${id}`)
    },
  } as unknown as MembersService

  return {
    service: new AdminService(usersService, dataSource, sessionsService, membersService),
    ops,
    managers,
    events,
    alive,
    sessionsOf: (id: string) => sessions.filter((owner) => owner === id).length,
  }
}

test("AdminService.deleteUserById: soft-deletes the target and its sessions in one transaction", async () => {
  const { service, ops, managers, events, alive, sessionsOf } = deleteService()

  assert.equal(await service.deleteUserById(adminId, targetId), undefined)

  assert.equal(managers.length, 1, "exactly one transaction")
  assert.deepEqual(ops, [
    ["softDeleteUser", targetId, managers[0]],
    ["deleteSessions", targetId, managers[0]],
  ])
  assert.deepEqual(
    events,
    ["commit", `free rooms of ${targetId}`],
    "rooms are freed after the ban is committed",
  )
  assert.equal(alive.has(targetId), false)
  assert.equal(sessionsOf(targetId), 0, "the target's sessions are gone")
  assert.equal(sessionsOf(adminId), 2, "the admin's own sessions are untouched")
})

test("AdminService.deleteUserById: a user without sessions can still be deleted", async () => {
  const { service, events, alive } = deleteService({ sessions: [] })

  await service.deleteUserById(adminId, targetId)

  assert.deepEqual(events, ["commit", `free rooms of ${targetId}`])
  assert.equal(alive.has(targetId), false)
})

test("AdminService.deleteUserById: self -> 403 before the database, no transaction", async () => {
  const { service, ops, managers } = deleteService()

  await assert.rejects(service.deleteUserById(adminId, adminId), (error: unknown) => {
    assert.ok(error instanceof ForbiddenException, "expected ForbiddenException")
    assert.equal(error.getStatus(), 403)
    return true
  })
  assert.deepEqual(ops, [], "no service must be called")
  assert.equal(managers.length, 0, "no transaction must be opened")
})

test("AdminService.deleteUserById: own id in upper case is still own id after UuidPipe", async () => {
  const { service, ops, managers } = deleteService()

  await assert.rejects(
    service.deleteUserById(adminId, UuidPipe.transform(adminId.toUpperCase())),
    ForbiddenException,
  )
  assert.deepEqual(ops, [])
  assert.equal(managers.length, 0)
})

test("AdminService.deleteUserById: unknown user -> 404, sessions untouched, rolled back", async () => {
  const unknownId = "33333333-3333-4333-8333-333333333333"
  const { service, ops, events, sessionsOf } = deleteService({ sessions: [adminId, unknownId] })

  await assert.rejects(service.deleteUserById(adminId, unknownId), (error: unknown) => {
    assert.ok(error instanceof NotFoundException, "expected NotFoundException")
    assert.equal(error.getStatus(), 404)
    return true
  })
  assert.deepEqual(
    ops.map(([operation]) => operation),
    ["softDeleteUser"],
    "sessions must not be touched",
  )
  assert.deepEqual(events, ["rollback"])
  assert.equal(sessionsOf(unknownId), 1)
})

test("AdminService.deleteUserById: deleting the same user twice -> second time 404", async () => {
  const { service, ops } = deleteService()

  await service.deleteUserById(adminId, targetId)
  await assert.rejects(service.deleteUserById(adminId, targetId), NotFoundException)
  assert.equal(ops.filter(([operation]) => operation === "deleteSessions").length, 1)
})

test("AdminService.deleteUserById: sessions failing -> error propagates and the user is not deleted", async () => {
  const { service, events, alive, sessionsOf } = deleteService({ failSessions: true })

  await assert.rejects(service.deleteUserById(adminId, targetId), /connection lost/)

  assert.deepEqual(events, ["rollback"], "the error must leave the transaction callback")
  assert.equal(alive.has(targetId), true, "soft delete is rolled back")
  assert.equal(sessionsOf(targetId), 3)
})

test("AdminService.deleteUserById: another admin can be deleted (no hierarchy)", async () => {
  const otherAdmin = "22222222-2222-4222-8222-222222222222"
  const { service, ops } = deleteService({ live: [adminId, otherAdmin] })

  await service.deleteUserById(otherAdmin, adminId)
  assert.deepEqual(
    ops.map(([operation, id]) => [operation, id]),
    [
      ["softDeleteUser", adminId],
      ["deleteSessions", adminId],
    ],
  )
})

test("AdminController.deleteUserById: DELETE users/:id, 204, :id validated by UuidPipe", () => {
  const handler = AdminController.prototype.deleteUserById

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.DELETE)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "users/:id")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 204)

  const args = Object.values(
    Reflect.getMetadata(ROUTE_ARGS_METADATA, AdminController, "deleteUserById") as Record<
      string,
      { index: number; data: unknown; pipes: unknown[] }
    >,
  )
  const idArg = args.find((arg) => arg.data === "id")
  assert.ok(idArg, "the id path param must be bound with @Param('id')")
  assert.equal(idArg.index, 1)
  assert.deepEqual(idArg.pipes, [UuidPipe])

  const params = Reflect.getMetadata(API_PARAMETERS, handler) as {
    name: string
    schema?: { format?: string }
  }[]
  assert.equal(params.find((p) => p.name === "id")?.schema?.format, "uuid")
})

test("AdminController.deleteUserById: passes current user and target id, returns no body", async () => {
  const received: unknown[] = []
  const service = {
    deleteUserById: async (...args: unknown[]) => {
      received.push(args)
    },
  } as unknown as AdminService

  assert.equal(await new AdminController(service).deleteUserById(adminId, targetId), undefined)
  assert.deepEqual(received, [[adminId, targetId]])
})
