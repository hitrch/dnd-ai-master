import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import type { EntityManager, Repository } from "typeorm"
import type { ConfigService } from "@nestjs/config"
import type { Env } from "../../config/env.js"
import { Session } from "./session.entity.js"
import { SessionsService } from "./sessions.service.js"

const userId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const msPerDay = 24 * 60 * 60 * 1000

type Saved = Record<string, unknown>

// Records the chain of an update query: createQueryBuilder().update().set().where().returning().execute()
interface UpdateQuery {
  calls: string[]
  set?: Saved
  where?: Saved
  returning?: unknown
}

interface FakeSessions {
  service: SessionsService
  saved: Saved[]
  keys: string[]
  queries: UpdateQuery[]
  deleted: Saved[]
}

function makeService(days = 30, rows: Saved[] = []): FakeSessions {
  const saved: Saved[] = []
  const keys: string[] = []
  const queries: UpdateQuery[] = []
  const deleted: Saved[] = []
  const repository = {
    // Repository.delete resolves with affected = 0 when nothing matched; it does not throw.
    delete: async (criteria: Saved) => {
      deleted.push(criteria)
      return { raw: [], affected: 0 }
    },
    save: async (data: Saved) => {
      saved.push(data)
      return { id: "session-id", createdAt: new Date(), ...data }
    },
    createQueryBuilder: () => {
      const query: UpdateQuery = { calls: ["createQueryBuilder"] }
      queries.push(query)
      const builder = {
        update: () => (query.calls.push("update"), builder),
        set: (values: Saved) => (query.calls.push("set"), (query.set = values), builder),
        where: (values: Saved) => (query.calls.push("where"), (query.where = values), builder),
        returning: (values: unknown) => (
          query.calls.push("returning"),
          (query.returning = values),
          builder
        ),
        // Postgres UPDATE ... RETURNING: raw holds the database rows with snake_case keys.
        execute: async () => (
          query.calls.push("execute"),
          { raw: rows, affected: rows.length, generatedMaps: [] }
        ),
      }
      return builder
    },
  } as unknown as Repository<Session>
  const config = {
    get: (key: string) => {
      keys.push(key)
      return days
    },
  } as unknown as ConfigService<Env, true>
  return { service: new SessionsService(repository, config), saved, keys, queries, deleted }
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")

test("createSession: saves exactly userId, tokenHash and expiresAt", async () => {
  const { service, saved } = makeService()
  await service.createSession(userId)

  assert.equal(saved.length, 1)
  assert.deepEqual(Object.keys(saved[0]!).sort(), ["expiresAt", "tokenHash", "userId"])
  assert.equal(saved[0]!.userId, userId)
})

test("createSession: the token is 32 random bytes in base64url", async () => {
  const { service } = makeService()
  const { refreshToken } = await service.createSession(userId)

  assert.match(refreshToken, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(Buffer.from(refreshToken, "base64url").length, 32)
})

test("createSession: only the SHA-256 hex of the token is stored, never the token", async () => {
  const { service, saved } = makeService()
  const { refreshToken } = await service.createSession(userId)

  assert.equal(saved[0]!.tokenHash, sha256(refreshToken))
  assert.match(String(saved[0]!.tokenHash), /^[0-9a-f]{64}$/)
  assert.ok(!Object.values(saved[0]!).includes(refreshToken), "raw token must not be saved")
})

test("createSession: returns the token and expiresAt, not the hash", async () => {
  const { service, saved } = makeService()
  const result = await service.createSession(userId)

  assert.deepEqual(Object.keys(result).sort(), ["expiresAt", "refreshToken"])
  assert.equal(result.expiresAt, saved[0]!.expiresAt)
})

test("createSession: expiresAt is now + REFRESH_TOKEN_EXPIRES_IN_DAYS", async () => {
  for (const days of [1, 7, 30]) {
    const { service, saved, keys } = makeService(days)
    const before = Date.now()
    const { expiresAt } = await service.createSession(userId)
    const after = Date.now()

    assert.ok(expiresAt instanceof Date)
    assert.ok(saved[0]!.expiresAt instanceof Date, "a Date is saved, not a number")
    assert.ok(expiresAt.getTime() >= before + days * msPerDay)
    assert.ok(expiresAt.getTime() <= after + days * msPerDay)
    assert.deepEqual(keys, ["REFRESH_TOKEN_EXPIRES_IN_DAYS"])
  }
})

test("createSession: every call creates a new session with a new token (no reuse per user)", async () => {
  const { service, saved } = makeService()
  const first = await service.createSession(userId)
  const second = await service.createSession(userId)

  assert.equal(saved.length, 2)
  assert.notEqual(first.refreshToken, second.refreshToken)
  assert.notEqual(saved[0]!.tokenHash, saved[1]!.tokenHash)
})

// --- rotateSession ---

const oldRefreshToken = "old-refresh-token"

test("rotateSession: one UPDATE ... RETURNING, no find-then-update and no save", async () => {
  const { service, queries, saved } = makeService(30, [{ user_id: userId }])
  await service.rotateSession(oldRefreshToken)

  assert.equal(queries.length, 1)
  assert.deepEqual(queries[0]!.calls, [
    "createQueryBuilder",
    "update",
    "set",
    "where",
    "returning",
    "execute",
  ])
  assert.equal(saved.length, 0)
})

test("rotateSession: matches by the hash of the old token and only unexpired sessions", async () => {
  const { service, queries } = makeService(30, [{ user_id: userId }])
  const before = Date.now()
  await service.rotateSession(oldRefreshToken)
  const after = Date.now()

  const where = queries[0]!.where!
  assert.deepEqual(Object.keys(where).sort(), ["expiresAt", "tokenHash"])
  assert.equal(where.tokenHash, sha256(oldRefreshToken))
  const expiry = where.expiresAt as { type: string; value: Date }
  assert.equal(expiry.type, "moreThan")
  assert.ok(expiry.value instanceof Date)
  assert.ok(expiry.value.getTime() >= before && expiry.value.getTime() <= after)
})

test("rotateSession: writes the hash of the new token and a new sliding expiry", async () => {
  const { service, queries } = makeService(7, [{ user_id: userId }])
  const before = Date.now()
  const result = await service.rotateSession(oldRefreshToken)
  const after = Date.now()

  assert.ok(result)
  const set = queries[0]!.set!
  assert.deepEqual(Object.keys(set).sort(), ["expiresAt", "tokenHash"])
  assert.equal(set.tokenHash, sha256(result.refreshToken))
  assert.equal(set.expiresAt, result.expiresAt)
  assert.ok(result.expiresAt.getTime() >= before + 7 * msPerDay)
  assert.ok(result.expiresAt.getTime() <= after + 7 * msPerDay)
})

test("rotateSession: returns userId from the RETURNING row and a fresh base64url token", async () => {
  const { service, queries } = makeService(30, [{ user_id: userId }])
  const result = await service.rotateSession(oldRefreshToken)

  assert.deepEqual(queries[0]!.returning, ["userId"], "array form takes entity property names")
  assert.ok(result)
  assert.deepEqual(Object.keys(result).sort(), ["expiresAt", "refreshToken", "userId"])
  assert.equal(result.userId, userId)
  assert.match(result.refreshToken, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(result.refreshToken, oldRefreshToken)
})

test("rotateSession: no row updated (unknown, expired or already rotated) gives null", async () => {
  const { service } = makeService(30, [])

  assert.equal(await service.rotateSession(oldRefreshToken), null)
})

test("rotateSession: two rotations give two different new tokens", async () => {
  const { service } = makeService(30, [{ user_id: userId }])
  const first = await service.rotateSession(oldRefreshToken)
  const second = await service.rotateSession(oldRefreshToken)

  assert.notEqual(first?.refreshToken, second?.refreshToken)
})

// --- deleteSession ---

test("deleteSession: one DELETE by the hash of the token, nothing else", async () => {
  const { service, deleted, queries, saved } = makeService()
  await service.deleteSession(oldRefreshToken)

  assert.deepEqual(deleted, [{ tokenHash: sha256(oldRefreshToken) }])
  assert.equal(queries.length, 0, "no find-then-delete")
  assert.equal(saved.length, 0)
})

test("deleteSession: the raw token never reaches the repository", async () => {
  const { service, deleted } = makeService()
  await service.deleteSession(oldRefreshToken)

  assert.ok(!JSON.stringify(deleted).includes(oldRefreshToken))
})

// --- deleteSessionsByUserId ---

// An EntityManager stand-in: hands out its own repository for Session and records the calls.
function fakeManager() {
  const deleted: Saved[] = []
  const entities: unknown[] = []
  const manager = {
    getRepository: (entity: unknown) => {
      entities.push(entity)
      return {
        delete: async (criteria: Saved) => {
          deleted.push(criteria)
          return { raw: [], affected: 3 }
        },
      }
    },
  } as unknown as EntityManager
  return { manager, deleted, entities }
}

test("deleteSessionsByUserId: one DELETE by userId, nothing else", async () => {
  const { service, deleted, queries, saved } = makeService()

  assert.equal(await service.deleteSessionsByUserId(userId), undefined)

  assert.deepEqual(deleted, [{ userId }])
  assert.deepEqual(queries, [])
  assert.deepEqual(saved, [])
})

test("deleteSessionsByUserId: with a manager the DELETE goes through it, not the injected repository", async () => {
  const { service, deleted } = makeService()
  const tx = fakeManager()

  await service.deleteSessionsByUserId(userId, tx.manager)

  assert.deepEqual(tx.entities, [Session])
  assert.deepEqual(tx.deleted, [{ userId }])
  assert.deepEqual(deleted, [], "the injected repository is outside the transaction")
})

test("deleteSessionsByUserId: no sessions to delete is not an error", async () => {
  const { service } = makeService()

  assert.equal(await service.deleteSessionsByUserId(userId), undefined)
})

test("deleteSession: nothing matched (unknown or already deleted) resolves without error", async () => {
  const { service } = makeService()

  assert.equal(await service.deleteSession(oldRefreshToken), undefined)
  assert.equal(await service.deleteSession(oldRefreshToken), undefined)
})
