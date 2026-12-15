import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import type { Repository } from "typeorm"
import type { CharacterTemplateCreateBody } from "@dnd/shared"
import { CharacterTemplate } from "./character-template.entity.js"
import { seedTemplates } from "./seed-templates.js"
import { INITIAL_CHARACTER_TEMPLATES } from "./initial-templates.js"

const data = {
  maxHp: 10,
  armorClass: 12,
  initiativeModifier: 0,
  money: 0,
  skills: {},
  inventory: [],
}
const fighter: CharacterTemplateCreateBody = { title: "Воин", description: "Боец.", data }
const rogue: CharacterTemplateCreateBody = { title: "Плут", description: "Ловкач.", data }

// Records the query builder chain; `raw` is what Postgres returns for RETURNING.
function createRepository(raw: (values: CharacterTemplateCreateBody[]) => unknown) {
  const calls: { method: string; args: unknown[] }[] = []
  let values: CharacterTemplateCreateBody[] = []
  const builder = {
    insert: (...args: unknown[]) => (calls.push({ method: "insert", args }), builder),
    into: (...args: unknown[]) => (calls.push({ method: "into", args }), builder),
    values: (v: CharacterTemplateCreateBody[]) => {
      calls.push({ method: "values", args: [v] })
      values = v
      return builder
    },
    orIgnore: (...args: unknown[]) => (calls.push({ method: "orIgnore", args }), builder),
    returning: (...args: unknown[]) => (calls.push({ method: "returning", args }), builder),
    execute: async () => {
      calls.push({ method: "execute", args: [] })
      return { raw: raw(values), identifiers: [], generatedMaps: [] }
    },
  }
  const repository = {
    createQueryBuilder: () => builder,
  } as unknown as Repository<CharacterTemplate>
  return { repository, calls }
}

const returnAll = (values: CharacterTemplateCreateBody[]) => values.map((v) => ({ title: v.title }))

test("seedTemplates: one INSERT ... ON CONFLICT DO NOTHING RETURNING title for all templates", async () => {
  const { repository, calls } = createRepository(returnAll)

  const result = await seedTemplates(repository, [fighter, rogue])

  assert.deepEqual(
    calls.map((c) => c.method),
    ["insert", "into", "values", "orIgnore", "returning", "execute"],
  )
  assert.deepEqual(calls[1]!.args, [CharacterTemplate])
  assert.deepEqual(calls[2]!.args, [[fighter, rogue]])
  assert.deepEqual(calls[4]!.args, [["title"]])
  assert.deepEqual(result, { isOk: true, inserted: ["Воин", "Плут"], skipped: [] })
})

test("seedTemplates: rows the database skipped (title taken) are reported as skipped, case-insensitively", async () => {
  // The database has "ВОИН" already: citext conflict, the row is not returned.
  const { repository } = createRepository(() => [{ title: "Плут" }])

  const result = await seedTemplates(repository, [fighter, rogue])

  assert.deepEqual(result, { isOk: true, inserted: ["Плут"], skipped: ["Воин"] })
})

test("seedTemplates: second run -> nothing inserted, everything skipped, no error", async () => {
  const { repository } = createRepository(() => [])

  const result = await seedTemplates(repository, [fighter, rogue])

  assert.deepEqual(result, { isOk: true, inserted: [], skipped: ["Воин", "Плут"] })
})

test("seedTemplates: data is checked by the POST schema before the database; trims; strips extra fields", async () => {
  const { repository, calls } = createRepository(returnAll)

  await seedTemplates(repository, [{ ...fighter, title: "  Воин ", id: "x" }])

  assert.deepEqual(calls[2]!.args, [[fighter]])
})

test("seedTemplates: invalid data -> error naming the problem, the database is not touched", async () => {
  const { repository, calls } = createRepository(returnAll)

  const result = await seedTemplates(repository, [fighter, { ...rogue, title: "   " }])

  assert.equal(result.isOk, false)
  assert.ok(!result.isOk && /title/.test(result.errorText), JSON.stringify(result))
  assert.deepEqual(calls, [])
})

test("seedTemplates: empty list -> nothing to do, no query (an empty INSERT would fail)", async () => {
  const { repository, calls } = createRepository(returnAll)

  assert.deepEqual(await seedTemplates(repository, []), { isOk: true, inserted: [], skipped: [] })
  assert.deepEqual(calls, [])
})

test("seedTemplates: an unexpected RETURNING shape is an error, not a silent wrong count", async () => {
  const { repository } = createRepository(() => ({ rowCount: 2 }))

  const result = await seedTemplates(repository, [fighter])

  assert.equal(result.isOk, false)
})

test("seedTemplates: the starter set itself goes through whole", async () => {
  const { repository, calls } = createRepository(returnAll)

  const result = await seedTemplates(repository, INITIAL_CHARACTER_TEMPLATES)

  assert.deepEqual(calls[2]!.args, [INITIAL_CHARACTER_TEMPLATES])
  assert.ok(result.isOk)
  assert.equal(result.inserted.length, INITIAL_CHARACTER_TEMPLATES.length)
})
