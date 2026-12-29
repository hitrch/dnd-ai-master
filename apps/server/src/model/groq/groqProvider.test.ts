import { test } from "node:test"
import assert from "node:assert/strict"
import { APIConnectionError, APIConnectionTimeoutError, APIError } from "groq-sdk"
import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionToolMessageParam,
} from "groq-sdk/resources/chat"
import type { GameRecord } from "@dnd/shared"
import {
  GroqProvider,
  translateCompletionToModelResponse,
  translateStoryMessagesToMessages,
  translateToModelError,
  translateToolDefinitionsToTools,
} from "./groqProvider.js"
import { toolDefinitions } from "../../master/toolDefinitions.js"
import type { StoryMessage, ToolCall } from "../types.js"
import { ModelError } from "../modelError.js"
import type { ToolResult } from "../../types.js"

const instruction = "You are the master."

// Wraps a record as a successful tool result
const ok = (record: GameRecord): ToolResult => ({ ...record, isOk: true })

const checkRecord: GameRecord = {
  tool: "roll_check",
  args: { characterId: "p1", skill: "stealth", dc: 12 },
  event: {
    characterId: "p1",
    characterName: "Арвен",
    skill: "stealth",
    roll: 11,
    modifier: 5,
    total: 16,
    dc: 12,
    success: true,
  },
}

const damageRecord: GameRecord = {
  tool: "apply_damage",
  args: { targetId: "e1", diceCount: 1, diceSides: 4, bonus: 0 },
  event: {
    damage: {
      targetId: "e1",
      targetName: "Гоблин-часовой",
      amount: 3,
      rolls: [3],
      bonus: 0,
      hpBefore: 7,
      hpAfter: 4,
      outcome: "alive",
    },
    combatEnd: null,
  },
}

const secondDamageRecord: GameRecord = {
  tool: "apply_damage",
  args: { targetId: "e2", diceCount: 1, diceSides: 6, bonus: 0 },
  event: {
    damage: {
      targetId: "e2",
      targetName: "Гоблин-лучник",
      amount: 5,
      rolls: [5],
      bonus: 0,
      hpBefore: 5,
      hpAfter: 0,
      outcome: "dead",
    },
    combatEnd: null,
  },
}

const checkCall: ToolCall = { name: "roll_check", args: checkRecord.args }
const damageCall: ToolCall = { name: "apply_damage", args: damageRecord.args }
const secondDamageCall: ToolCall = { name: "apply_damage", args: secondDamageRecord.args }

// Builds a Groq answer with one choice, like the SDK returns it
function completion(
  message: { content: string | null; tool_calls?: ChatCompletionMessageToolCall[] },
  finishReason: ChatCompletion.Choice["finish_reason"] = "stop",
): ChatCompletion {
  return {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 0,
    model: "openai/gpt-oss-120b",
    choices: [
      {
        index: 0,
        finish_reason: finishReason,
        logprobs: null,
        message: { role: "assistant", ...message },
      },
    ],
  }
}

function groqCall(id: string, name: string, args: string): ChatCompletionMessageToolCall {
  return { id, type: "function", function: { name, arguments: args } }
}

function assistantCalls(
  m: ChatCompletionMessageParam | undefined,
): ChatCompletionMessageToolCall[] {
  assert.equal(m?.role, "assistant")
  const calls = m.tool_calls
  assert.ok(calls)
  return calls
}

function toolMessage(m: ChatCompletionMessageParam | undefined): ChatCompletionToolMessageParam {
  assert.equal(m?.role, "tool")
  return m
}

// ---------- translateToolDefinitionsToTools ----------

test("toTools: one function tool per definition, schema goes to parameters", () => {
  const tools = translateToolDefinitionsToTools(toolDefinitions)
  assert.equal(tools.length, toolDefinitions.length)
  tools.forEach((tool, i) => {
    const td = toolDefinitions[i]!
    assert.deepEqual(tool, {
      type: "function",
      function: { name: td.name, description: td.description, parameters: td.argsSchema },
    })
  })
})

