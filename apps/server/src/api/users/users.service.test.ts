import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { inspect } from "node:util"
import {
  ConflictException,
  HttpException,
  InternalServerErrorException,
  Logger,
} from "@nestjs/common"
import { type EntityManager, QueryFailedError, type Repository } from "typeorm"
import { UsersService } from "./users.service.js"
import { User } from "./user.entity.js"

const email = "vasya@mail.ru"
const passwordHash = "$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA"
const nickname = "user_b7ee80ed2e5b"
const newUser = { email, passwordHash, nickname }
const insertQuery = 'INSERT INTO "users"("id", "email", "password_hash") VALUES (DEFAULT, $1, $2)'

// Names from the migrations, written out on purpose: a wrong constant in the code must fail here.
const EMAIL_CONSTRAINT = "UQ_97672ac88f789774dd47f7c8be3"
const NICKNAME_CONSTRAINT = "UQ_ad02a1be8707004cb805a4b5023"

// Same shape TypeORM produces when pg rejects the INSERT: parameters and detail carry the values.
function queryFailed(code: string | undefined, constraint?: string): QueryFailedError {
  const driverError = Object.assign(new Error(`database error ${code}`), {
    ...(code === undefined ? {} : { code }),
    ...(constraint === undefined ? {} : { constraint }),
    table: "users",
    detail: `Failing row contains (${email}, ${passwordHash}).`,
  })
  return new QueryFailedError(insertQuery, [email, passwordHash], driverError)
}

function fakeRepository(save: (data: unknown) => Promise<unknown>): {
  repository: Repository<User>
  calls: unknown[]
} {
  const calls: unknown[] = []
  const repository = {
    save: (data: unknown) => {
      calls.push(data)
      return save(data)
    },
  } as unknown as Repository<User>
  return { repository, calls }
}

function failingRepository(error: unknown) {
  return fakeRepository(async () => {
    throw error
  })
}

function mockLoggerError(t: TestContext) {
  return t.mock.method(Logger.prototype, "error", () => {})
}

test("createUser: saves exactly the given data and returns the saved user", async (t) => {
  const loggerError = mockLoggerError(t)
  const saved = {
    id: "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11",
    email,
    passwordHash,
    nickname,
    createdAt: new Date(),
  }
  const { repository, calls } = fakeRepository(async () => saved)
  const service = new UsersService(repository)

  assert.equal(await service.createUser(newUser), saved)
  assert.deepEqual(calls, [newUser])
  assert.equal(loggerError.mock.callCount(), 0)
})

test("createUser: email taken (23505 on its constraint) -> 409, nothing logged", async (t) => {
  const loggerError = mockLoggerError(t)
  const service = new UsersService(
    failingRepository(queryFailed("23505", EMAIL_CONSTRAINT)).repository,
  )

  await assert.rejects(service.createUser(newUser), (error: unknown) => {
    assert.ok(error instanceof ConflictException, "expected ConflictException")
    assert.equal(error.getStatus(), 409)
    assert.equal(error.message, "Email already registered")
    const printed = inspect(error, { depth: 10 })
    assert.ok(!printed.includes(email), "email must not be in the error")
    assert.ok(!printed.includes(EMAIL_CONSTRAINT), "database names must not reach the client")
    return true
  })
  assert.equal(loggerError.mock.callCount(), 0)
})

for (const constraint of [NICKNAME_CONSTRAINT, undefined]) {
  test(`createUser: 23505 on ${constraint ? "the nickname" : "an unknown constraint"} -> 500 and a log line, not "email taken"`, async (t) => {
    const loggerError = mockLoggerError(t)
    const service = new UsersService(failingRepository(queryFailed("23505", constraint)).repository)

    await assert.rejects(service.createUser(newUser), (error: unknown) => {
      assert.ok(error instanceof InternalServerErrorException, "expected 500")
      assert.equal(error.message, "Failed to create user")
      return true
    })
    assert.equal(loggerError.mock.callCount(), 1)
    const logged = inspect(loggerError.mock.calls[0]!.arguments, { depth: 10 })
    assert.ok(logged.includes("23505"), "log must name the SQLSTATE code")
    if (constraint) assert.ok(logged.includes(constraint), "log must name the constraint")
    assert.ok(!logged.includes(email), "email must not be logged")
  })
}

test("createUser: other database error -> 500, safe log line, no values leak", async (t) => {
  const loggerError = mockLoggerError(t)
  const service = new UsersService(failingRepository(queryFailed("23514")).repository)

  await assert.rejects(service.createUser(newUser), (error: unknown) => {
    assert.ok(
      error instanceof InternalServerErrorException,
      "expected InternalServerErrorException",
    )
    assert.equal(error.getStatus(), 500)
    assert.equal(error.cause, undefined, "original error must not be attached")
    const printed = inspect(error, { depth: 10 })
    assert.ok(!printed.includes(passwordHash), "hash must not be in the thrown error")
    assert.ok(!printed.includes(email), "email must not be in the thrown error")
    return true
  })

  assert.equal(loggerError.mock.callCount(), 1)
  const logged = inspect(loggerError.mock.calls[0]!.arguments, { depth: 10 })
  assert.ok(logged.includes("23514"), "log must name the SQLSTATE code")
  assert.ok(!logged.includes(passwordHash), "hash must not be logged")
  assert.ok(!logged.includes(email), "email must not be logged")
})

