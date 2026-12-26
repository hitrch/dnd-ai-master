import { GameStateService } from "./storage/gameStateService.js"
import { Master } from "./master/master.js"
import { createModel, createSampleState, maxRounds } from "./setup.js"
import { ModelProviderOptionsSchema } from "./api/config/env.js"

// Manual check: one real model request through Master, the model should call roll_check
// with the character id taken from the game state in the system instruction

const store = new GameStateService()
const roomId = await store.createRoom(createSampleState())
const model = createModel(ModelProviderOptionsSchema.parse(process.env), { logging: true })
const master = new Master(store, roomId, model, Math.random, maxRounds)

const answer = await master.handleMessage(
  "Крадусь мимо гоблина-часового к двери башни.",
  "p1", // the only character of the sample state
  () => undefined, // a single player may always write
)
console.log("[answer]", answer)
console.dir((await store.getRoomById(roomId))?.gameState, { depth: null })