test("toTools: no definitions give no tools", () => {
  assert.deepEqual(translateToolDefinitionsToTools([]), [])
})

// ---------- translateToModelError ----------

test("toModelError: a ModelError is returned as is", () => {
  const original = new ModelError("already translated", false)
  assert.equal(translateToModelError(original), original)
})

test("toModelError: 429 and 5xx are retryable, the SDK error is the cause", () => {
  for (const status of [429, 500, 503]) {
    const apiError = APIError.generate(status, undefined, `status ${status}`, new Headers())
    const e = translateToModelError(apiError)
    assert.equal(e.isRetryable, true, `status ${status}`)
    assert.equal(e.cause, apiError)
  }
})

test("toModelError: other statuses are not retryable", () => {
  for (const status of [400, 401, 403, 404]) {
    const e = translateToModelError(
      APIError.generate(status, undefined, `status ${status}`, new Headers()),
    )
    assert.equal(e.isRetryable, false, `status ${status}`)
  }
})

// The body Groq sends when the model's tool call does not match the schema (seen live 2026-11-20)
const toolUseFailedBody = {
  error: {
    message: "Tool call validation failed: parameters for tool spawn_enemies did not match schema",
    type: "invalid_request_error",
    code: "tool_use_failed",
    failed_generation: '{"name": "spawn_enemies", "arguments": {}}',
  },
}

test("toModelError: 400 tool_use_failed is retryable, the model may call the tool right next time", () => {
  const apiError = APIError.generate(400, toolUseFailedBody, undefined, new Headers())
  const e = translateToModelError(apiError)
  assert.equal(e.isRetryable, true)
  assert.equal(e.cause, apiError)
})

test("toModelError: other 400 codes and odd bodies stay not retryable and do not throw", () => {
  const bodies: [string, unknown][] = [
    ["another code", { error: { ...toolUseFailedBody.error, code: "context_length_exceeded" } }],
    ["no code", { error: { message: "bad request" } }],
    ["inner error is a string", { error: "tool_use_failed" }],
    ["code at the top level", { code: "tool_use_failed" }],
    ["body is a string", "tool_use_failed"],
    ["inner error is null", { error: null }],
    ["no body", undefined],
  ]
  for (const [name, body] of bodies) {
    const apiError = APIError.generate(400, body as object | undefined, undefined, new Headers())
    assert.equal(translateToModelError(apiError).isRetryable, false, name)
  }
})

test("toModelError: tool_use_failed with another status is judged by the status", () => {
  for (const status of [401, 404, 422]) {
    const apiError = APIError.generate(status, toolUseFailedBody, undefined, new Headers())
    assert.equal(translateToModelError(apiError).isRetryable, false, `status ${status}`)
  }
})

test("toModelError: a timeout is retryable", () => {
  const timeout = new APIConnectionTimeoutError()
  const e = translateToModelError(timeout)
  assert.equal(e.isRetryable, true)
  assert.equal(e.cause, timeout)
})

test("toModelError: a connection failure is retryable", () => {
  const e = translateToModelError(new APIConnectionError({ message: "fetch failed" }))
  assert.equal(e.isRetryable, true)
})

test("toModelError: the retry-after header in seconds becomes retryAfterMs", () => {
  const cases: [string, number][] = [
    ["12", 12_000],
    ["1.5", 1500],
    ["0", 0],
  ]
  for (const [header, expected] of cases) {
    const headers = new Headers({ "retry-after": header })
    const e = translateToModelError(APIError.generate(429, undefined, "rate limit", headers))
    assert.equal(e.retryAfterMs, expected, `header ${header}`)
  }
})

test("toModelError: retry-after is honoured on 5xx too", () => {
  const headers = new Headers({ "retry-after": "3" })
  const e = translateToModelError(APIError.generate(503, undefined, "unavailable", headers))
  assert.equal(e.isRetryable, true)
  assert.equal(e.retryAfterMs, 3000)
})

