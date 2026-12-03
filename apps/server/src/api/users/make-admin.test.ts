import { test } from "node:test"
import assert from "node:assert/strict"
import type { Repository } from "typeorm"
import type { User } from "./user.entity.js"
import { makeAdmin } from "./make-admin.js"

const id = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"

function fakeRepository(stored: Partial<User> | null) {
  const lookups: unknown[] = []
  const updates: unknown[][] = []
  const repository = {
    findOneBy: async (where: unknown) => {
      lookups.push(where)
      return stored
    },
    update: async (...args: unknown[]) => {
      updates.push(args)
      return { affected: 1 }
    },
  } as unknown as Repository<User>
  return { repository, lookups, updates }
}

test("makeAdmin: finds the user by email and sets role admin by id", async () => {
  const { repository, lookups, updates } = fakeRepository({ id, email: "vasya@mail.ru" })

  assert.deepEqual(await makeAdmin(repository, "vasya@mail.ru"), { isOk: true, userId: id })
  assert.deepEqual(lookups, [{ email: "vasya@mail.ru" }])
  assert.deepEqual(updates, [[{ id }, { role: "admin" }]])
})

test("makeAdmin: unknown email is an error and changes nothing", async () => {
  const { repository, updates } = fakeRepository(null)
  const result = await makeAdmin(repository, "nobody@mail.ru")

  assert.equal(result.isOk, false)
  assert.ok(!result.isOk && /nobody@mail\.ru/.test(result.errorText))
  assert.deepEqual(updates, [])
})

test("makeAdmin: missing or invalid email is rejected before touching the database", async () => {
  for (const email of [undefined, "", "not-an-email", "--"]) {
    const { repository, lookups, updates } = fakeRepository({ id })

    assert.equal((await makeAdmin(repository, email)).isOk, false)
    assert.deepEqual(lookups, [])
    assert.deepEqual(updates, [])
  }
})
