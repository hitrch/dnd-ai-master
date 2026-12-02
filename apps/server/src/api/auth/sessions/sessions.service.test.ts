import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import type { Repository } from "typeorm"
import type { ConfigService } from "@nestjs/config"
import type { Env } from "../../config/env.js"
import type { Session } from "./session.entity.js"
import { SessionsService } from "./sessions.service.js"

const userId = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"
const msPerDay = 24 * 60 * 60 * 1000

type Saved = Record<string, unknown>

function makeService(days = 30): { service: SessionsService; saved: Saved[]; keys: string[] } {
  const saved: Saved[] = []
  const keys: string[] = []
  const repository = {
    save: async (data: Saved) => {
      saved.push(data)
      return { id: "session-id", createdAt: new Date(), ...data }
    },
  } as unknown as Repository<Session>
  const config = {
    get: (key: string) => {
      keys.push(key)
      return days
    },
  } as unknown as ConfigService<Env, true>
  return { service: new SessionsService(repository, config), saved, keys }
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
  const { token } = await service.createSession(userId)

  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(Buffer.from(token, "base64url").length, 32)
})

test("createSession: only the SHA-256 hex of the token is stored, never the token", async () => {
  const { service, saved } = makeService()
  const { token } = await service.createSession(userId)

  assert.equal(saved[0]!.tokenHash, sha256(token))
  assert.match(String(saved[0]!.tokenHash), /^[0-9a-f]{64}$/)
  assert.ok(!Object.values(saved[0]!).includes(token), "raw token must not be saved")
})

test("createSession: returns the token and expiresAt, not the hash", async () => {
  const { service, saved } = makeService()
  const result = await service.createSession(userId)

  assert.deepEqual(Object.keys(result).sort(), ["expiresAt", "token"])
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
  assert.notEqual(first.token, second.token)
  assert.notEqual(saved[0]!.tokenHash, saved[1]!.tokenHash)
})
