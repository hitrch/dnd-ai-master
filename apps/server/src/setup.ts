import { GameStateSchema } from "@dnd/shared"
import type { GameState } from "@dnd/shared"
import { GeminiProvider } from "./model/gemini/geminiProvider.js"
import { GroqProvider } from "./model/groq/groqProvider.js"
import { RetryingModelProvider } from "./model/retryingModelProvider.js"
import { ModelError } from "./model/modelError.js"
import type { ModelProvider } from "./model/types.js"
import type { ModelProviderOptions } from "./api/config/env.js"

// Shared wiring for the entry points (index.ts sandbox, console client): which model to use and a starting game

// Gemini itself answers 504 after ~19 s, so a longer client timeout buys nothing.
// Worst case per model call: 3 attempts x 15 s + 1 s + 2 s of pauses ~ 48 s
const timeoutMs = 15_000
// The tokens-per-minute window refills within a minute; a longer wait means another limit (e.g. daily), so fail instead
const retryOptions = { maxAttempts: 3, baseDelayMs: 1000, maxRetryAfterMs: 60_000 }
// Model rounds per player action for Master. The first action of a fight took up to 10 rounds live
// (gpt-oss sends one tool call per response: start_combat, attacks, end_turn for every creature)
export const maxRounds = 12

// MODEL_PROVIDER picks the model behind Master: "groq" or "gemini"
function createProvider(providerOptions: ModelProviderOptions): ModelProvider {
  switch (providerOptions.MODEL_PROVIDER) {
    case "groq":
      return new GroqProvider(providerOptions.GROQ_API_KEY, providerOptions.GROQ_MODEL, timeoutMs)
    case "gemini":
      return new GeminiProvider(
        providerOptions.GEMINI_API_KEY,
        providerOptions.GEMINI_MODEL,
        timeoutMs,
      )
  }
}

// Wraps a provider to print what the model really returns (or why it failed), so tool calls and retries are visible
function withLogging(provider: ModelProvider): ModelProvider {
  return {
    async generate(messages, tools, systemInstruction) {
      try {
        const response = await provider.generate(messages, tools, systemInstruction)
        console.log("[model]", JSON.stringify(response))
        return response
      } catch (error) {
        const retryable = error instanceof ModelError ? error.isRetryable : false
        console.log(
          "[model error]",
          `retryable=${retryable}`,
          error instanceof Error ? error.message : error,
        )
        throw error
      }
    },
  }
}

// The model for Master: provider from the environment with retries.
// With logging, every attempt is printed: logging sits inside the retries, not around them
export function createModel(
  providerOptions: ModelProviderOptions,
  options: { logging: boolean },
): ModelProvider {
  const provider = createProvider(providerOptions)
  return new RetryingModelProvider(options.logging ? withLogging(provider) : provider, retryOptions)
}

// A small starting scene for manual checks and trial games
export function createSampleState(): GameState {
  return GameStateSchema.parse({
    location: {
      name: "Подножие башни",
      description:
        "Старая каменная башня на холме. Дубовая дверь у входа приоткрыта, вокруг мокрая трава и следы сапог.",
    },
    worldBook: [],
    players: [
      {
        id: "p1",
        name: "Арвен",
        appearance: "Невысокая, тёмные волосы, серый дорожный плащ",
        hp: 12,
        maxHp: 12,
        armorClass: 14,
        money: 12,
        inventory: [
          {
            kind: "weapon",
            id: "dagger",
            name: "Кинжал",
            attackBonus: 5,
            damage: { diceCount: 1, diceSides: 4, bonus: 3 },
          },
          {
            kind: "healing_potion",
            id: "potion",
            name: "Зелье лечения",
            healing: { diceCount: 2, diceSides: 4, bonus: 2 },
          },
        ],
        skills: { stealth: 5, athletics: 1, persuasion: 2, perception: 3 },
        initiativeModifier: 3,
        saveRollFails: 0,
        saveRollSuccesses: 0,
        isStabilizedAfterSave: false,
      },
    ],
    enemies: [
      {
        id: "e1",
        name: "Гоблин-часовой",
        hp: 7,
        maxHp: 7,
        armorClass: 15,
        money: 3,
        inventory: [
          {
            kind: "weapon",
            id: "scimitar",
            name: "Скимитар",
            attackBonus: 4,
            damage: { diceCount: 1, diceSides: 6, bonus: 2 },
          },
          {
            kind: "other",
            id: "tower-key",
            name: "Ржавый ключ",
            description: "Тяжёлый ключ на шнурке, похоже, от двери башни",
          },
        ],
        skills: { stealth: 6 },
        initiativeModifier: 2,
      },
    ],
    combat: null,
  })
}
