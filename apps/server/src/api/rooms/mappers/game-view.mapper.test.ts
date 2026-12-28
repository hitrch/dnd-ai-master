import { test } from "node:test"
import assert from "node:assert/strict"
import { type Enemy, type GameState, GameStateSchema, GameStateViewSchema } from "@dnd/shared"
import { translateEnemyHpToState } from "../../../engine/engine.js"
import { mapGameView } from "./game-view.mapper.js"

function createEnemy(id: string, hp: number): Enemy {
  return {
    id,
    name: `Goblin ${id}`,
    hp,
    maxHp: 20,
    money: 7,
    armorClass: 13,
    inventory: [{ id: `item-${id}`, name: "Secret map", kind: "other", description: "Hidden" }],
    initiativeModifier: 2,
    skills: { stealth: 6 },
  }
}

function createState(): GameState {
  return GameStateSchema.parse({
    location: { name: "Cave", description: "Dark and wet" },
    worldBook: [{ id: "note-1", text: "The innkeeper is a spy" }],
    players: [
      {
        id: "player-1",
        name: "Thorin",
        appearance: "Grey beard",
        hp: 9,
        maxHp: 12,
        money: 15,
        armorClass: 16,
        inventory: [
          {
            id: "sword-1",
            name: "Sword",
            kind: "weapon",
            attackBonus: 5,
            damage: { diceCount: 1, diceSides: 8, bonus: 3 },
          },
        ],
        initiativeModifier: 1,
        skills: { athletics: 5 },
        saveRollFails: 0,
        saveRollSuccesses: 0,
        isStabilizedAfterSave: false,
      },
    ],
    enemies: [createEnemy("a", 20), createEnemy("b", 0)],
    combat: { order: ["player-1", "a", "b"], round: 2, activeCreatureId: "player-1" },
  })
}

const healthCases = [
  { hp: 100, expected: "healthy" },
  { hp: 97, expected: "healthy" },
  { hp: 76, expected: "healthy" },
  { hp: 75, expected: "wounded" },
  { hp: 26, expected: "wounded" },
  { hp: 25, expected: "critical" },
  { hp: 1, expected: "critical" },
  { hp: 0, expected: "defeated" },
] as const

for (const { hp, expected } of healthCases) {
  test(`translateEnemyHpToState: ${hp} of 100 HP is ${expected}`, () => {
    assert.equal(translateEnemyHpToState(hp, 100), expected)
  })
}

test("translateEnemyHpToState: uses the share of HP, not the absolute number", () => {
  assert.equal(translateEnemyHpToState(4, 4), "healthy")
  assert.equal(translateEnemyHpToState(3, 4), "wounded")
  assert.equal(translateEnemyHpToState(1, 4), "critical")
  assert.equal(translateEnemyHpToState(40, 200), "critical")
})

test("mapGameView: an enemy has only id, name and health; a defeated one stays in the list", () => {
  assert.deepEqual(mapGameView(createState()).enemies, [
    { id: "a", name: "Goblin a", health: "healthy" },
    { id: "b", name: "Goblin b", health: "defeated" },
  ])
})

test("mapGameView: location, whole characters and combat are passed as is", () => {
  const state = createState()
  const view = mapGameView(state)

  assert.deepEqual(view.location, state.location)
  assert.deepEqual(view.players, state.players)
  assert.deepEqual(view.combat, state.combat)
})

test("mapGameView: the world book is not exposed", () => {
  const view = mapGameView(createState())

  assert.deepEqual(Object.keys(view).sort(), ["combat", "enemies", "location", "players"])
})

test("mapGameView: combat is null outside of combat", () => {
  assert.equal(mapGameView({ ...createState(), combat: null }).combat, null)
})

test("mapGameView: the view matches GameStateViewSchema without extra fields", () => {
  const view = mapGameView(createState())

  // parse drops unknown keys, so equality means that there are none
  assert.deepEqual(GameStateViewSchema.parse(view), view)
})

test("mapGameView: the source state is not changed", () => {
  const state = createState()
  mapGameView(state)

  assert.deepEqual(state, createState())
})
