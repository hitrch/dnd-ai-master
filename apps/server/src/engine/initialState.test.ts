import { test } from "node:test"
import assert from "node:assert/strict"
import { GameStateSchema } from "@dnd/shared"
import { createInitialState } from "./initialState.js"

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
