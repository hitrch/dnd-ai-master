import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CharacterAppearanceSchema,
  CharacterNameSchema,
  type CharacterTemplateData,
  type GameState,
  GameStateSchema,
  getItemsIdsFromState,
} from "@dnd/shared"
import { addCharacterToState, createInitialState } from "./initialState.js"

test("createInitialState: a valid GameState with a placeholder location and nobody in it", () => {
  const state = createInitialState()

  assert.equal(GameStateSchema.safeParse(state).success, true)
  assert.ok(state.location.name.length > 0)
  assert.deepEqual(state.players, [])
  assert.deepEqual(state.enemies, [])
  assert.deepEqual(state.worldBook, [])
  assert.equal(state.combat, null)
})

test("createInitialState: every call returns a fresh object (rooms do not share state)", () => {
  const first = createInitialState()
  const second = createInitialState()

  assert.notEqual(first, second)
  assert.notEqual(first.players, second.players)
  assert.notEqual(first.location, second.location)
  assert.deepEqual(first, second)
})

const template: CharacterTemplateData = {
  maxHp: 12,
  armorClass: 16,
  initiativeModifier: 1,
  money: 15,
  skills: { athletics: 5, perception: 2 },
  inventory: [
    {
      kind: "weapon",
      name: "Меч",
      attackBonus: 5,
      damage: { diceCount: 1, diceSides: 8, bonus: 3 },
    },
    { kind: "other", name: "Верёвка", description: "Пеньковая, 15 метров" },
  ],
}

function add(state: GameState, userId: string): GameState {
  const result = addCharacterToState(state, template, {
    userId,
    name: "Арвен",
    appearance: "Высокая, в плаще",
  })
  assert.ok(result)
  return result
}

test("addCharacterToState: the character gets player data, template numbers and fresh counters", () => {
  const state = add(createInitialState(), "user-1")

  assert.deepEqual(state.players, [
    {
      id: "user-1",
      name: "Арвен",
      appearance: "Высокая, в плаще",
      hp: 12,
      maxHp: 12,
      armorClass: 16,
      initiativeModifier: 1,
      money: 15,
      skills: { athletics: 5, perception: 2 },
      inventory: [
        { ...template.inventory[0], id: "item-1" },
        { ...template.inventory[1], id: "item-2" },
      ],
      saveRollFails: 0,
      saveRollSuccesses: 0,
      isStabilizedAfterSave: false,
    },
  ])
  assert.equal(GameStateSchema.safeParse(state).success, true)
})

test("addCharacterToState: only the players change, existing ones stay first", () => {
  const before = add(createInitialState(), "user-1")
  const after = add(before, "user-2")

  assert.deepEqual(after, { ...before, players: [before.players[0], after.players[1]] })
  assert.equal(after.players[1]?.id, "user-2")
})

test("addCharacterToState: item ids are unique among items of players and enemies", () => {
  const initial = createInitialState()
  const withEnemy: GameState = {
    ...initial,
    enemies: [
      {
        id: "enemy-1",
        name: "Гоблин",
        hp: 7,
        maxHp: 7,
        armorClass: 15,
        initiativeModifier: 2,
        money: 0,
        skills: {},
        inventory: [{ kind: "other", name: "Ключ", description: "Ржавый", id: "item-2" }],
      },
    ],
  }
  const state = add(add(withEnemy, "user-1"), "user-2")

  const ids = getItemsIdsFromState(state)
  assert.equal(ids.length, 5)
  assert.equal(new Set(ids).size, 5)
  assert.equal(GameStateSchema.safeParse(state).success, true)
})

test("addCharacterToState: a second character with the same id is refused", () => {
  const state = add(add(createInitialState(), "user-1"), "user-2")

  assert.equal(
    addCharacterToState(state, template, {
      userId: "user-1",
      name: "Борис",
      appearance: "Низкий",
    }),
    null,
  )
  assert.equal(
    addCharacterToState(state, template, {
      userId: "user-2",
      name: "Борис",
      appearance: "Низкий",
    }),
    null,
  )
})

test("addCharacterToState: does not mutate the state or the template", () => {
  const state = add(createInitialState(), "user-1")
  const stateCopy = structuredClone(state)
  const templateCopy = structuredClone(template)

  add(state, "user-2")

  assert.deepEqual(state, stateCopy)
  assert.deepEqual(template, templateCopy)
})

test("CharacterNameSchema: trimmed, 1 to 50 characters", () => {
  assert.equal(CharacterNameSchema.parse("  Арвен "), "Арвен")
  assert.equal(CharacterNameSchema.safeParse("а".repeat(50)).success, true)
  assert.equal(CharacterNameSchema.safeParse("а".repeat(51)).success, false)
  assert.equal(CharacterNameSchema.safeParse("   ").success, false)
})

test("CharacterAppearanceSchema: trimmed, may be empty, up to 300 characters", () => {
  assert.equal(CharacterAppearanceSchema.parse("  В плаще "), "В плаще")
  assert.equal(CharacterAppearanceSchema.parse(""), "")
  assert.equal(CharacterAppearanceSchema.safeParse("а".repeat(300)).success, true)
  assert.equal(CharacterAppearanceSchema.safeParse("а".repeat(301)).success, false)
})
