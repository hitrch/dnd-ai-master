import type { ToolName } from "@dnd/shared"
import { z } from "zod"

export interface ToolDefinition {
  name: ToolName
  description: string
  argsSchema: Record<string, unknown>
}

export const HistoryToolResultSchema = z.discriminatedUnion("isOk", [
  z.object({
    isOk: z.literal(true),
    tool: z.string(),
    args: z.record(z.string(), z.unknown()),
    event: z.record(z.string(), z.unknown()),
  }),
  z.object({
    isOk: z.literal(false),
    tool: z.string(),
    errorText: z.string(),
  }),
])
export type HistoryToolResult = z.infer<typeof HistoryToolResultSchema>
export const HistoryToolResultsSchema = z.array(HistoryToolResultSchema)

export const ToolCallSchema = z.object({
  name: z.string(),
  args: z.record(z.string(), z.unknown()),
  // Opaque provider data that must be sent back with the call in history (Gemini thought signature)
  signature: z.string().optional(),
})
export type ToolCall = z.infer<typeof ToolCallSchema>

export const HistoryMessageSchema = z.discriminatedUnion("messageType", [
  z.object({
    messageType: z.literal("game_start"),
  }),
  z.object({
    messageType: z.literal("player_text"),
    text: z.string(),
    characterId: z.string(),
    characterName: z.string(),
  }),
  z.object({
    messageType: z.literal("model_text"),
    text: z.string(),
  }),
  z.object({
    messageType: z.literal("tool_calls"),
    calls: z.tuple([ToolCallSchema], ToolCallSchema),
  }),
  z.object({
    messageType: z.literal("tool_results"),
    results: HistoryToolResultsSchema,
  }),
  z.object({
    messageType: z.literal("character_left"),
    characterName: z.string(),
  }),
])
export type StoryMessage = z.infer<typeof HistoryMessageSchema>
export const HistorySchema = z.array(HistoryMessageSchema)
export type ModelResponse = Extract<StoryMessage, { messageType: "model_text" | "tool_calls" }>

export interface ModelProvider {
  generate(
    messages: StoryMessage[],
    tools: ToolDefinition[],
    systemInstruction: string,
  ): Promise<ModelResponse>
}
