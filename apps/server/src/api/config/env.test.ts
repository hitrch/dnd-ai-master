import { test } from "node:test"
import assert from "node:assert/strict"
import { type Env, ModelProviderOptionsSchema, validate } from "./env.js"

const validRaw = {
  PORT: "3001",
  POSTGRES_HOST: "127.0.0.1",
  POSTGRES_PORT: "5432",
  POSTGRES_USER: "dnd",
  POSTGRES_PASSWORD: "secret",
  POSTGRES_DB: "dnd",
  JWT_SECRET_KEY: "jwt-secret",
  JWT_EXPIRES_IN_SECONDS: "600",
  REFRESH_TOKEN_EXPIRES_IN_DAYS: "7",
  MODEL_PROVIDER: "groq",
  GROQ_API_KEY: "groq-key",
  GROQ_MODEL: "groq-model",
}

function without(key: keyof typeof validRaw): Record<string, string> {
  const copy: Record<string, string> = { ...validRaw }
  delete copy[key]
  return copy
}

function validationMessage(raw: unknown): string {
  try {
    validate(raw)
  } catch (error) {
    assert.ok(error instanceof Error, "expected an Error")
    return error.message
  }
  assert.fail("expected validate to throw")
}

test("valid env: strings are parsed, ports become numbers", () => {
  const env = validate(validRaw)

  assert.deepEqual(env, {
    PORT: 3001,
    POSTGRES_HOST: "127.0.0.1",
    POSTGRES_PORT: 5432,
    POSTGRES_USER: "dnd",
    POSTGRES_PASSWORD: "secret",
    POSTGRES_DB: "dnd",
    JWT_SECRET_KEY: "jwt-secret",
    JWT_EXPIRES_IN_SECONDS: 600,
    REFRESH_TOKEN_EXPIRES_IN_DAYS: 7,
    MODEL_PROVIDER: "groq",
    GROQ_API_KEY: "groq-key",
    GROQ_MODEL: "groq-model",
  })
})

test("valid env: unrelated variables are dropped", () => {
  const env = validate({ ...validRaw, PATH: "C:\\Windows" })

  assert.equal("PATH" in env, false)
})

test("valid env: PORT defaults to 3000 when missing", () => {
  assert.equal(validate(without("PORT")).PORT, 3000)
})

test("valid env: JWT_EXPIRES_IN_SECONDS defaults to 15 minutes when missing", () => {
  assert.equal(validate(without("JWT_EXPIRES_IN_SECONDS")).JWT_EXPIRES_IN_SECONDS, 900)
})

test("invalid env: JWT_EXPIRES_IN_SECONDS must be a positive integer", () => {
  for (const value of ["0", "-5", "1.5", "15m", "60 * 15", ""]) {
    const message = validationMessage({ ...validRaw, JWT_EXPIRES_IN_SECONDS: value })
    assert.ok(message.includes("JWT_EXPIRES_IN_SECONDS"), `expected error for "${value}"`)
  }
})

test("valid env: REFRESH_TOKEN_EXPIRES_IN_DAYS defaults to 30 when missing", () => {
  assert.equal(validate(without("REFRESH_TOKEN_EXPIRES_IN_DAYS")).REFRESH_TOKEN_EXPIRES_IN_DAYS, 30)
})

test("valid env: REFRESH_TOKEN_EXPIRES_IN_DAYS accepts 1", () => {
  assert.equal(
    validate({ ...validRaw, REFRESH_TOKEN_EXPIRES_IN_DAYS: "1" }).REFRESH_TOKEN_EXPIRES_IN_DAYS,
    1,
  )
})

test("invalid env: REFRESH_TOKEN_EXPIRES_IN_DAYS must be a positive integer, empty is not the default", () => {
  for (const value of ["0", "-1", "1.5", "30d", "abc", ""]) {
    const message = validationMessage({ ...validRaw, REFRESH_TOKEN_EXPIRES_IN_DAYS: value })
    assert.ok(message.includes("REFRESH_TOKEN_EXPIRES_IN_DAYS"), `expected error for "${value}"`)
  }
})

test("valid env: the input object is not mutated", () => {
  const raw = { ...validRaw }

  validate(raw)

  assert.deepEqual(raw, validRaw)
})

test("valid env: port bounds 1 and 65535 are accepted", () => {
  for (const value of ["1", "65535"]) {
    const env = validate({ ...validRaw, PORT: value, POSTGRES_PORT: value })
    assert.equal(env.PORT, Number(value))
    assert.equal(env.POSTGRES_PORT, Number(value))
  }
})