test("toModelError: no retry-after header means no retryAfterMs", () => {
  const e = translateToModelError(APIError.generate(429, undefined, "rate limit", new Headers()))
  assert.equal(e.retryAfterMs, undefined)
})

test("toModelError: an unreadable retry-after header is ignored", () => {
  const headers = new Headers({ "retry-after": "soon" })
  const e = translateToModelError(APIError.generate(429, undefined, "rate limit", headers))
  assert.equal(e.isRetryable, true)
  assert.equal(e.retryAfterMs, undefined)
})

test("toModelError: a connection error has no headers and no retryAfterMs", () => {
  const e = translateToModelError(new APIConnectionError({ message: "fetch failed" }))
  assert.equal(e.retryAfterMs, undefined)
})

test("toModelError: any other error is retryable and keeps its message", () => {
  const e = translateToModelError(new SyntaxError("Unexpected token"))
  assert.ok(e instanceof ModelError)
  assert.equal(e.isRetryable, true)
  assert.match(e.message, /Unexpected token/)
})

test("toModelError: a thrown non-Error value becomes a ModelError with its text", () => {
  const e = translateToModelError("boom")
  assert.ok(e instanceof ModelError)
  assert.match(e.message, /boom/)
})

// ---------- translateCompletionToModelResponse ----------

test("toModelResponse: text becomes model_text", () => {
  const r = translateCompletionToModelResponse(completion({ content: "Дверь скрипит." }))
  assert.deepEqual(r, { messageType: "model_text", text: "Дверь скрипит." })
})

test("toModelResponse: tool calls become tool_calls with parsed args", () => {
  const r = translateCompletionToModelResponse(
    completion(
      {
        content: null,
        tool_calls: [
          groqCall("a", "roll_check", JSON.stringify(checkRecord.args)),
          groqCall("b", "apply_damage", JSON.stringify(damageRecord.args)),
        ],
      },
      "tool_calls",
    ),
  )
  assert.equal(r.messageType, "tool_calls")
  assert.ok(r.messageType === "tool_calls")
  assert.deepEqual(
    r.calls.map((c) => ({ name: c.name, args: c.args })),
    [
      { name: "roll_check", args: checkRecord.args },
      { name: "apply_damage", args: damageRecord.args },
    ],
  )
})

test("toModelResponse: text together with tool calls gives tool_calls", () => {
  const r = translateCompletionToModelResponse(
    completion(
      { content: "Сейчас проверим.", tool_calls: [groqCall("a", "roll_check", "{}")] },
      "tool_calls",
    ),
  )
  assert.equal(r.messageType, "tool_calls")
})

test("toModelResponse: empty tool_calls with text gives model_text", () => {
  const r = translateCompletionToModelResponse(completion({ content: "Тишина.", tool_calls: [] }))
  assert.deepEqual(r, { messageType: "model_text", text: "Тишина." })
})

test("toModelResponse: no choices throws", () => {
  const empty = { ...completion({ content: "x" }), choices: [] }
  assert.throws(() => translateCompletionToModelResponse(empty))
})

test("toModelResponse: no text and no calls throws with the finish reason", () => {
  assert.throws(
    () => translateCompletionToModelResponse(completion({ content: null }, "length")),
    /length/,
  )
  assert.throws(
    () => translateCompletionToModelResponse(completion({ content: "" }, "length")),
    /length/,
  )
})

test("toModelResponse: broken JSON in arguments throws", () => {
  assert.throws(() =>
    translateCompletionToModelResponse(
      completion({ content: null, tool_calls: [groqCall("a", "roll_check", "{oops")] }),
    ),
  )
})

test("toModelResponse: arguments that are not an object throw and name the tool", () => {
  for (const args of ["null", "[]", "7", '"text"']) {
    assert.throws(
      () =>
        translateCompletionToModelResponse(
          completion({ content: null, tool_calls: [groqCall("a", "roll_check", args)] }),
        ),
      /roll_check/,
      `arguments ${args}`,
    )
  }
})

