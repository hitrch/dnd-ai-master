import type { ModelProvider, ModelResponse, StoryMessage, ToolDefinition } from "./types.js"
import { setTimeout as delay } from "node:timers/promises"
import { ModelError } from "./modelError.js"

export interface RetryOptions {
  maxAttempts: number
  baseDelayMs: number
  maxRetryAfterMs: number
  sleep?: (ms: number) => Promise<void>
}

export class RetryingModelProvider implements ModelProvider {
  private readonly modelProvider: ModelProvider
  private readonly options: RetryOptions
  private readonly sleep: (ms: number) => Promise<void>

  constructor(modelProvider: ModelProvider, options: RetryOptions) {
    this.modelProvider = modelProvider
    this.options = options
    this.sleep = options.sleep ?? delay
  }

  async generate(
    messages: StoryMessage[],
    tools: ToolDefinition[],
    systemInstruction: string,
  ): Promise<ModelResponse> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.modelProvider.generate(messages, tools, systemInstruction)
      } catch (error) {
        if (
          attempt >= this.options.maxAttempts ||
          !(error instanceof ModelError) ||
          !error.isRetryable
        ) {
          throw error
        }
        if (error.retryAfterMs === undefined)
          await this.sleep(this.options.baseDelayMs * 2 ** (attempt - 1))
        else if (error.retryAfterMs <= this.options.maxRetryAfterMs)
          await this.sleep(error.retryAfterMs)
        else throw error
      }
    }
  }
}
