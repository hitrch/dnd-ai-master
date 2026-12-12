import { test } from "node:test"
import assert from "node:assert/strict"
import { getMetadataArgsStorage } from "typeorm"
import {
  CharacterTemplateDataSchema,
  CharacterTemplateDescriptionSchema,
  CharacterTemplateTitleSchema,
  MAX_TEMPLATE_ITEMS,
  type CharacterTemplateData,
} from "@dnd/shared"
import { createDataSourceOptions } from "../database/data-source-options.js"
import { CharacterTemplate } from "./character-template.entity.js"

const warrior: CharacterTemplateData = {
  maxHp: 12,
  armorClass: 16,
  initiativeModifier: 1,
  money: 10,
  skills: { athletics: 5, intimidation: 2 },
  inventory: [
    {
      name: "Длинный меч",
      kind: "weapon",
      attackBonus: 5,
      damage: { diceCount: 1, diceSides: 8, bonus: 3 },
    },
    {
      name: "Зелье лечения",
      kind: "healing_potion",
      healing: { diceCount: 2, diceSides: 4, bonus: 2 },
    },
    { name: "Верёвка", kind: "other", description: "Пеньковая, 15 метров" },
  ],
}

// --- CharacterTemplateDataSchema ---

test("CharacterTemplateDataSchema: a complete warrior passes unchanged", () => {
  assert.deepEqual(CharacterTemplateDataSchema.parse(warrior), warrior)
})

test("CharacterTemplateDataSchema: skills are any subset of the known ones, even none", () => {
  assert.equal(CharacterTemplateDataSchema.safeParse({ ...warrior, skills: {} }).success, true)
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { stealth: 3 } }).success,
    true,
  )
})

test("CharacterTemplateDataSchema: an unknown skill (typo) is rejected", () => {
  const result = CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { stelth: 3 } })
  assert.equal(result.success, false)
})

test("CharacterTemplateDataSchema: skill values keep the character's limits", () => {
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { athletics: 16 } }).success,
    false,
  )
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { athletics: 1.5 } }).success,
    false,
  )
})

test("CharacterTemplateDataSchema: number limits come from CharacterSchema", () => {
  const invalid: Partial<Record<keyof CharacterTemplateData, unknown>>[] = [
    { maxHp: 0 },
    { maxHp: 201 },
    { armorClass: 26 },
    { initiativeModifier: -6 },
    { money: -1 },
    { money: 1.5 },
  ]
  for (const patch of invalid) {
    assert.equal(
      CharacterTemplateDataSchema.safeParse({ ...warrior, ...patch }).success,
      false,
      JSON.stringify(patch),
    )
  }
})

test("CharacterTemplateDataSchema: items carry no id; an id given by the client is stripped", () => {
  const parsed = CharacterTemplateDataSchema.parse({
    ...warrior,
    inventory: [{ id: "i1", name: "Верёвка", kind: "other", description: "Пеньковая" }],
  })
  assert.deepEqual(parsed.inventory, [{ name: "Верёвка", kind: "other", description: "Пеньковая" }])
})

test("CharacterTemplateDataSchema: items are checked by kind", () => {
  const badWeapon = { name: "Меч", kind: "weapon", attackBonus: 5 }
  const unknownKind = { name: "Кольцо", kind: "ring" }
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: [badWeapon] }).success,
    false,
  )
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: [unknownKind] }).success,
    false,
  )
})

test(`CharacterTemplateDataSchema: at most ${MAX_TEMPLATE_ITEMS} items, an empty inventory is fine`, () => {
  const rope = { name: "Верёвка", kind: "other", description: "Пеньковая" }
  const items = (count: number) => Array.from({ length: count }, () => rope)

  assert.equal(CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: [] }).success, true)
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: items(MAX_TEMPLATE_ITEMS) })
      .success,
    true,
  )
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: items(MAX_TEMPLATE_ITEMS + 1) })
      .success,
    false,
  )
})

test("CharacterTemplateDataSchema: id, name, hp and death save counters are not template data", () => {
  const parsed = CharacterTemplateDataSchema.parse({
    ...warrior,
    id: "u1",
    name: "Арвен",
    hp: 3,
    saveRollFails: 2,
    saveRollSuccesses: 1,
    isStabilizedAfterSave: true,
  })
  assert.deepEqual(Object.keys(parsed).sort(), [
    "armorClass",
    "initiativeModifier",
    "inventory",
    "maxHp",
    "money",
    "skills",
  ])
})

test("CharacterTemplateDataSchema: every field is required", () => {
  for (const key of Object.keys(warrior)) {
    const copy: Record<string, unknown> = { ...warrior }
    delete copy[key]
    assert.equal(CharacterTemplateDataSchema.safeParse(copy).success, false, key)
  }
})

// --- title and description ---

test("CharacterTemplateTitleSchema: trimmed, then 1..50", () => {
  assert.equal(CharacterTemplateTitleSchema.parse("  Воин-человек  "), "Воин-человек")
  assert.equal(CharacterTemplateTitleSchema.safeParse("   ").success, false)
  assert.equal(CharacterTemplateTitleSchema.safeParse("x".repeat(50)).success, true)
  assert.equal(CharacterTemplateTitleSchema.safeParse("x".repeat(51)).success, false)
})

test("CharacterTemplateDescriptionSchema: trimmed, then 1..500", () => {
  assert.equal(CharacterTemplateDescriptionSchema.parse(" Крепкий боец. "), "Крепкий боец.")
  assert.equal(CharacterTemplateDescriptionSchema.safeParse("").success, false)
  assert.equal(CharacterTemplateDescriptionSchema.safeParse("x".repeat(500)).success, true)
  assert.equal(CharacterTemplateDescriptionSchema.safeParse("x".repeat(501)).success, false)
})

// --- entity ---

function column(property: string) {
  return getMetadataArgsStorage().columns.find(
    (c) => c.target === CharacterTemplate && c.propertyName === property,
  )
}

test("CharacterTemplate: registered for migrations and the app", () => {
  const options = createDataSourceOptions({
    POSTGRES_HOST: "h",
    POSTGRES_PORT: 1,
    POSTGRES_USER: "u",
    POSTGRES_PASSWORD: "p",
    POSTGRES_DB: "d",
  })
  assert.ok((options.entities as unknown[]).includes(CharacterTemplate))
  const table = getMetadataArgsStorage().tables.find((t) => t.target === CharacterTemplate)
  assert.equal(table?.name, "character_templates")
})

test("CharacterTemplate: column lengths match the shared schemas; title is unique; data is jsonb", () => {
  assert.equal(column("title")?.options.length, 50)
  assert.equal(column("title")?.options.unique, true)
  assert.equal(column("description")?.options.length, 500)
  assert.equal(column("data")?.options.type, "jsonb")
  assert.equal(CharacterTemplateTitleSchema.maxLength, 50)
  assert.equal(CharacterTemplateDescriptionSchema.maxLength, 500)
})