// ---------- translateStoryMessagesToMessages ----------

test("toMessages: the system instruction comes first, even with an empty history", () => {
  assert.deepEqual(translateStoryMessagesToMessages([], instruction), [
    { role: "system", content: instruction },
  ])
})

test("toMessages: player text becomes user, model text becomes assistant", () => {
  const m = translateStoryMessagesToMessages(
    [
      {
        messageType: "player_text",
        text: "Открываю дверь.",
        characterId: "p1",
        characterName: "Арвен",
      },
      { messageType: "model_text", text: "Дверь скрипит." },
    ],
    instruction,
  )
  assert.deepEqual(m.slice(1), [
    { role: "user", content: "Открываю дверь." },
    { role: "assistant", content: "Дверь скрипит." },
  ])
})

test("toMessages: the start of the game becomes a non-empty user message", () => {
  const m = translateStoryMessagesToMessages([{ messageType: "game_start" }], instruction)
  assert.equal(m.length, 2)
  assert.equal(m[1]!.role, "user")
  assert.ok(m[1]!.content)
})

test("toMessages: a left character becomes a user message with the name", () => {
  const m = translateStoryMessagesToMessages(
    [{ messageType: "character_left", characterName: "Гром" }],
    instruction,
  )
  assert.equal(m.length, 2)
  assert.equal(m[1]!.role, "user")
  assert.match(JSON.stringify(m[1]!.content), /Гром.*left/)
})

test("toMessages: tool calls become one assistant message with stringified args", () => {
  const m = translateStoryMessagesToMessages(
    [{ messageType: "tool_calls", calls: [checkCall, damageCall] }],
    instruction,
  )
  assert.equal(m.length, 2)
  const calls = assistantCalls(m[1])
  assert.deepEqual(
    calls.map((c) => ({
      type: c.type,
      name: c.function.name,
      args: JSON.parse(c.function.arguments) as unknown,
    })),
    [
      { type: "function", name: "roll_check", args: checkRecord.args },
      { type: "function", name: "apply_damage", args: damageRecord.args },
    ],
  )
})

test("toMessages: each record becomes its own tool message with the event and the id of its call", () => {
  const history: StoryMessage[] = [
    {
      messageType: "player_text",
      text: "Крадусь и бью гоблина.",
      characterId: "p1",
      characterName: "Арвен",
    },
    { messageType: "tool_calls", calls: [checkCall, damageCall] },
    { messageType: "tool_results", results: [ok(checkRecord), ok(damageRecord)] },
  ]
  const m = translateStoryMessagesToMessages(history, instruction)
  assert.equal(m.length, 5)
  const calls = assistantCalls(m[2])
  const first = toolMessage(m[3])
  const second = toolMessage(m[4])
  assert.equal(first.tool_call_id, calls[0]!.id)
  assert.equal(second.tool_call_id, calls[1]!.id)
  assert.deepEqual(JSON.parse(first.content as string), checkRecord.event)
  assert.deepEqual(JSON.parse(second.content as string), damageRecord.event)
})

test("toMessages: a failed result becomes a tool message with the error object and its call id", () => {
  const history: StoryMessage[] = [
    { messageType: "tool_calls", calls: [checkCall, damageCall] },
    {
      messageType: "tool_results",
      results: [
        { isOk: false, tool: "roll_check", errorText: "Character p9 not found" },
        { isOk: false, tool: "apply_damage", errorText: "skipped: previous call failed" },
      ],
    },
  ]
  const m = translateStoryMessagesToMessages(history, instruction)
  const calls = assistantCalls(m[1])
  const first = toolMessage(m[2])
  const second = toolMessage(m[3])
  assert.equal(first.tool_call_id, calls[0]!.id)
  assert.equal(second.tool_call_id, calls[1]!.id)
  assert.deepEqual(JSON.parse(first.content as string), { error: "Character p9 not found" })
  assert.deepEqual(JSON.parse(second.content as string), { error: "skipped: previous call failed" })
})