test("invalid env: every required variable is reported by name when missing", () => {
  const required = [
    "POSTGRES_HOST",
    "POSTGRES_PORT",
    "POSTGRES_USER",
    "POSTGRES_PASSWORD",
    "POSTGRES_DB",
    "JWT_SECRET_KEY",
  ] as const

  for (const key of required) {
    const message = validationMessage(without(key))
    assert.match(message, /Invalid environment variables/)
    assert.ok(message.includes(key), `expected ${key} in: ${message}`)
  }
})

test("invalid env: empty strings are rejected", () => {
  const keys = [
    "POSTGRES_HOST",
    "POSTGRES_USER",
    "POSTGRES_PASSWORD",
    "POSTGRES_DB",
    "POSTGRES_PORT",
    "JWT_SECRET_KEY",
  ] as const

  for (const key of keys) {
    const message = validationMessage({ ...validRaw, [key]: "" })
    assert.ok(message.includes(key), `expected ${key} in: ${message}`)
  }
})

test("invalid env: an empty PORT is rejected, not replaced by the default", () => {
  assert.ok(validationMessage({ ...validRaw, PORT: "" }).includes("PORT"))
})

test("invalid env: ports that are not integers in 1..65535 are rejected", () => {
  for (const value of ["0", "-1", "65536", "12.5", "abc", " "]) {
    for (const key of ["PORT", "POSTGRES_PORT"] as const) {
      const message = validationMessage({ ...validRaw, [key]: value })
      assert.ok(message.includes(key), `expected ${key} for "${value}" in: ${message}`)
    }
  }
})

test("invalid env: all problems are reported at once", () => {
  const message = validationMessage({ PORT: "abc" })

  for (const key of ["PORT", "POSTGRES_HOST", "POSTGRES_PASSWORD"]) {
    assert.ok(message.includes(key), `expected ${key} in: ${message}`)
  }
})

test("invalid env: a non-object input is rejected", () => {
  for (const raw of [undefined, null, "PORT=3000", 42]) {
    assert.match(validationMessage(raw), /Invalid environment variables/)
  }
})

test("types: ports are numbers in Env", () => {
  const env: Env = validate(validRaw)
  const port: number = env.PORT
  const dbPort: number = env.POSTGRES_PORT
  // @ts-expect-error -- ports are not strings after validation
  const asString: string = env.POSTGRES_PORT

  assert.equal(typeof port, "number")
  assert.equal(typeof dbPort, "number")
  assert.equal(typeof asString, "number")
})

const { MODEL_PROVIDER: _p, GROQ_API_KEY: _k, GROQ_MODEL: _m, ...rawWithoutModel } = validRaw
const geminiRaw = {
  MODEL_PROVIDER: "gemini",
  GEMINI_API_KEY: "gemini-key",
  GEMINI_MODEL: "gemini-model",
}

test("model env: gemini is accepted without groq settings", () => {
  const env = validate({ ...rawWithoutModel, ...geminiRaw })

  assert.equal(env.MODEL_PROVIDER, "gemini")
  assert.equal("GROQ_API_KEY" in env, false)
})

test("model env: empty settings of the other provider do not matter and are dropped", () => {
  const env = validate({ ...validRaw, GEMINI_API_KEY: "", GEMINI_MODEL: "" })

  assert.equal(env.MODEL_PROVIDER, "groq")
  assert.equal("GEMINI_API_KEY" in env, false)
})

test("model env: key and model of the chosen provider are required and not empty", () => {
  for (const key of ["GROQ_API_KEY", "GROQ_MODEL"] as const) {
    assert.ok(validationMessage(without(key)).includes(key))
    assert.ok(validationMessage({ ...validRaw, [key]: "" }).includes(key))
  }
  for (const key of ["GEMINI_API_KEY", "GEMINI_MODEL"] as const) {
    const raw = { ...validRaw, ...geminiRaw, [key]: "" }
    assert.ok(validationMessage(raw).includes(key))
  }
})

test("model env: MODEL_PROVIDER is required and must be a known provider", () => {
  assert.ok(validationMessage(without("MODEL_PROVIDER")).includes("MODEL_PROVIDER"))
  for (const value of ["grok", "GROQ", ""]) {
    const message = validationMessage({ ...validRaw, MODEL_PROVIDER: value })
    assert.ok(message.includes("MODEL_PROVIDER"), `expected error for "${value}"`)
  }
})

test("model env: the model schema works alone, without database and JWT settings", () => {
  assert.deepEqual(ModelProviderOptionsSchema.parse({ ...geminiRaw, PATH: "x" }), geminiRaw)
})