test("createUser: driver error without code is not treated as a conflict", async (t) => {
  mockLoggerError(t)
  const service = new UsersService(failingRepository(queryFailed(undefined)).repository)

  await assert.rejects(service.createUser(newUser), InternalServerErrorException)
})

test("createUser: non-database error is rethrown as is, nothing logged", async (t) => {
  const loggerError = mockLoggerError(t)
  const original = new Error("connection terminated unexpectedly")
  const service = new UsersService(failingRepository(original).repository)

  await assert.rejects(service.createUser(newUser), (error: unknown) => {
    assert.equal(error, original)
    assert.ok(!(error instanceof HttpException))
    return true
  })
  assert.equal(loggerError.mock.callCount(), 0)
})

// --- findAllUsers ---

test("findAllUsers: sorting is done by the database (ORDER BY created_at ASC)", async () => {
  const options: unknown[] = []
  const rows = [{ id: "a" }, { id: "b" }]
  const repository = {
    find: async (findOptions: unknown) => {
      options.push(findOptions)
      return rows
    },
  } as unknown as Repository<User>

  const result = await new UsersService(repository).findAllUsers()

  assert.deepEqual(options, [{ order: { createdAt: "ASC" } }])
  assert.equal(result, rows, "rows are returned as the database gave them, not re-sorted")
})

// --- updateUserRole ---

function roleRepository(found: User | null) {
  const finds: unknown[] = []
  const saves: unknown[] = []
  const repository = {
    findOneBy: async (where: unknown) => {
      finds.push(where)
      return found
    },
    save: async (data: unknown) => {
      saves.push(data)
      return data
    },
  } as unknown as Repository<User>
  return { repository, finds, saves }
}

const storedUser: User = {
  id: "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11",
  email,
  passwordHash,
  nickname,
  role: "user",
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  deletedAt: null,
}

test("updateUserRole: unknown id -> null, nothing saved", async () => {
  const { repository, finds, saves } = roleRepository(null)

  assert.equal(await new UsersService(repository).updateUserRole(storedUser.id, "admin"), null)
  assert.deepEqual(finds, [{ id: storedUser.id }])
  assert.deepEqual(saves, [])
})

test("updateUserRole: saves the found user with only the role changed and returns it", async () => {
  const { repository, finds, saves } = roleRepository({ ...storedUser })

  const result = await new UsersService(repository).updateUserRole(storedUser.id, "admin")

  assert.deepEqual(finds, [{ id: storedUser.id }])
  assert.deepEqual(saves, [{ ...storedUser, role: "admin" }])
  assert.deepEqual(result, { ...storedUser, role: "admin" })
  assert.ok(result?.createdAt instanceof Date, "a real entity, not a raw row")
})

// --- softDeleteUserById ---

function softDeleteRepository(affected: number | undefined) {
  const calls: unknown[] = []
  const repository = {
    softDelete: async (criteria: unknown) => {
      calls.push(criteria)
      return { affected, raw: [], generatedMaps: [] }
    },
  } as unknown as Repository<User>
  return { repository, calls }
}

test("softDeleteUserById: one softDelete by id, true when a row was affected", async () => {
  const { repository, calls } = softDeleteRepository(1)

  assert.equal(await new UsersService(repository).softDeleteUserById(storedUser.id), true)
  assert.deepEqual(calls, [storedUser.id])
})

test("softDeleteUserById: with a manager the soft delete goes through it, not the injected repository", async () => {
  const { repository, calls } = softDeleteRepository(1)
  const entities: unknown[] = []
  const txCalls: unknown[] = []
  const manager = {
    getRepository: (entity: unknown) => {
      entities.push(entity)
      return {
        softDelete: async (criteria: unknown) => {
          txCalls.push(criteria)
          return { affected: 1, raw: [], generatedMaps: [] }
        },
      }
    },
  } as unknown as EntityManager

  assert.equal(await new UsersService(repository).softDeleteUserById(storedUser.id, manager), true)
  assert.deepEqual(entities, [User])
  assert.deepEqual(txCalls, [storedUser.id])
  assert.deepEqual(calls, [], "the injected repository is outside the transaction")
})

test("softDeleteUserById: nothing affected (unknown or already deleted) -> false, not an error", async () => {
  const { repository } = softDeleteRepository(0)

  assert.equal(await new UsersService(repository).softDeleteUserById(storedUser.id), false)
})

test("softDeleteUserById: the driver did not report affected rows -> false, never a false success", async () => {
  const { repository } = softDeleteRepository(undefined)

  assert.equal(await new UsersService(repository).softDeleteUserById(storedUser.id), false)
})