test("toMessages: two calls of the same tool in one message get different ids", () => {
  const history: StoryMessage[] = [
    { messageType: "tool_calls", calls: [damageCall, secondDamageCall] },
    { messageType: "tool_results", results: [ok(damageRecord), ok(secondDamageRecord)] },
  ]
  const m = translateStoryMessagesToMessages(history, instruction)
  const calls = assistantCalls(m[1])
  assert.notEqual(calls[0]!.id, calls[1]!.id)
  assert.equal(toolMessage(m[2]).tool_call_id, calls[0]!.id)
  assert.equal(toolMessage(m[3]).tool_call_id, calls[1]!.id)
})

test("toMessages: results of a later round point to the calls of that round", () => {
  const history: StoryMessage[] = [
    { messageType: "player_text", text: "Крадусь.", characterId: "p1", characterName: "Арвен" },
    { messageType: "tool_calls", calls: [checkCall] },
    { messageType: "tool_results", results: [ok(checkRecord)] },
    { messageType: "model_text", text: "Гоблин не заметил." },
    { messageType: "player_text", text: "Бью его.", characterId: "p1", characterName: "Арвен" },
    { messageType: "tool_calls", calls: [damageCall] },
    { messageType: "tool_results", results: [ok(damageRecord)] },
  ]
  const m = translateStoryMessagesToMessages(history, instruction)
  const laterCalls = assistantCalls(m[6])
  assert.equal(toolMessage(m[7]).tool_call_id, laterCalls[0]!.id)
})

test("toMessages: call ids are unique across the whole history", () => {
  // The same tool in two rounds: ids must not repeat, otherwise a result could be matched to an old call
  const history: StoryMessage[] = [
    { messageType: "tool_calls", calls: [checkCall] },
    { messageType: "tool_results", results: [ok(checkRecord)] },
    { messageType: "tool_calls", calls: [checkCall] },
    { messageType: "tool_results", results: [ok(checkRecord)] },
  ]
  const m = translateStoryMessagesToMessages(history, instruction)
  const ids = [...assistantCalls(m[1]), ...assistantCalls(m[3])].map((c) => c.id)
  assert.equal(new Set(ids).size, ids.length)
})

test("toMessages: a result without a call before it throws", () => {
  assert.throws(() =>
    translateStoryMessagesToMessages(
      [{ messageType: "tool_results", results: [ok(checkRecord)] }],
      instruction,
    ),
  )
})

test("toMessages: more results than calls throws", () => {
  const history: StoryMessage[] = [
    { messageType: "tool_calls", calls: [checkCall] },
    { messageType: "tool_results", results: [ok(checkRecord), ok(damageRecord)] },
  ]
  assert.throws(() => translateStoryMessagesToMessages(history, instruction))
})

// ---------- generate: request shape ----------

// A provider whose SDK client records the request instead of calling the API
function recordingGroq() {
  const provider = new GroqProvider("test-key", "test-model", 1000)
  const requests: Record<string, unknown>[] = []
  const completions = provider["client"].chat.completions as unknown as {
    create: (request: Record<string, unknown>) => Promise<ChatCompletion>
  }
  completions.create = async (request) => {
    requests.push(request)
    return completion({ content: "ok" })
  }
  return { provider, requests }
}

test("generate: without tool definitions the request has no tools key", async () => {
  const { provider, requests } = recordingGroq()
  await provider.generate([], [], instruction)
  assert.equal(requests.length, 1)
  assert.equal("tools" in requests[0]!, false)
})

test("generate: with tool definitions the request has the tools", async () => {
  const { provider, requests } = recordingGroq()
  await provider.generate([], toolDefinitions, instruction)
  assert.deepEqual(requests[0]?.tools, translateToolDefinitionsToTools(toolDefinitions))
})
