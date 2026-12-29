import { ApiError, GoogleGenAI } from "@google/genai"
import type { Content, GenerateContentResponse, Tool } from "@google/genai"
import type {
  ModelProvider,
  ModelResponse,
  StoryMessage,
  ToolCall,
  ToolDefinition,
} from "../types.js"
import { isArrayNotEmpty } from "../../utils.js"
import { ModelError } from "../modelError.js"

export function translateStoryMessagesToContent(messages: StoryMessage[]): Content[] {
  const content: Content[] = []
  for (const message of messages) {
    switch (message.messageType) {
      case "player_text": {
        content.push({ role: "user", parts: [{ text: message.text }] })
        break
      }
      case "tool_results": {
        const parts = message.results.map((r) => {
          const response = r.isOk ? r.event : { error: r.errorText }
          return {
            functionResponse: {
              name: r.tool,
              response,
            },
          }
        })
        content.push({ role: "user", parts })
        break
      }
      case "model_text": {
        content.push({ role: "model", parts: [{ text: message.text }] })
        break
      }
      case "tool_calls": {
        const parts = message.calls.map((c) => {
          return {
            functionCall: {
              name: c.name,
              args: c.args,
            },
            ...(c.signature ? { thoughtSignature: c.signature } : {}),
          }
        })
        content.push({ role: "model", parts: parts })
        break
      }
      case "game_start": {
        content.push({ role: "user", parts: [{ text: message.messageType }] })
        break
      }
      case "character_left": {
        content.push({
          role: "user",
          parts: [{ text: `Character ${message.characterName} has left the party for good` }],
        })
        break
      }
      default: {
        const unreachable: never = message
        throw new Error(`Unhandled message type: ${JSON.stringify(unreachable)}`)
      }
    }
  }
  return content
}

export function translateContentResponseToModelResponse(
  response: GenerateContentResponse,
): ModelResponse {
  // Read parts directly: the functionCalls getter drops the thought signature that sits next to each call
  const parts = response.candidates?.[0]?.content?.parts ?? []
  const calls: ToolCall[] = []
  for (const part of parts) {
    const c = part.functionCall
    if (!c) continue
    if (!c.name) throw new Error(`Invalid function call: ${JSON.stringify(c)}`)
    calls.push({
      name: c.name,
      args: c.args ?? {},
      ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}),
    })
  }
  if (isArrayNotEmpty(calls)) return { messageType: "tool_calls", calls: calls }
  if (response.text) return { messageType: "model_text", text: response.text }
  throw new Error(
    `Invalid response: no text and no tool calls, finishReason: ${response.candidates?.[0]?.finishReason}`,
  )
}

export function translateToolDefinitionsToTools(toolDefinitions: ToolDefinition[]): Tool[] {
  return [
    {
      functionDeclarations: toolDefinitions.map((td) => {
        return { name: td.name, description: td.description, parametersJsonSchema: td.argsSchema }
      }),
    },
  ]
}

export function translateToModelError(arg: unknown): ModelError {
  if (arg instanceof ModelError) return arg
  if (arg instanceof ApiError) {
    const isRetryable = arg.status === 429 || arg.status >= 500
    return new ModelError(arg.message, isRetryable, { cause: arg })
  }
  if (arg instanceof Error && arg.name === "AbortError")
    return new ModelError(arg.message, true, { cause: arg })
  const errorMessage = arg instanceof Error ? arg.message : String(arg)
  // Everything else: network failures (fetch failed) and malformed model responses
  // (e.g. finishReason MALFORMED_FUNCTION_CALL). Both are transient: the network recovers
  // and the model is nondeterministic, so a repeat often succeeds.Retries are bounded,
  // so a bug in our own translation code only costs a few extra attempts.
  return new ModelError(errorMessage, true, { cause: arg })
}

export class GeminiProvider implements ModelProvider {
  private readonly client: GoogleGenAI
  private readonly modelName: string

  constructor(apiKey: string, modelName: string, timeout: number) {
    this.client = new GoogleGenAI({ apiKey, httpOptions: { timeout } })
    this.modelName = modelName
  }

  async generate(
    messages: StoryMessage[],
    toolDefinitions: ToolDefinition[],
    systemInstruction: string,
  ): Promise<ModelResponse> {
    try {
      const contents = translateStoryMessagesToContent(messages)
      const tools = translateToolDefinitionsToTools(toolDefinitions)
      const res = await this.client.models.generateContent({
        model: this.modelName,
        contents,
        config: { ...(toolDefinitions.length ? { tools } : {}), systemInstruction },
      })
      return translateContentResponseToModelResponse(res)
    } catch (e) {
      throw translateToModelError(e)
    }
  }
}
